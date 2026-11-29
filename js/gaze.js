// 담당: 
// 

// 담당: 편채영
import {
  FaceLandmarker,
  FilesetResolver,
} from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.js';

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

let options = {
  threshold: 0.4,          // 시선 이탈 기준값 (낮을수록 엄격)
  sampleIntervalMs: 250,   // 0.25초마다 측정
  warningTriggerCount: 6,  // 연속 6회(1.5초) 이탈 시 경고 활성화
};

/**
 * MediaPipe 모델 초기화 (최초 1회 호출)
 */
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

/**
 * 웹캠 실행 및 실시간 아이컨택 추적 시작
 * @param {HTMLVideoElement} videoElement - 웹캠 영상을 연결할 <video> 요소
 * @param {Object} callbacks
 * @param {Function} callbacks.onUpdate - ({ isLookingFront, isWarning, eyeContactRate, faceDetected }) => void
 * @param {Function} callbacks.onError - (errorMessage: string) => void
 */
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

function calculateRate() {
  if (totalSamples === 0) return 0;
  return Math.round((contactSamples / totalSamples) * 100);
}

/**
 * 웹캠 및 추적 종료
 */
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

export function getGazeSummary() {
  return {
    eyeContactRate: calculateRate(),
    totalSamples,
    contactSamples,
  };
}