// 담당: 신재연
// 화면 전환 및 기능 모듈 통합

import './editor.js';
import { createPrompter } from './prompter.js';
import { initSpeech, startSpeech, stopSpeech, getFinalTranscript, bindMicrophoneConsent } from './speech.js';
import { initPace, startPace, updatePace, stopPace, getPaceGraphData, getPaceRatios } from './pace.js';
import { summarizeScriptFlow, analyzePresentation } from './match.js';
import { getSettings, getApiKey, saveSession, getSessions } from './storage.js';

const $ = (selector) => document.querySelector(selector);
const byId = (id) => document.getElementById(id);
const sections = ['mode', 'script', 'practice', 'real-practice', 'result']
  .map(byId)
  .filter(Boolean);
const settings = getSettings();

let currentMode = 'prompter';
let currentData = null;
let prompter = null;
let practiceState = 'idle';
let timerId = null;
let practiceStartedAt = 0;
let elapsedBeforePause = 0;
let segmentTranscriptBase = '';
let spokenText = '';
let speechReady = false;
let gazeStarted = false;
let gazeModulePromise = null;
let lastPace = null;
let lastResult = null;
let lastSession = null;
let gazeVideo = null;

function showSection(id) {
  sections.forEach((section) => {
    section.hidden = section.id !== id;
  });
  const hash = id === 'real-practice' ? '#practice' : `#${id}`;
  history.replaceState(null, '', hash);
}

function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

function elapsedSeconds() {
  return elapsedBeforePause + (practiceState === 'running'
    ? Math.floor((Date.now() - practiceStartedAt) / 1000)
    : 0);
}

function updateTimerDisplay() {
  const elapsed = formatTime(elapsedSeconds());
  const elapsedId = currentMode === 'prompter' ? 'elapsed-time' : 'real-elapsed-time';
  const elapsedElement = byId(elapsedId);
  if (elapsedElement) elapsedElement.textContent = elapsed;
}

function setStatus(id, text) {
  const element = byId(id);
  if (element) element.textContent = text;
}

function setEditorLocked(locked) {
  window.PaceCueEditor?.setPracticeLocked(locked);
}

function updatePaceUI(result) {
  lastPace = result;
  window.PaceCueEditor?.updatePaceDisplay(result, currentData?.microphoneConsent);
}

function loadGazeModule() {
  if (!gazeModulePromise) gazeModulePromise = import('./gaze.js');
  return gazeModulePromise;
}

function ensureGazeVideo() {
  if (gazeVideo) return gazeVideo;
  gazeVideo = document.createElement('video');
  gazeVideo.muted = true;
  gazeVideo.playsInline = true;
  gazeVideo.setAttribute('aria-hidden', 'true');
  gazeVideo.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(gazeVideo);
  return gazeVideo;
}

function updateGazeUI(data) {
  const rate = Number(data?.eyeContactRate) || 0;
  const rateText = byId('gaze-rate');
  const progress = byId('gaze-progress');
  if (rateText) rateText.textContent = `${rate}%`;
  if (progress) progress.value = rate;
  if (data?.isWarning) setStatus('camera-status', '정면을 바라봐 주세요.');
  else if (data?.faceDetected === false) setStatus('camera-status', '얼굴이 감지되지 않아요.');
  else if (gazeStarted) setStatus('camera-status', '카메라 인식 중');
}

function makePaceOptions() {
  const targetSPM = Number(settings.targetSPM) || 330;
  const tolerance = Number(settings.toleranceSPM) || 50;
  initPace({ targetSPM, tolerance });
  window.PaceCueEditor?.setTargetSpeedRange(targetSPM, tolerance);
  return { targetSPM, tolerance };
}

function handleSpeechResult(result) {
  // 연습 화면을 떠난 뒤 도착하는 음성 인식 결과는 반영하지 않음
  if (!currentData || practiceState !== 'running') {
    return;
  }
  const segment = result?.fullText || '';
  spokenText = [segmentTranscriptBase, segment].filter(Boolean).join(' ').trim();
  const paceResult = updatePace(spokenText);
  updatePaceUI(paceResult);
}

