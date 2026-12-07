// 담당: 편채영
// SPM 계산, 속도계 로직, 시간별 그래프 및 속도 비율 분석
const WARMUP_SEC = 3;
const ROLLING_WINDOW_MS = 10000;

let config = {
  targetSPM: 330,
  tolerance: 50,
};

let startTime = null;
let endTime = null;
let latestCharCount = 0;
let snapshots = [];

// 시간별 속도 그래프 및 상태 비율 집계용 내부 상태
let timelineMap = new Map();
let statusDurationsMs = { fast: 0, normal: 0, slow: 0 };
let lastStatus = null;
let lastStatusTimestamp = null;

// 초(sec)를 "MM:SS" 라벨로 변환
function formatTimeLabel(sec) {
  const safeSec = Math.max(0, Math.floor(sec));
  const min = String(Math.floor(safeSec / 60)).padStart(2, '0');
  const remSec = String(safeSec % 60).padStart(2, '0');
  return `${min}:${remSec}`;
}

// 상태별 누적 시간을 합계 100% 정수 비율로 변환 (최대 잔여법)
function calculateExactPercentages(durations) {
  const keys = ['fast', 'normal', 'slow'];
  const total = keys.reduce((sum, key) => sum + durations[key], 0);

  if (total <= 0) {
    return { fast: 0, normal: 0, slow: 0 };
  }

  const items = keys.map((key) => {
    const exact = (durations[key] / total) * 100;
    return {
      key,
      percent: Math.floor(exact),
      remainder: exact - Math.floor(exact),
    };
  });

  let remaining = 100 - items.reduce((sum, item) => sum + item.percent, 0);
  items
    .slice()
    .sort((a, b) => b.remainder - a.remainder)
    .forEach((item) => {
      if (remaining > 0) {
        item.percent += 1;
        remaining -= 1;
      }
    });

  return items.reduce((acc, item) => {
    acc[item.key] = item.percent;
    return acc;
  }, {});
}

// 현재 시점까지의 직전 상태 체류 시간을 누적
function accumulateStatusDuration(now, nextStatus) {
  if (lastStatus && lastStatusTimestamp !== null) {
    const deltaMs = Math.max(0, now - lastStatusTimestamp);
    statusDurationsMs[lastStatus] += deltaMs;
  }

  if (nextStatus === 'fast' || nextStatus === 'normal' || nextStatus === 'slow') {
    lastStatus = nextStatus;
    lastStatusTimestamp = now;
  }
}

// SPM 수치를 목표 기준 대비 상태('fast' | 'normal' | 'slow')로 판별
function classifyStatus(spm) {
  if (spm > config.targetSPM + config.tolerance) return 'fast';
  if (spm < config.targetSPM - config.tolerance) return 'slow';
  return 'normal';
}

// 한글/영문/숫자만 남겨 실제 발화 음절 수 산출
export function countSyllables(text = '') {
  return text.replace(/[^\uAC00-\uD7A3a-zA-Z0-9]/g, '').length;
}

// 목표 속도 및 오차 범위 설정
export function initPace({ targetSPM = 330, tolerance = 50 } = {}) {
  config = { targetSPM, tolerance };
}

// 속도 측정 및 통계 상태 초기화
export function startPace() {
  startTime = Date.now();
  endTime = null;
  latestCharCount = 0;
  snapshots = [{ timestamp: startTime, charCount: 0 }];

  timelineMap = new Map();
  statusDurationsMs = { fast: 0, normal: 0, slow: 0 };
  lastStatus = null;
  lastStatusTimestamp = null;
}

// speech.js의 onResult에서 받은 fullText로 실시간 SPM 산출 및 이력 기록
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

  // 전체 평균 SPM 계산
  const avgSPM = Math.round(charCount / (elapsedMs / 60000));

  // 최근 10초 이동 평균 SPM 계산
  const oldest = snapshots[0];
  const windowElapsedMs = now - oldest.timestamp;
  const windowCharDiff = Math.max(0, charCount - oldest.charCount);
  const currentSPM =
    windowElapsedMs >= 2000
      ? Math.round(windowCharDiff / (windowElapsedMs / 60000))
      : avgSPM;

  const status = classifyStatus(currentSPM);

  // 상태별 누적 시간 및 시간별 그래프 포인트 기록
  accumulateStatusDuration(now, status);
  timelineMap.set(elapsedSec, {
    sec: elapsedSec,
    label: formatTimeLabel(elapsedSec),
    spm: currentSPM,
    avgSPM,
    status,
  });

  return {
    currentSPM,
    avgSPM,
    status,
    elapsedSec,
    charCount,
  };
}

