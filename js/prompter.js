// 담당: 신재연
// 하이라이트, 재생, 일시정지
// 대본을 어절 단위로 표시하고 목표 시간과 쉼 마커에 맞춰 형광펜을 이동.

const DEFAULT_PAUSE_MS = 500;
const MIN_WORD_TIME_MS = 40;

/**
 * Create a word-by-word rehearsal prompter.
 
 * @param {object} options
 * @param {HTMLElement} options.container Element where the script will be rendered.
 * @param {string} options.scriptText Full script text.
 * @param {number} options.targetDurationSec Target rehearsal duration in seconds.
 * @param {Array<{afterWordIndex:number, durationMs?:number}>} [options.pauseMarkers]
 *        Zero-based word indexes. A marker pauses after that word.
 * @param {(state:object)=>void} [options.onUpdate] Called when playback state changes.
 * @returns {{start:Function,pause:Function,resume:Function,restart:Function,destroy:Function,getState:Function}}
 */
export function createPrompter({
  container,
  scriptText = '',
  targetDurationSec = 180,
  pauseMarkers = [],
  onUpdate = () => {}
} = {}) {
  if (!(container instanceof HTMLElement)) {
    throw new TypeError('createPrompter requires a valid container element.');
  }

  const words = String(scriptText).trim().split(/\s+/u).filter(Boolean);
  const safeTargetMs = Number.isFinite(Number(targetDurationSec))
    ? Math.max(0, Number(targetDurationSec) * 1000)
    : 180_000;
  const pausesAfterWord = normalizePauseMarkers(pauseMarkers, words.length);
  const wordDurations = calculateWordDurations(words, safeTargetMs, pausesAfterWord);
  const wordElements = [];

  let currentIndex = 0;
  let phase = 'idle';
  let timerId = null;
  let scheduledAt = 0;
  let scheduledDelayMs = 0;
  let remainingMs = 0;
  let elapsedBeforeRunMs = 0;
  let runStartedAt = 0;

  renderScript();
  publish();

  function renderScript() {
    const fragment = document.createDocumentFragment();
    wordElements.length = 0;

    words.forEach((word, index) => {
      const wordElement = document.createElement('span');
      wordElement.className = 'prompter-word';
      wordElement.textContent = word;
      wordElement.dataset.wordIndex = String(index);
      wordElements.push(wordElement);
      fragment.append(wordElement);

      if (pausesAfterWord.has(index)) {
        const marker = document.createElement('span');
        marker.className = 'prompter-pause-marker';
        marker.textContent = ' / ';
        marker.setAttribute('aria-label', '숨 고르기');
        fragment.append(marker);
      } else if (index < words.length - 1) {
        fragment.append(document.createTextNode(' '));
      }
    });

    container.replaceChildren(fragment);
  }

  function setActiveWord() {
    wordElements.forEach((element, index) => {
      element.classList.toggle('is-active', index === currentIndex);
    });
  }

  function scheduleCurrentWord(overrideDelayMs) {
    const delay = Math.max(0, overrideDelayMs ?? (wordDurations[currentIndex] + (pausesAfterWord.get(currentIndex) ?? 0)));
    scheduledDelayMs = delay;
    remainingMs = delay;
    scheduledAt = performance.now();
    clearTimeout(timerId);
    timerId = window.setTimeout(advance, delay);
  }

  function advance() {
    timerId = null;
    currentIndex += 1;

    if (currentIndex >= words.length) {
      finish();
      return;
    }

    setActiveWord();
    scheduleCurrentWord();
    publish();
  }

  function finish() {
    clearTimeout(timerId);
    timerId = null;
    if (phase === 'playing') elapsedBeforeRunMs += performance.now() - runStartedAt;
    phase = 'finished';
    remainingMs = 0;
    publish();
  }

  function start() {
    if (phase === 'playing' || words.length === 0) return;
    if (phase === 'paused') {
      resume();
      return;
    }
    if (phase === 'finished') restart();
    else beginFromCurrentWord();
  }

  function beginFromCurrentWord() {
    phase = 'playing';
    runStartedAt = performance.now();
    setActiveWord();
    scheduleCurrentWord(remainingMs > 0 ? remainingMs : undefined);
    publish();
  }

  function pause() {
    if (phase !== 'playing') return;
    const now = performance.now();
    remainingMs = Math.max(0, scheduledDelayMs - (now - scheduledAt));
    elapsedBeforeRunMs += now - runStartedAt;
    clearTimeout(timerId);
    timerId = null;
    phase = 'paused';
    publish();
  }

  function resume() {
    if (phase !== 'paused') return;
    phase = 'playing';
    runStartedAt = performance.now();
    scheduleCurrentWord(remainingMs);
    publish();
  }

  function restart() {
    clearTimeout(timerId);
    timerId = null;
    currentIndex = 0;
    remainingMs = 0;
    scheduledDelayMs = 0;
    elapsedBeforeRunMs = 0;

    if (words.length === 0) {
      phase = 'idle';
      publish();
      return;
    }

    phase = 'playing';
    runStartedAt = performance.now();
    setActiveWord();
    scheduleCurrentWord();
    publish();
  }

  function destroy() {
    clearTimeout(timerId);
    timerId = null;
    phase = 'destroyed';
    container.replaceChildren();
    publish();
  }

  function getElapsedSec() {
    const currentRunMs = phase === 'playing' ? performance.now() - runStartedAt : 0;
    return Number(((elapsedBeforeRunMs + currentRunMs) / 1000).toFixed(1));
  }

  function getState() {
    return {
      status: phase,
      currentWordIndex: words.length ? Math.min(currentIndex, words.length - 1) : -1,
      totalWords: words.length,
      elapsedSec: getElapsedSec()
    };
  }

  function publish() {
    onUpdate(getState());
  }

  return { start, pause, resume, restart, destroy, getState };
}

function normalizePauseMarkers(markers, wordCount) {
  const pauses = new Map();
  if (!Array.isArray(markers)) return pauses;

  for (const marker of markers) {
    const index = Number(marker?.afterWordIndex);
    if (!Number.isInteger(index) || index < 0 || index >= wordCount) continue;

    const duration = Number(marker.durationMs);
    const pauseMs = Number.isFinite(duration) && duration >= 0 ? duration : DEFAULT_PAUSE_MS;
    pauses.set(index, (pauses.get(index) ?? 0) + pauseMs);
  }

  return pauses;
}

function calculateWordDurations(words, targetMs, pausesAfterWord) {
  if (words.length === 0) return [];

  const totalPauseMs = [...pausesAfterWord.values()].reduce((sum, pauseMs) => sum + pauseMs, 0);
  const minimumReadMs = words.length * MIN_WORD_TIME_MS;
  const readTimeMs = Math.max(minimumReadMs, targetMs - totalPauseMs);
  const weights = words.map(getWordWeight);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  return weights.map((weight) => (readTimeMs * weight) / totalWeight);
}

function getWordWeight(word) {
  // Korean syllable blocks and Latin letters/digits contribute to the relative word duration.
  const visibleCharacters = [...word].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
  return Math.max(1, visibleCharacters);
}