function initializeSpeech() {
  if (!currentData?.microphoneConsent) {
    const label = '마이크 미사용';
    setStatus('mic-status', label);
    setStatus('real-mic-status', label);
    updatePaceUI({ currentSPM: 0, status: 'warming-up' });
    return false;
  }

  if (!speechReady) {
    speechReady = initSpeech({
      onResult: handleSpeechResult,
      onStatusChange: (state, message) => {
        setStatus('mic-status', message);
        setStatus('real-mic-status', message);
        if (state === 'stopped' && practiceState === 'running') {
          window.setTimeout(() => {
            try { startSpeech(); } catch (error) { console.warn('음성 인식 재시작 실패:', error); }
          }, 0);
        }
      },
      onError: (_code, message) => {
        setStatus('mic-status', message);
        setStatus('real-mic-status', message);
      },
    });
  }
  return speechReady;
}

function derivePauseMarkers(data) {
  if (!Array.isArray(data.words)) return [];
  const markers = [];
  data.words.forEach((word, index) => {
    if (index >= data.words.length - 1) return;
    const text = String(word.text || '');
    const gap = data.scriptText.slice(word.end, data.words[index + 1].start);
    if (/[,.!?;:，。、！？；：…]["'”’」』）\]]*$/u.test(text) || /[\r\n]/.test(gap)) {
      markers.push({ afterWordIndex: index, durationMs: 500 });
    }
  });
  return markers;
}
async function preparePractice(data) {
  currentData = data;
  currentMode = data.mode === 'realtime' ? 'realtime' : 'prompter';
  spokenText = '';
  segmentTranscriptBase = '';
  elapsedBeforePause = 0;
  practiceState = 'idle';
  makePaceOptions();
  setEditorLocked(true);

  if (currentMode === 'prompter') {
    if (prompter) prompter.destroy();
    prompter = createPrompter({
      container: byId('prompter-text'),
      scriptText: data.scriptText,
      targetDurationSec: data.targetSeconds,
      pauseMarkers: data.pauseMarkers?.length ? data.pauseMarkers : derivePauseMarkers(data),
      breathingEnabled: data.markerEnabled,
      highlightEnabled: true,
      onUpdate: (state) => {
        const toggle = byId('highlight-toggle');
        if (toggle) toggle.setAttribute('aria-pressed', String(state.highlightEnabled));
        if (state.status === 'finished') updateTimerDisplay();
      },
    });
    const breathingToggle = byId('breathing-toggle');
    if (breathingToggle) breathingToggle.setAttribute('aria-pressed', String(Boolean(data.markerEnabled)));
    const target = byId('practice-target-time');
    if (target) target.textContent = formatTime(data.targetSeconds);
    showSection('practice');
    return;
  }

  showSection('real-practice');
  const target = byId('real-target-time');
  if (target) target.textContent = formatTime(data.targetSeconds);
  const flow = byId('presentation-flow');
  if (flow) flow.replaceChildren();

  const summary = await summarizeScriptFlow({
    originalScript: data.scriptText,
    apiKey: getApiKey(),
  });
  if (currentData !== data) return;
  if (flow) {
    summary.flow.forEach((item) => {
      const row = document.createElement('li');
      const heading = document.createElement('strong');
      const detail = document.createElement('p');
      const keywords = document.createElement('small');
      heading.textContent = `${item.step}. ${item.section}`;
      detail.textContent = item.summary;
      keywords.textContent = item.keywords.join(' · ');
      row.append(heading, detail, keywords);
      flow.appendChild(row);
    });
  }
  if (summary.isFallback) {
    window.PaceCueEditor?.showMessage(summary.message || '기본 문단 흐름으로 준비했습니다.');
  }
}

function startTimer() {
  practiceStartedAt = Date.now();
  practiceState = 'running';
  clearInterval(timerId);
  timerId = setInterval(updateTimerDisplay, 250);
  updateTimerDisplay();
}

async function startPractice() {
  if (!currentData || practiceState === 'running' || practiceState === 'finished') return;
  if (practiceState === 'paused') return resumePractice();

  if (practiceState === 'idle') {
    elapsedBeforePause = 0;
    segmentTranscriptBase = '';
    spokenText = '';
    makePaceOptions();
    startPace();
  }

  if (currentMode === 'prompter') prompter?.start();
  startTimer();

  if (initializeSpeech()) {
    try {
      startSpeech();
    } catch (error) {
      setStatus('mic-status', error.message);
      setStatus('real-mic-status', error.message);
    }
  }

  if (currentMode === 'realtime') {
    try {
      const { startGaze } = await loadGazeModule();
      const ok = await startGaze(ensureGazeVideo(), {
        onUpdate: updateGazeUI,
        onError: (message) => setStatus('camera-status', message),
      });
      gazeStarted = ok;
      if (ok) setStatus('camera-status', '카메라 인식 중');
    } catch (error) {
      setStatus('camera-status', error.message || '카메라를 시작할 수 없습니다.');
    }
  }
}

function pausePractice() {
  if (practiceState !== 'running') return;
  elapsedBeforePause += Math.floor((Date.now() - practiceStartedAt) / 1000);
  practiceState = 'paused';
  clearInterval(timerId);
  timerId = null;
  if (currentMode === 'prompter') prompter?.pause();
  if (currentData?.microphoneConsent) {
    segmentTranscriptBase = [segmentTranscriptBase, getFinalTranscript()].filter(Boolean).join(' ').trim();
    stopSpeech();
  }
  updateTimerDisplay();
}

function resumePractice() {
  if (practiceState !== 'paused') return;
  if (currentMode === 'prompter') prompter?.resume();
  startTimer();
  if (currentData?.microphoneConsent && initializeSpeech()) {
    try { startSpeech(); } catch (error) {
      setStatus('mic-status', error.message);
      setStatus('real-mic-status', error.message);
    }
  }
}

async function finishPractice() {
  if (!currentData || practiceState === 'finished') return;
  if (practiceState === 'running') elapsedBeforePause += Math.floor((Date.now() - practiceStartedAt) / 1000);
  practiceState = 'finished';
  clearInterval(timerId);
  timerId = null;
  if (currentMode === 'prompter') prompter?.pause();
  if (currentData.microphoneConsent) {
    segmentTranscriptBase = [segmentTranscriptBase, getFinalTranscript()].filter(Boolean).join(' ').trim();
    spokenText = segmentTranscriptBase;
    stopSpeech();
  }

  const paceStats = stopPace();
  const gazeStats = currentMode === 'realtime' && gazeStarted
    ? (await loadGazeModule()).stopGaze(gazeVideo)
    : { eyeContactRate: null };
  gazeStarted = false;
  const options = makePaceOptions();
  const analysis = await analyzePresentation({
    originalScript: currentData.scriptText,
    spokenText,
    avgSPM: paceStats.avgSPM,
    targetSPM: options.targetSPM,
    toleranceSPM: options.tolerance,
    paceRatios: getPaceRatios(),
    eyeContactRate: gazeStats.eyeContactRate,
    apiKey: getApiKey(),
  });

  lastSession = saveSession({
    mode: currentMode,
    targetTimeSec: currentData.targetSeconds,
    actualTimeSec: paceStats.actualTimeSec || elapsedSeconds(),
    avgSPM: paceStats.avgSPM,
    eyeContactRate: gazeStats.eyeContactRate,
    spokenText,
    aiFeedback: analysis.feedback,
    paceGraph: getPaceGraphData(),
    paceRatios: getPaceRatios(),
  });
  lastResult = { paceStats, gazeStats, analysis, targetSPM: options.targetSPM };
  renderResult(lastResult);
  setEditorLocked(false);
  showSection('result');
}

function renderResult(result) {
  const { paceStats, gazeStats, analysis } = result;
  const put = (id, value) => { const node = byId(id); if (node) node.textContent = value; };
  put('average-speed', String(paceStats.avgSPM || 0));
  put('final-duration', formatTime(paceStats.actualTimeSec || elapsedSeconds()));
  put('final-target-time', formatTime(currentData?.targetSeconds));
  put('final-gaze-rate', typeof gazeStats.eyeContactRate === 'number' ? `${gazeStats.eyeContactRate}%` : '미측정');
  put('normal-speed-rate', `${getPaceRatios().normal || 0}%`);
  put('fast-rate', `${getPaceRatios().fast || 0}%`);
  put('normal-rate', `${getPaceRatios().normal || 0}%`);
  put('slow-rate', `${getPaceRatios().slow || 0}%`);
  put('practice-feedback', analysis.feedback || '연습 결과를 확인해 보세요.');

  const chart = getPaceGraphData();
  const line = byId('speed-chart-line');
  if (line) {
    const values = chart.spmValues;
    if (values.length) {
      const max = Math.max(result.targetSPM + 100, ...values);
      const min = Math.min(0, ...values);
      const range = Math.max(1, max - min);
      const points = values.map((value, index) => {
        const x = 10 + (values.length === 1 ? 0 : index * 520 / (values.length - 1));
        const y = 200 - ((value - min) / range) * 150;
        return `${x},${y}`;
      }).join(' ');
      line.setAttribute('points', points);
    } else line.setAttribute('points', '');
  }
  renderHistory();
}

function renderHistory() {
  const list = byId('history-list');
  if (!list) return;
  list.replaceChildren();
  const sessions = getSessions().slice(0, 5);
  sessions.forEach((session, index) => {
    const row = document.createElement('tr');
    const values = [
      index === 0 ? '이번 연습' : session.date || '-',
      String(session.avgSPM ?? '--'),
      typeof session.eyeContactRate === 'number' ? `${session.eyeContactRate}%` : '미측정',
      session.avgSPM > (settings.targetSPM + settings.toleranceSPM) ? '빠름'
        : session.avgSPM < (settings.targetSPM - settings.toleranceSPM) ? '느림' : '적정',
    ];
    values.forEach((value) => {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.appendChild(cell);
    });
    list.appendChild(row);
  });
  const feedback = byId('practice-feedback');
  if (feedback && sessions.length < 2) feedback.textContent = '연습 기록이 저장되었어요.';
}

function resetPractice() {
  clearInterval(timerId);
  timerId = null;
  if (prompter) { prompter.destroy(); prompter = null; }
  if (currentData?.microphoneConsent) stopSpeech();
  if (gazeStarted && gazeModulePromise) gazeModulePromise.then(({ stopGaze }) => stopGaze(gazeVideo));
  gazeStarted = false;
  practiceState = 'idle';
  elapsedBeforePause = 0;
  spokenText = '';
  segmentTranscriptBase = '';
  lastPace = null;
  setEditorLocked(false);
  window.PaceCueEditor?.renderPreview();
  updateTimerDisplay();
  showSection('script');
}

// 대본 또는 모드 선택으로 돌아가서 새 연습을 준비
function leavePractice() {
  // 타이머, 프롬프터, 마이크, 카메라 중단
  // 입력 잠금 해제 및 임시 발화·시간 데이터 초기화
  resetPractice();

  // 이전 연습의 속도 측정 종료
  stopPace();

  // 이전 연습 화면으로 다시 연결되지 않도록 초기화
  currentData = null;
  lastPace = null;
  lastResult = null;
  lastSession = null;
}
function wireEvents() {
  const editor = window.PaceCueEditor;
  if (editor) editor.onReady = (data) => { preparePractice(data).catch((error) => {
    console.error('연습 화면 준비 실패:', error);
    editor.showMessage(error.message || '연습 화면을 준비하지 못했습니다.');
    setEditorLocked(false);
  }); };

  bindMicrophoneConsent('#microphone-consent', {
  onGrant: () => {
    setStatus('mic-status', '마이크 준비 완료');
    setStatus('real-mic-status', '마이크 준비 완료');
  },
  onUncheck: () => {
    setStatus('mic-status', '마이크 미사용');
    setStatus('real-mic-status', '마이크 미사용');
  },
});

    // 상단의 대본 / 모드 선택 메뉴
  document.querySelectorAll('nav a').forEach(function (link) {
    link.addEventListener('click', function (event) {
      const id = link.getAttribute('href')?.slice(1);

      if (id === 'script' || id === 'mode') {
        event.preventDefault();

        leavePractice();
        showSection(id);
      }
    });
  });

  // 프롬프터 모드 선택
  $('#prompter-mode-btn')?.addEventListener('click', function () {
    leavePractice();

    currentMode = 'prompter';

    if (window.PaceCueEditor) {
      window.PaceCueEditor.setMode('prompter');
    }

    showSection('script');
  });

  // 실전 모드 선택
  $('#real-mode-btn')?.addEventListener('click', function () {
    leavePractice();

    currentMode = 'realtime';

    if (window.PaceCueEditor) {
      window.PaceCueEditor.setMode('realtime');
    }

    showSection('script');
  });

  $('#practice-start-btn')?.addEventListener('click', startPractice);
  $('#practice-pause-btn')?.addEventListener('click', () => practiceState === 'running' ? pausePractice() : resumePractice());
  $('#practice-reset-btn')?.addEventListener('click', resetPractice);
  $('#real-start-btn')?.addEventListener('click', startPractice);
  $('#real-pause-btn')?.addEventListener('click', () => practiceState === 'running' ? pausePractice() : resumePractice());
  $('#real-reset-btn')?.addEventListener('click', resetPractice);
  $('#show-result-btn')?.addEventListener('click', finishPractice);
  $('#real-result-btn')?.addEventListener('click', finishPractice);

  const highlightButton = document.getElementById('highlight-toggle');
  if (highlightButton && !document.getElementById('breathing-toggle')) {
    const breathingButton = document.createElement('button');
    breathingButton.type = 'button';
    breathingButton.id = 'breathing-toggle';
    breathingButton.className = highlightButton.className;
    breathingButton.setAttribute('aria-pressed', 'true');
    breathingButton.textContent = '숨 고르기 표시';
    highlightButton.insertAdjacentElement('afterend', breathingButton);
    breathingButton.addEventListener('click', (event) => {
      const enabled = prompter?.toggleBreathing();
      if (typeof enabled === 'boolean') event.currentTarget.setAttribute('aria-pressed', String(enabled));
    });
  }
  $('#highlight-toggle')?.addEventListener('click', (event) => {
    const enabled = prompter?.toggleHighlight();
    if (typeof enabled === 'boolean') event.currentTarget.setAttribute('aria-pressed', String(enabled));
  });
  $('#retry-btn')?.addEventListener('click', () => {
    if (currentData) preparePractice(currentData);
    else showSection('script');
  });

  document.querySelectorAll('nav a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const targetId = link.getAttribute('href').slice(1);
      if (targetId === 'practice' && currentData) {
        event.preventDefault();
        showSection(currentMode === 'prompter' ? 'practice' : 'real-practice');
      } else if (targetId === 'result' && lastResult) {
        event.preventDefault();
        showSection('result');
      }
    });
  });
}

function initialize() {
  wireEvents();
  if (window.PaceCueEditor && typeof window.PaceCueEditor.onReady !== 'function') {
    window.PaceCueEditor.onReady = (data) => { preparePractice(data).catch(console.error); };
  }
  showSection('mode');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else {
  initialize();
}


