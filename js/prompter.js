// 담당: 신재연
// 어절 하이라이트, 재생/일시정지/재시작, 연습 모드 숨고르기 마커 편집

const DEFAULT_PAUSE_MS = 500;
const MIN_WORD_MS = 40;

// 스크립트를 단어 단위로 제시하고 재생 제어 및 마커 편집 기능을 반환
export function createPrompter({
  container,
  scriptText = '',
  targetDurationSec = 180,
  pauseMarkers = [],
  highlightEnabled = true,
  breathingEnabled = true,
  onUpdate = () => {},
  onMarkersChange = () => {},
} = {}) {
  if (!container) throw new TypeError('A prompter container is required.');

  const rawWords = String(scriptText).trim().split(/\s+/u).filter(Boolean);
  const words = [];
  for (const token of rawWords) {
    if (/^[,.!?;:，。、！？；：…]+["'”’」』）\]]*$/u.test(token) && words.length) {
      words[words.length - 1] += token;
    } else {
      words.push(token);
    }
  }

  // editor.js에서 전달받은 pauseMarkers만 초기 마커로 반영
  const pauses = new Map();
  if (Array.isArray(pauseMarkers)) {
    for (const marker of pauseMarkers) {
      const wordIndex = Number(marker?.afterWordIndex);
      if (!Number.isInteger(wordIndex) || wordIndex < 0 || wordIndex >= words.length - 1) continue;
      const duration = Number(marker.durationMs);
      pauses.set(wordIndex, Number.isFinite(duration) && duration >= 0 ? duration : DEFAULT_PAUSE_MS);
    }
  }

  let highlightOn = Boolean(highlightEnabled);
  let breathingOn = Boolean(breathingEnabled);
  const requestedMs = Number(targetDurationSec) * 1000;
  const targetMs = Number.isFinite(requestedMs) ? Math.max(0, requestedMs) : 180_000;
  const weights = words.map((word) => Math.max(1, [...word].filter((c) => /[\p{L}\p{N}]/u.test(c)).length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  // 현재 마커 구성을 반영해 어절별 표시 시간 계산
  function calculateWordTimes() {
    const totalPauseMs = breathingOn ? [...pauses.values()].reduce((sum, ms) => sum + ms, 0) : 0;
    const readingMs = Math.max(words.length * MIN_WORD_MS, targetMs - totalPauseMs);
    return weights.map((weight) => (totalWeight ? (readingMs * weight) / totalWeight : 0));
  }
  let wordTimes = calculateWordTimes();

  // 현재 설정된 숨고르기 마커 목록을 정렬된 배열로 반환
  function getPauseMarkers() {
    return [...pauses.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([afterWordIndex, durationMs]) => ({ afterWordIndex, durationMs }));
  }

  const wordElements = [];
  const markerButtons = new Map();
  const fragment = document.createDocumentFragment();

  words.forEach((word, wordIndex) => {
    const span = document.createElement('span');
    span.className = 'prompter-word';
    span.textContent = word;
    wordElements.push(span);
    fragment.append(span);

    // 마지막 어절을 제외한 모든 어절 사이에 편집 가능한 마커 버튼 배치
    if (wordIndex < words.length - 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.prompterMarker = String(wordIndex);
      button.style.fontSize = 'inherit';
      markerButtons.set(wordIndex, button);
      fragment.append(button);
      fragment.append(document.createTextNode(' '));
    }
  });
  container.replaceChildren(fragment);

  let index = 0;
  let status = 'idle';
  let timer = null;
  let plannedDelay = 0;
  let scheduledAt = 0;
  let scheduledReadMs = 0;
  let scheduledPauseMs = 0;
  let remainingMs = 0;
  let remainingReadMs = 0;
  let remainingPauseMs = 0;

  // 재생 상태와 숨고르기 토글에 맞춰 / 및 + 버튼 표시 동기화
  function syncMarkerButtons() {
    const isPlaying = status === 'playing';
    markerButtons.forEach((button, wordIndex) => {
      if (!breathingOn) {
        button.hidden = true;
        button.disabled = true;
        return;
      }

      if (pauses.has(wordIndex)) {
        button.className = 'prompter-pause-marker';
        button.textContent = ' / ';
        button.setAttribute('aria-label', '마커 삭제');
        button.hidden = false;
        button.disabled = isPlaying;
        button.style.cursor = isPlaying ? 'default' : 'pointer';
      } else {
        button.className = 'prompter-marker-add';
        button.textContent = '+';
        button.setAttribute('aria-label', '마커 추가');
        button.hidden = isPlaying;
        button.disabled = isPlaying;
        button.style.cursor = isPlaying ? 'default' : 'pointer';
      }
    });
  }

  // 특정 어절 뒤 숨고르기 마커 추가 또는 삭제
  function toggleMarkerAt(wordIndex) {
    if (status === 'playing' || status === 'destroyed' || !breathingOn) return false;
    if (!Number.isInteger(wordIndex) || wordIndex < 0 || wordIndex >= words.length - 1) return false;

    if (pauses.has(wordIndex)) {
      pauses.delete(wordIndex);
    } else {
      pauses.set(wordIndex, DEFAULT_PAUSE_MS);
    }

    wordTimes = calculateWordTimes();

    if (status === 'paused') {
      remainingPauseMs = breathingOn ? pauses.get(index) ?? 0 : 0;
      remainingMs = remainingReadMs + remainingPauseMs;
    }

    syncMarkerButtons();
    publish();
    onMarkersChange(getPauseMarkers());

    const button = markerButtons.get(wordIndex);
    if (button && !button.hidden) {
      button.focus();
    }

    return pauses.has(wordIndex);
  }

  // 마커 버튼 클릭 위임 핸들러 (editor.js 클릭 리스너와의 충돌 방지)
  function handleContainerClick(event) {
    const button = event.target.closest('button[data-prompter-marker]');
    if (!button || !container.contains(button)) return;
    event.stopPropagation();
    toggleMarkerAt(Number(button.dataset.prompterMarker));
  }
  container.addEventListener('click', handleContainerClick);

  function highlight() {
    wordElements.forEach((element, wordIndex) => {
      const active = highlightOn && wordIndex === index && status === 'playing';
      element.classList.toggle('is-active', active);
      element.style.backgroundColor = active ? '#ffffb0' : '';
      element.style.borderRadius = active ? '0.2em' : '';
    });
  }

  function publish() {
    onUpdate({
      status,
      currentWordIndex: words.length ? index : -1,
      totalWords: words.length,
      highlightEnabled: highlightOn,
      breathingEnabled: breathingOn,
      pauseMarkers: getPauseMarkers(),
    });
  }

  function advance() {
    index += 1;
    if (index >= words.length) {
      status = 'finished';
      remainingMs = 0;
      highlight();
      syncMarkerButtons();
      publish();
      return;
    }
    highlight();
    schedule();
    publish();
  }

  // 마커 쉼시간을 어절 이동 시간에 합산해 다음 어절 예약
  function schedule(readMs = wordTimes[index], pauseMs = breathingOn ? pauses.get(index) ?? 0 : 0) {
    scheduledReadMs = Math.max(0, readMs);
    scheduledPauseMs = Math.max(0, pauseMs);
    plannedDelay = scheduledReadMs + scheduledPauseMs;
    remainingReadMs = scheduledReadMs;
    remainingPauseMs = scheduledPauseMs;
    remainingMs = plannedDelay;
    scheduledAt = performance.now();
    clearTimeout(timer);
    timer = window.setTimeout(advance, plannedDelay);
  }

  function start() {
    if (!words.length || status === 'playing') return;
    if (status === 'paused') return resume();
    if (status === 'finished') return restart();
    status = 'playing';
    highlight();
    syncMarkerButtons();
    schedule();
    publish();
  }

  function pause() {
    if (status !== 'playing') return;
    const elapsed = performance.now() - scheduledAt;
    remainingReadMs = Math.max(0, scheduledReadMs - elapsed);
    remainingPauseMs = Math.max(0, scheduledPauseMs - Math.max(0, elapsed - scheduledReadMs));
    remainingMs = remainingReadMs + remainingPauseMs;
    clearTimeout(timer);
    timer = null;
    status = 'paused';
    highlight();
    syncMarkerButtons();
    publish();
  }

  function resume() {
    if (status !== 'paused') return;
    status = 'playing';
    highlight();
    syncMarkerButtons();
    schedule(remainingReadMs, breathingOn ? remainingPauseMs : 0);
    publish();
  }

  function restart() {
    clearTimeout(timer);
    timer = null;
    index = 0;
    remainingMs = 0;
    status = words.length ? 'playing' : 'idle';
    highlight();
    syncMarkerButtons();
    if (words.length) schedule();
    publish();
  }

  // 형광펜 하이라이트 표시 설정
  function setHighlightEnabled(enabled) {
    highlightOn = Boolean(enabled);
    highlight();
    publish();
    return highlightOn;
  }

  function toggleHighlight() {
    return setHighlightEnabled(!highlightOn);
  }

  // 숨고르기 마커 표시 및 쉼시간 적용 여부 설정
  function setBreathingEnabled(enabled) {
    const nextValue = Boolean(enabled);
    if (nextValue === breathingOn) return breathingOn;

    if (status === 'playing') {
      const elapsed = performance.now() - scheduledAt;
      remainingReadMs = Math.max(0, scheduledReadMs - elapsed);
      clearTimeout(timer);
      timer = null;
    }

    breathingOn = nextValue;
    wordTimes = calculateWordTimes();
    syncMarkerButtons();

    if (status === 'playing') {
      const nextPauseMs = breathingOn ? pauses.get(index) ?? 0 : 0;
      schedule(remainingReadMs, nextPauseMs);
    } else if (status === 'paused') {
      remainingPauseMs = breathingOn ? pauses.get(index) ?? 0 : 0;
      remainingMs = remainingReadMs + remainingPauseMs;
    }

    publish();
    return breathingOn;
  }

  function toggleBreathing() {
    return setBreathingEnabled(!breathingOn);
  }

  function destroy() {
    clearTimeout(timer);
    timer = null;
    status = 'destroyed';
    container.removeEventListener('click', handleContainerClick);
    container.replaceChildren();
    publish();
  }

  highlight();
  syncMarkerButtons();
  publish();
  return {
    start,
    pause,
    resume,
    restart,
    setHighlightEnabled,
    setBreathingEnabled,
    toggleHighlight,
    toggleBreathing,
    toggleMarkerAt,
    getPauseMarkers,
    destroy,
  };
}