// [마지막 분석 화면용] 시간별 속도 그래프 데이터 반환
export function getPaceGraphData(intervalSec = 1) {
  const safeInterval = Math.max(1, Math.floor(intervalSec));
  const sortedPoints = [...timelineMap.values()].sort((a, b) => a.sec - b.sec);

  let points = sortedPoints;

  // 지정한 초(intervalSec) 단위로 구간 평균 집계
  if (safeInterval > 1 && sortedPoints.length > 0) {
    const buckets = new Map();

    for (const pt of sortedPoints) {
      const bucketSec = Math.floor(pt.sec / safeInterval) * safeInterval;
      if (!buckets.has(bucketSec)) {
        buckets.set(bucketSec, { sumSpm: 0, sumAvg: 0, count: 0 });
      }
      const bucket = buckets.get(bucketSec);
      bucket.sumSpm += pt.spm;
      bucket.sumAvg += pt.avgSPM;
      bucket.count += 1;
    }

    points = [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([bucketSec, bucket]) => {
        const spm = Math.round(bucket.sumSpm / bucket.count);
        const avgSPM = Math.round(bucket.sumAvg / bucket.count);
        return {
          sec: bucketSec,
          label: formatTimeLabel(bucketSec),
          spm,
          avgSPM,
          status: classifyStatus(spm),
        };
      });
  }

  return {
    labels: points.map((p) => p.label),
    spmValues: points.map((p) => p.spm),
    statuses: points.map((p) => p.status),
    points,
    targetRange: {
      target: config.targetSPM,
      min: Math.max(0, config.targetSPM - config.tolerance),
      max: config.targetSPM + config.tolerance,
    },
  };
}

// [마지막 분석 화면용] 전체 시간 중 빠름/적정/느림 비율(%) 및 체류 시간(초) 반환
export function getPaceRatios() {
  const effectiveDurations = { ...statusDurationsMs };
  const totalMs =
    effectiveDurations.fast +
    effectiveDurations.normal +
    effectiveDurations.slow;

  // 짧은 테스트로 체류 시간이 0ms인 경우 타임라인 포인트 개수 기준으로 보정
  if (totalMs === 0 && timelineMap.size > 0) {
    const countWeights = { fast: 0, normal: 0, slow: 0 };
    for (const pt of timelineMap.values()) {
      if (countWeights[pt.status] !== undefined) {
        countWeights[pt.status] += 1;
      }
    }
    const percentages = calculateExactPercentages(countWeights);
    return {
      fast: percentages.fast,
      normal: percentages.normal,
      slow: percentages.slow,
      durationsSec: {
        fast: countWeights.fast,
        normal: countWeights.normal,
        slow: countWeights.slow,
      },
      totalMeasuredSec: timelineMap.size,
    };
  }

  const percentages = calculateExactPercentages(effectiveDurations);

  return {
    fast: percentages.fast,
    normal: percentages.normal,
    slow: percentages.slow,
    durationsSec: {
      fast: Math.round(effectiveDurations.fast / 1000),
      normal: Math.round(effectiveDurations.normal / 1000),
      slow: Math.round(effectiveDurations.slow / 1000),
    },
    totalMeasuredSec: Math.round(totalMs / 1000),
  };
}

// 속도 측정 종료 및 최종 구간 시간 반영
export function stopPace() {
  if (!startTime) return getPaceSummary();

  // 중복 호출 시 마지막 구간이 두 번 누적되지 않도록 방지
  if (!endTime) {
    endTime = Date.now();
    accumulateStatusDuration(endTime, null);
  }

  return getPaceSummary();
}

// 전체 평균 속도, 소요 시간, 그래프 및 비율 요약 반환
export function getPaceSummary(graphIntervalSec = 1) {
  if (!startTime) {
    return {
      avgSPM: 0,
      actualTimeSec: 0,
      totalSyllables: 0,
      paceGraph: getPaceGraphData(graphIntervalSec),
      paceRatios: getPaceRatios(),
    };
  }

  const finishTime = endTime || Date.now();
  const elapsedMs = Math.max(1000, finishTime - startTime);
  const actualTimeSec = Math.round(elapsedMs / 1000);
  const avgSPM = Math.round(latestCharCount / (elapsedMs / 60000));

  return {
    avgSPM,
    actualTimeSec,
    totalSyllables: latestCharCount,
    paceGraph: getPaceGraphData(graphIntervalSec),
    paceRatios: getPaceRatios(),
  };
}