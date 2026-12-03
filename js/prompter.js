// 담당: 신재연
// 어절 하이라이트, 재생/일시정지/재시작

const DEFAULT_PAUSE_MS = 500; //기본 쉼시간 500ms
const MIN_WORD_MS = 40;

/**
 * 스크립트를 단어 단위로 제시하고 재생 제어 기능을 반환함.
 * pauseMarkers: [{ afterWordIndex: 2, durationMs: 500 }]
 */
export function createPrompter({
  container,
  scriptText = '',
  targetDurationSec = 180,
  pauseMarkers = [],
  highlightEnabled = true,
  breathingEnabled = true,
  onUpdate = () => {},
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

  //문장부호 찾아 마커 추가.
  const pauses = new Map();
  words.forEach((word, wordIndex) => {
    if (/[,.!?;:，。、！？；：…]+["'”’」』）\]]*$/u.test(word)) {
      pauses.set(wordIndex, DEFAULT_PAUSE_MS); 
    }
  });
  if (Array.isArray(pauseMarkers)) {
    for (const marker of pauseMarkers) {
      const wordIndex = Number(marker?.afterWordIndex);
      if (!Number.isInteger(wordIndex) || wordIndex < 0 || wordIndex >= words.length) continue;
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

  function calculateWordTimes() {
    const totalPauseMs = breathingOn ? [...pauses.values()].reduce((sum, ms) => sum + ms, 0) : 0;
    const readingMs = Math.max(words.length * MIN_WORD_MS, targetMs - totalPauseMs);
    return weights.map((weight) => totalWeight ? readingMs * weight / totalWeight : 0);
  }
  let wordTimes = calculateWordTimes();

  const wordElements = [];
  const markerElements = new Map();
  const fragment = document.createDocumentFragment();
  words.forEach((word, wordIndex) => {
    const span = document.createElement('span');
    span.className = 'prompter-word';
    span.textContent = word;
    wordElements.push(span);
    fragment.append(span);

    if (pauses.has(wordIndex)) {
      const marker = document.createElement('span');
      marker.className = 'prompter-pause-marker';
      marker.textContent = ' / ';
      marker.setAttribute('aria-label', '숨 고르기');
      marker.hidden = !breathingOn;
      markerElements.set(wordIndex, marker);
      fragment.append(marker);
    }
    if (wordIndex < words.length - 1) fragment.append(document.createTextNode(' '));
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

  function highlight() {
    wordElements.forEach((element, wordIndex) => {
      const active = highlightOn && wordIndex === index && status === 'playing';
      element.classList.toggle('is-active', active);
      // 스타일시트가 동일한 활성 상태를 추가할 때까지 하이라이트가 계속 표시되도록 함.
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
    });
  }

  function advance() {
    index += 1;
    if (index >= words.length) {
      status = 'finished';
      remainingMs = 0;
      highlight();
      publish();
      return;
    }
    highlight();
    schedule();
    publish();
  }

  //마커 쉼시간을 어절 이동 시간에 더함.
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
    publish();
  }

  function resume() {
    if (status !== 'paused') return;
    status = 'playing';
    highlight();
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
    if (words.length) schedule();
    publish();
  }

  //숨쉬기마커 표시 & 쉼시간 키고 끄기
  function setHighlightEnabled(enabled) {
    highlightOn = Boolean(enabled);
    highlight();
    publish();
    return highlightOn;
  }

  function toggleHighlight() {
    return setHighlightEnabled(!highlightOn);
  }

  //형광펜만 키고 끄기 (꺼도 어절 이동은 계속함.)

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
    for (const marker of markerElements.values()) marker.hidden = !breathingOn;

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
    container.replaceChildren();
    publish();
  }

  highlight();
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
    destroy,
  };
}

// 담당: 편채영
