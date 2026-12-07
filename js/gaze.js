// 담당: 편채영
// MediaPipe 기반 웹캠 아이컨택 추적 및 응시율 계산
import {
  FaceLandmarker,
  FilesetResolver,
} from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.mjs';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

let faceLandmarker = null;
let mediaStream = null;
let detectTimer = null;
let lastVideoTime = -1;

let totalSamples = 0;
let contactSamples = 0;
let consecutiveAwayCount = 0;

// 시선 이탈 기준값, 샘플링 주기(ms), 경고 활성화 연속 이탈 횟수
let options = {
  threshold: 0.4,
  sampleIntervalMs: 250,
  warningTriggerCount: 6,
};

// MediaPipe 얼굴 랜드마크 모델 초기화 (최초 1회 호출)
export async function initGaze(customOptions = {}) {
  options = { ...options, ...customOptions };

  if (faceLandmarker) return true;

  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate: 'GPU',
    },
    outputFaceBlendshapes: true,
    runningMode: 'VIDEO',
    numFaces: 1,
  });

  return true;
}

// 웹캠 실행 및 실시간 아이컨택 추적 시작
export async function startGaze(videoElement, { onUpdate, onError } = {}) {
  if (!videoElement) {
    onError?.('웹캠을 표시할 video 요소가 없습니다.');
    return false;
  }

  try {
    if (!faceLandmarker) {
      await initGaze();
    }

    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: 640, height: 480 },
      audio: false,
    });

    videoElement.srcObject = mediaStream;
    await videoElement.play();

    totalSamples = 0;
    contactSamples = 0;
    consecutiveAwayCount = 0;
    lastVideoTime = -1;

    clearInterval(detectTimer);
    detectTimer = setInterval(() => {
      runDetection(videoElement, onUpdate);
    }, options.sampleIntervalMs);

    return true;
  } catch (err) {
    console.error('웹캠/아이컨택 시작 실패:', err);
    const msg =
      err.name === 'NotAllowedError'
        ? '웹캠 권한이 차단되었습니다. 브라우저 주소창에서 허용해 주세요.'
        : '웹캠을 시작할 수 없습니다. 카메라 연결 상태를 확인해 주세요.';
    onError?.(msg);
    return false;
  }
}

// 현재 비디오 프레임에서 정면 응시 여부 판별
function runDetection(videoElement, onUpdate) {
  if (
    !faceLandmarker ||
    videoElement.readyState < 2 ||
    videoElement.videoWidth === 0 ||
    videoElement.currentTime === lastVideoTime
  ) {
    return;
  }

  lastVideoTime = videoElement.currentTime;
  const result = faceLandmarker.detectForVideo(videoElement, performance.now());
  totalSamples++;

  // 얼굴이 화면에서 벗어난 경우
  if (!result.faceBlendshapes || result.faceBlendshapes.length === 0) {
    consecutiveAwayCount++;
    onUpdate?.({
      isLookingFront: false,
      isWarning: consecutiveAwayCount >= options.warningTriggerCount,
      eyeContactRate: calculateRate(),
      faceDetected: false,
    });
    return;
  }

  const categories = result.faceBlendshapes[0].categories;
  const getScore = (name) =>
    categories.find((item) => item.categoryName === name)?.score ?? 0;

  const lookDown = Math.max(getScore('eyeLookDownLeft'), getScore('eyeLookDownRight'));
  const lookOut = Math.max(getScore('eyeLookOutLeft'), getScore('eyeLookOutRight'));
  const lookIn = Math.max(getScore('eyeLookInLeft'), getScore('eyeLookInRight'));

  const isLookingFront =
    lookDown <= options.threshold &&
    lookOut <= options.threshold &&
    lookIn <= options.threshold;

  if (isLookingFront) {
    contactSamples++;
    consecutiveAwayCount = 0;
  } else {
    consecutiveAwayCount++;
  }

  onUpdate?.({
    isLookingFront,
    isWarning: consecutiveAwayCount >= options.warningTriggerCount,
    eyeContactRate: calculateRate(),
    faceDetected: true,
  });
}

// 누적 샘플 대비 정면 응시 비율(%) 계산
function calculateRate() {
  if (totalSamples === 0) return 0;
  return Math.round((contactSamples / totalSamples) * 100);
}

// 웹캠 스트림 및 시선 추적 종료
export function stopGaze(videoElement) {
  clearInterval(detectTimer);
  detectTimer = null;

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }

  if (videoElement) {
    videoElement.srcObject = null;
  }

  return getGazeSummary();
}

// 최종 아이컨택 통계 요약 반환
export function getGazeSummary() {
  return {
    eyeContactRate: calculateRate(),
    totalSamples,
    contactSamples,
  };
}