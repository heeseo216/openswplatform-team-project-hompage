// 담당: 편채영
// Web Speech API 기반 실시간 음성 인식 및 자동 재연결
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let isListening = false;
let isUserStopped = false;
let finalTranscript = '';
let restartTimer = null;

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