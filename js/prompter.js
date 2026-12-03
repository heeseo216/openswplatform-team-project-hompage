// 담당: 신재연
// 어절 하이라이트, 재생/일시정지/재시작

const DEFAULT_PAUSE_MS = 500;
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
  onUpdate = () => {},
} = {}) {
  if (!container) throw new TypeError('A prompter container is required.');

  const words = String(scriptText).trim().split(/\s+/u).filter(Boolean);
  const pauses = new Map();
  for (const marker of pauseMarkers) {
    const index = Number(marker?.afterWordIndex);
    if (!Number.isInteger(index) || index < 0 || index >= words.length) continue;
    const ms = Number(marker.durationMs);
    pauses.set(index, (pauses.get(index) ?? 0) + (Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_PAUSE_MS));
  }

  const totalPauseMs = [...pauses.values()].reduce((sum, ms) => sum + ms, 0);
  const requestedMs = Number(targetDurationSec) * 1000;
  const targetMs = Number.isFinite(requestedMs) ? Math.max(0, requestedMs) : 180_000;
  const weights = words.map((word) => Math.max(1, [...word].filter((c) => /[\p{L}\p{N}]/u.test(c)).length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const readingMs = Math.max(words.length * MIN_WORD_MS, targetMs - totalPauseMs);
  const wordTimes = weights.map((weight) => totalWeight ? readingMs * weight / totalWeight : 0);
  const wordElements = [];

  const fragment = document.createDocumentFragment();
  words.forEach((word, index) => {
    const span = document.createElement('span');
    span.className = 'prompter-word';
    span.textContent = word;
    wordElements.push(span);
    fragment.append(span);

    if (pauses.has(index)) {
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

  let index = 0;
  let status = 'idle';
  let timer = null;
  let plannedDelay = 0;
  let scheduledAt = 0;
  let remainingMs = 0;

  function highlight() {
    wordElements.forEach((element, i) => {
      const active = i === index && status === 'playing';
      element.classList.toggle('is-active', active);
      // Keeps the highlight visible until the stylesheet adds the same active state.
      element.style.backgroundColor = active ? '#ffffb0' : '';
      element.style.borderRadius = active ? '0.2em' : '';
    });
  }

  function publish() {
    onUpdate({ status, currentWordIndex: words.length ? index : -1, totalWords: words.length });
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

  function schedule(delay = wordTimes[index] + (pauses.get(index) ?? 0)) {
    plannedDelay = Math.max(0, delay);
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
    remainingMs = Math.max(0, plannedDelay - (performance.now() - scheduledAt));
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
    schedule(remainingMs);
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

  function destroy() {
    clearTimeout(timer);
    timer = null;
    status = 'destroyed';
    container.replaceChildren();
    publish();
  }

  highlight();
  publish();
  return { start, pause, resume, restart, destroy };
}

