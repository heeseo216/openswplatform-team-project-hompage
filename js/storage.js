// 담당: 편채영
// LocalStorage 대본, 설정, 연습 기록 및 API 키 관리
const STORAGE_KEYS = {
  SCRIPT: 'prompter_current_script',
  SESSIONS: 'prompter_practice_sessions',
  SETTINGS: 'prompter_user_settings',
  API_KEY: 'prompter_gemini_api_key',
};

const DEFAULT_SETTINGS = {
  targetTimeSec: 180,
  targetSPM: 330,
  toleranceSPM: 50,
  gazeThreshold: 0.4,
};

// LocalStorage 안전 읽기
function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.error(`LocalStorage 읽기 오류 (${key}):`, err);
    return fallback;
  }
}

// LocalStorage 안전 저장
function safeWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.error(`LocalStorage 저장 오류 (${key}):`, err);
    return false;
  }
}

// 현재 대본 저장
export function saveScript(scriptText = '') {
  return safeWrite(STORAGE_KEYS.SCRIPT, scriptText);
}

// 저장된 대본 불러오기
export function getScript() {
  return safeRead(STORAGE_KEYS.SCRIPT, '');
}

// 사용자 설정 병합 저장
export function saveSettings(partialSettings = {}) {
  const merged = { ...getSettings(), ...partialSettings };
  safeWrite(STORAGE_KEYS.SETTINGS, merged);
  return merged;
}

// 사용자 설정 불러오기
export function getSettings() {
  return { ...DEFAULT_SETTINGS, ...safeRead(STORAGE_KEYS.SETTINGS, {}) };
}

// 날짜 기반 고유 세션 ID 생성
export function createSessionId(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

// 연습 세션 리포트 저장 (최신 기록이 맨 위에 위치)
export function saveSession({
  mode = 'prompter',
  targetTimeSec,
  actualTimeSec,
  avgSPM,
  eyeContactRate,
  spokenText,
  aiFeedback,
  paceGraph = null,
  paceRatios = null,
}) {
  const now = new Date();
  const newSession = {
    sessionId: createSessionId(now),
    date: now.toISOString().slice(0, 10),
    mode,
    targetTimeSec,
    actualTimeSec,
    avgSPM,
    eyeContactRate,
    spokenText,
    aiFeedback,
    paceGraph,
    paceRatios,
  };

  const sessions = getSessions();
  sessions.unshift(newSession);
  safeWrite(STORAGE_KEYS.SESSIONS, sessions);
  return newSession;
}

// 전체 연습 세션 목록 조회
export function getSessions() {
  return safeRead(STORAGE_KEYS.SESSIONS, []);
}

// 특정 세션 ID 단건 조회
export function getSessionById(sessionId) {
  return getSessions().find((item) => item.sessionId === sessionId) || null;
}

// 특정 세션 삭제
export function deleteSession(sessionId) {
  const filtered = getSessions().filter((item) => item.sessionId !== sessionId);
  safeWrite(STORAGE_KEYS.SESSIONS, filtered);
  return filtered;
}

// 전체 세션 기록 초기화
export function clearAllSessions() {
  localStorage.removeItem(STORAGE_KEYS.SESSIONS);
}

// Gemini API 키 로컬 저장 (Git 유출 방지)
export function saveApiKey(apiKey = '') {
  localStorage.setItem(STORAGE_KEYS.API_KEY, apiKey.trim());
}

// 저장된 Gemini API 키 조회
export function getApiKey() {
  return localStorage.getItem(STORAGE_KEYS.API_KEY) || '';
}

// 저장된 Gemini API 키 삭제
export function clearApiKey() {
  localStorage.removeItem(STORAGE_KEYS.API_KEY);
}