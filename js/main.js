// 담당: 김서연(호크마)
// 통합

// 담당: 편채영
import { initSpeech, startSpeech, stopSpeech, getFinalTranscript } from './speech.js';
import { initPace, startPace, updatePace, stopPace } from './pace.js';
import { initGaze, startGaze, stopGaze } from './gaze.js';
import { analyzePresentation } from './match.js';
import { getScript, getSettings, getApiKey, saveSession } from './storage.js';

// 1. 초기 세팅
const settings = getSettings();
initPace({ targetSPM: settings.targetSPM, tolerance: settings.toleranceSPM });
initSpeech({
  onResult: ({ fullText }) => {
    const paceData = updatePace(fullText);
    console.log('실시간 속도:', paceData); // UI 속도계 업데이트 연결 위치
  },
  onStatusChange: (status, msg) => console.log(status, msg),
  onError: (code, msg) => console.warn(code, msg),
});

// 2. 발표 시작 버튼 클릭 시
export async function handleStartPractice(videoElement) {
  startPace();
  startSpeech();
  await initGaze({ threshold: settings.gazeThreshold });
  await startGaze(videoElement, {
    onUpdate: (gazeData) => console.log('아이컨택:', gazeData), // UI 경고등 연결 위치
    onError: (msg) => alert(msg),
  });
}

// 3. 발표 종료 버튼 클릭 시
export async function handleStopPractice(videoElement) {
  stopSpeech();
  const paceSummary = stopPace();
  const gazeSummary = stopGaze(videoElement);
  const spokenText = getFinalTranscript();

  const aiFeedback = await analyzePresentation({
    originalScript: getScript(),
    spokenText,
    avgSPM: paceSummary.avgSPM,
    eyeContactRate: gazeSummary.eyeContactRate,
    apiKey: getApiKey(),
  });

  const savedReport = saveSession({
    targetTimeSec: settings.targetTimeSec,
    actualTimeSec: paceSummary.actualTimeSec,
    avgSPM: paceSummary.avgSPM,
    eyeContactRate: gazeSummary.eyeContactRate,
    spokenText,
    aiFeedback,
  });

  return savedReport;
}