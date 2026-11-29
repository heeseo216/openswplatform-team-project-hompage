// 담당: 편채영
// SPM 계산, 속도계 로직
const WARMUP_SEC = 3;
const ROLLING_WINDOW_MS = 10000; // 최근 10초 구간 속도 계산

let config = {
  targetSPM: 330, // 한국어 발표 적정 평균 속도 (분당 음절 수)
  tolerance: 50,  // 적정 허용 오차 (±50 SPM)
};

let startTime = null;
let endTime = null;
let latestCharCount = 0;
let snapshots = []; // { timestamp, charCount }

/**
 * 한글/영문/숫자만 남겨 실제 발화 음절 수 산출
 */
export function countSyllables(text = '') {
  return text.replace(/[^\uAC00-\uD7A3a-zA-Z0-9]/g, '').length;
}

/**
 * 목표 속도 및 오차 범위 설정
 */
export function initPace({ targetSPM = 330, tolerance = 50 } = {}) {
  config = { targetSPM, tolerance };
}

export function startPace() {
  startTime = Date.now();
  endTime = null;
  latestCharCount = 0;
  snapshots = [{ timestamp: startTime, charCount: 0 }];
}

/**
 * speech.js의 onResult에서 받은 fullText를 전달받아 실시간 SPM 산출
 * @returns {{ currentSPM: number, avgSPM: number, status: 'warming-up'|'slow'|'normal'|'fast', elapsedSec: number, charCount: number }}
 */
export function updatePace(fullText = '') {
  if (!startTime) startPace();

  const now = Date.now();
  const elapsedMs = now - startTime;
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const charCount = countSyllables(fullText);
  latestCharCount = charCount;

  snapshots.push({ timestamp: now, charCount });

  // 최근 10초 이전 스냅샷 정리 (최소 1개 기준점 유지)
  const windowStart = now - ROLLING_WINDOW_MS;
  while (snapshots.length > 2 && snapshots[1].timestamp < windowStart) {
    snapshots.shift();
  }

  // 시작 직후 3초간은 속도 왜곡 방지를 위해 워밍업 상태 반환
  if (elapsedSec < WARMUP_SEC) {
    return {
      currentSPM: 0,
      avgSPM: 0,
      status: 'warming-up',
      elapsedSec,
      charCount,
    };
  }

  // 전체 평균 SPM
  const avgSPM = Math.round(charCount / (elapsedMs / 60000));

  // 최근 구간(이동 평균) SPM
  const oldest = snapshots[0];
  const windowElapsedMs = now - oldest.timestamp;
  const windowCharDiff = Math.max(0, charCount - oldest.charCount);
  const currentSPM =
    windowElapsedMs >= 2000
      ? Math.round(windowCharDiff / (windowElapsedMs / 60000))
      : avgSPM;

  let status = 'normal';
  if (currentSPM > config.targetSPM + config.tolerance) {
    status = 'fast';
  } else if (currentSPM < config.targetSPM - config.tolerance) {
    status = 'slow';
  }

  return {
    currentSPM,
    avgSPM,
    status,
    elapsedSec,
    charCount,
  };
}

export function stopPace() {
  if (!startTime) return getPaceSummary();
  endTime = Date.now();
  return getPaceSummary();
}

export function getPaceSummary() {
  if (!startTime) {
    return { avgSPM: 0, actualTimeSec: 0, totalSyllables: 0 };
  }

  const finishTime = endTime || Date.now();
  const elapsedMs = Math.max(1000, finishTime - startTime);
  const actualTimeSec = Math.round(elapsedMs / 1000);
  const avgSPM = Math.round(latestCharCount / (elapsedMs / 60000));

  return {
    avgSPM,
    actualTimeSec,
    totalSyllables: latestCharCount,
  };
}