// 담당: 편채영
// Web Speech API 기반 실시간 음성 인식, 권한 사전 동의 및 자동 재연결
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let isListening = false;
let isUserStopped = false;
let finalTranscript = '';
let restartTimer = null;

// 체크박스 동의 시점에 크롬 마이크 권한을 미리 요청하고 스트림은 즉시 해제
export async function requestMicrophonePermission() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return {
      granted: false,
      error: 'unsupported',
      message: '현재 환경에서는 마이크 권한을 요청할 수 없습니다. localhost 또는 HTTPS 환경에서 실행해 주세요.',
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // 권한만 미리 확보하고 실제 연습 전까지 마이크 점유는 즉시 해제
    stream.getTracks().forEach((track) => track.stop());

    return {
      granted: true,
      error: null,
      message: '마이크 사용 권한이 확인되었습니다.',
    };
  } catch (err) {
    let message = '마이크 권한 요청에 실패했습니다.';
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      message = '마이크 권한이 차단되었습니다. 브라우저 주소창 왼쪽 아이콘에서 권한을 허용한 뒤 다시 체크해 주세요.';
    } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      message = '연결된 마이크를 찾을 수 없습니다.';
    }

    return {
      granted: false,
      error: err.name || 'unknown',
      message,
    };
  }
}

// editor.js의 마이크 동의 체크박스에 권한 요청 이벤트 연결
export function bindMicrophoneConsent(
  target = '#microphone-consent',
  { onGrant, onDeny, onUncheck } = {}
) {
  const checkbox = typeof target === 'string' ? document.querySelector(target) : target;
  if (!checkbox) return false;

  const handleChange = async () => {
    if (!checkbox.checked) {
      window.PaceCueEditor?.showMessage?.('');
      onUncheck?.();
      return;
    }

    checkbox.disabled = true;
    const result = await requestMicrophonePermission();
    checkbox.disabled = false;

    if (!result.granted) {
      checkbox.checked = false;
      window.PaceCueEditor?.showMessage?.(result.message);
      onDeny?.(result);
      return;
    }

    window.PaceCueEditor?.showMessage?.(result.message);
    onGrant?.(result);
  };

  checkbox.addEventListener('change', handleChange);
  return () => checkbox.removeEventListener('change', handleChange);
}

// 음성 인식 모듈 초기화 및 이벤트 콜백 등록
export function initSpeech({ onResult, onStatusChange, onError } = {}) {
  if (!SpeechRecognition) {
    const msg = '이 브라우저는 음성 인식을 지원하지 않습니다. Chrome 또는 Edge를 사용해 주세요.';
    onStatusChange?.('error', msg);
    onError?.('unsupported', msg);
    return false;
  }

  recognition = new SpeechRecognition();
  recognition.lang = 'ko-KR';
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onstart = () => {
    isListening = true;
    onStatusChange?.('listening', '음성 인식 중...');
  };

  recognition.onresult = (event) => {
    let interimTranscript = '';

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += text + ' ';
      } else {
        interimTranscript += text;
      }
    }

    onResult?.({
      finalTranscript: finalTranscript.trim(),
      interimTranscript: interimTranscript.trim(),
      fullText: (finalTranscript + interimTranscript).trim(),
    });
  };

  recognition.onerror = (event) => {
    let msg = `음성 인식 오류가 발생했습니다. (${event.error})`;

    if (event.error === 'not-allowed') {
      msg = '마이크 권한이 차단되었습니다. 브라우저 주소창에서 권한을 허용해 주세요.';
      isUserStopped = true;
    } else if (event.error === 'audio-capture') {
      msg = '연결된 마이크를 찾을 수 없습니다.';
      isUserStopped = true;
    } else if (event.error === 'no-speech') {
      msg = '음성이 감지되지 않았습니다.';
    } else if (event.error === 'aborted') {
      return;
    }

    onError?.(event.error, msg);
    if (isUserStopped) {
      onStatusChange?.('error', msg);
    }
  };

  recognition.onend = () => {
    isListening = false;

    // 사용자가 직접 중지한 게 아니면 자동 재시작
    if (!isUserStopped) {
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (!isUserStopped && !isListening) {
          try {
            recognition.start();
          } catch (err) {
            console.error('음성 인식 자동 재시작 실패:', err);
          }
        }
      }, 150);
      return;
    }

    onStatusChange?.('stopped', '음성 인식 중지됨');
  };

  return true;
}

// 음성 인식 시작
export function startSpeech() {
  if (!recognition) {
    throw new Error('initSpeech()를 먼저 호출해야 합니다.');
  }
  if (isListening) return;

  finalTranscript = '';
  isUserStopped = false;
  clearTimeout(restartTimer);
  recognition.start();
}

// 음성 인식 중지
export function stopSpeech() {
  if (!recognition) return;

  isUserStopped = true;
  clearTimeout(restartTimer);
  if (isListening) {
    recognition.stop();
  }
}

// 최종 확정된 발화 텍스트 반환
export function getFinalTranscript() {
  return finalTranscript.trim();
}

// 현재 음성 인식 동작 여부 반환
export function isSpeechRunning() {
  return isListening;
}