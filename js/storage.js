// 담당: 편채영
// LocalStorage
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

function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.error(`LocalStorage 읽기 오류 (${key}):`, err);
    return fallback;
  }
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.error(`LocalStorage 저장 오류 (${key}):`, err);
    return false;
  }
}

// --- 대본 관리 ---
export function saveScript(scriptText = '') {
  return safeWrite(STORAGE_KEYS.SCRIPT, scriptText);
}

export function getScript() {
  return safeRead(STORAGE_KEYS.SCRIPT, '');
}

// --- 사용자 설정 관리 ---
export function saveSettings(partialSettings = {}) {
  const merged = { ...getSettings(), ...partialSettings };
  safeWrite(STORAGE_KEYS.SETTINGS, merged);
  return merged;
}

export function getSettings() {
  return { ...DEFAULT_SETTINGS, ...safeRead(STORAGE_KEYS.SETTINGS, {}) };
}

// --- 연습 세션 리포트 관리 ---
export function createSessionId(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function saveSession({
  targetTimeSec,
  actualTimeSec,
  avgSPM,
  eyeContactRate,
  spokenText,
  aiFeedback,
}) {
  const now = new Date();
  const newSession = {
    sessionId: createSessionId(now),
    date: now.toISOString().slice(0, 10),
    targetTimeSec,
    actualTimeSec,
    avgSPM,
    eyeContactRate,
    spokenText,
    aiFeedback,
  };

  const sessions = getSessions();
  sessions.unshift(newSession); // 최신 기록이 맨 위로 오도록 추가
  safeWrite(STORAGE_KEYS.SESSIONS, sessions);
  return newSession;
}

export function getSessions() {
  return safeRead(STORAGE_KEYS.SESSIONS, []);
}

export function getSessionById(sessionId) {
  return getSessions().find((item) => item.sessionId === sessionId) || null;
}

export function deleteSession(sessionId) {
  const filtered = getSessions().filter((item) => item.sessionId !== sessionId);
  safeWrite(STORAGE_KEYS.SESSIONS, filtered);
  return filtered;
}

export function clearAllSessions() {
  localStorage.removeItem(STORAGE_KEYS.SESSIONS);
}

// --- Gemini API 키 로컬 관리 (Git 유출 방지) ---
export function saveApiKey(apiKey = '') {
  localStorage.setItem(STORAGE_KEYS.API_KEY, apiKey.trim());
}

export function getApiKey() {
  return localStorage.getItem(STORAGE_KEYS.API_KEY) || '';
}

export function clearApiKey() {
  localStorage.removeItem(STORAGE_KEYS.API_KEY);
}