// 담당: 편채영
const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

const API_TIMEOUT_MS = 15000;
const FILLER_WORDS = ['음', '어', '그', '약간', '이제', '막', '진짜', '좀'];

// 타임아웃이 적용된 Gemini API 공통 호출
async function requestGeminiJson(prompt, apiKey, temperature = 0.3) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const response = await fetch(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Gemini API HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini 응답 텍스트가 비어 있습니다.');
    }

    const cleanedJson = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
    return JSON.parse(cleanedJson);
  } finally {
    clearTimeout(timer);
  }
}

// API 실패·키 미입력 시 문단 기반 기본 흐름 요약 생성
function buildFallbackFlow(originalScript = '', reason = '') {
  const paragraphs = originalScript
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  // 문단이 1개뿐이면 문장 단위로 묶어 3~4단계로 분할
  const chunks =
    paragraphs.length >= 2
      ? paragraphs.slice(0, 6)
      : (originalScript.match(/[^.!?]+[.!?]*/g) || [originalScript])
          .map((s) => s.trim())
          .filter(Boolean)
          .reduce((acc, sentence, idx, arr) => {
            const groupSize = Math.max(1, Math.ceil(arr.length / 4));
            const groupIdx = Math.floor(idx / groupSize);
            acc[groupIdx] = acc[groupIdx] ? `${acc[groupIdx]} ${sentence}` : sentence;
            return acc;
          }, []);

  const defaultLabels = ['도입', '전개 1', '전개 2', '전개 3', '전개 4', '결론'];

  const flow = chunks.map((chunk, index) => {
    const isLast = index === chunks.length - 1 && chunks.length > 1;
    const section = isLast ? '결론' : defaultLabels[index] || `단계 ${index + 1}`;
    const firstSentence = chunk.split(/[.!?]/)[0].trim();
    const summary =
      firstSentence.length > 45 ? `${firstSentence.slice(0, 45)}...` : firstSentence;

    const keywords = [
      ...new Set(
        chunk
          .replace(/[^\uAC00-\uD7A3a-zA-Z0-9\s]/g, '')
          .split(/\s+/)
          .filter((word) => word.length >= 2)
      ),
    ].slice(0, 3);

    return {
      step: index + 1,
      section,
      summary,
      keywords,
    };
  });

  return {
    overallSummary:
      reason || '대본의 문단 구조를 기준으로 핵심 흐름을 정리했습니다.',
    flow,
    isFallback: true,
  };
}

// [실전 모드] Gemini API로 대본 전체의 발표 흐름 및 키워드 요약
export async function summarizeScriptFlow({ originalScript = '', apiKey = '' } = {}) {
  const trimmedScript = originalScript.trim();

  if (!trimmedScript) {
    return {
      overallSummary: '입력된 대본이 없습니다.',
      flow: [],
      isFallback: true,
    };
  }

  if (!apiKey.trim()) {
    return buildFallbackFlow(
      trimmedScript,
      'Gemini API 키가 입력되지 않아 문단 기반 기본 흐름으로 표시됩니다.'
    );
  }

  const prompt = `
너는 발표 코치야. 발표자가 전체 문장을 읽지 않고 흐름만 보며 실전 연습을 할 수 있도록, 아래 대본을 3~6개의 논리적 단계로 요약해서 반드시 지정된 JSON 형식으로만 응답해 줘.

[원본 대본]
${trimmedScript}

응답 JSON 스키마:
{
  "overallSummary": "발표 전체 주제를 한 문장으로 요약",
  "flow": [
    {
      "step": 1,
      "section": "단계명 (예: 도입 - 문제 제기)",
      "summary": "발표자가 한눈에 보고 떠올릴 수 있는 핵심 내용 1줄 (35자 이내)",
      "keywords": ["핵심 키워드1", "핵심 키워드2", "핵심 키워드3"]
    }
  ]
}
`.trim();

  try {
    const parsed = await requestGeminiJson(prompt, apiKey, 0.2);
    const flowList = Array.isArray(parsed.flow)
      ? parsed.flow.map((item, idx) => ({
          step: Number(item.step) || idx + 1,
          section: String(item.section || `단계 ${idx + 1}`),
          summary: String(item.summary || ''),
          keywords: Array.isArray(item.keywords) ? item.keywords.map(String) : [],
        }))
      : [];

    if (flowList.length === 0) {
      throw new Error('흐름 요약 항목이 비어 있습니다.');
    }

    return {
      overallSummary: String(parsed.overallSummary || '발표 흐름 요약'),
      flow: flowList,
      isFallback: false,
    };
  } catch (err) {
    console.error('Gemini 흐름 요약 실패, 로컬 요약으로 대체:', err);
    return buildFallbackFlow(
      trimmedScript,
      '네트워크 또는 API 오류로 문단 기반 기본 흐름으로 대체되었습니다.'
    );
  }
}

// 로컬 습관어(추임새) 카운트
export function countFillerWords(spokenText = '') {
  const counts = {};
  const tokens = spokenText.split(/\s+/).filter(Boolean);

  for (const filler of FILLER_WORDS) {
    const matched = tokens.filter(
      (token) => token === filler || token === `${filler}...` || token === `${filler},`
    ).length;
    if (matched > 0) {
      counts[filler] = matched;
    }
  }

  return counts;
}

// 로컬 대본 일치율 계산
export function calculateLocalMatchRate(originalScript = '', spokenText = '') {
  const clean = (str) =>
    str
      .replace(/[^\uAC00-\uD7A3a-zA-Z0-9\s]/g, '')
      .split(/\s+/)
      .filter((word) => word.length >= 2);

  const scriptWords = clean(originalScript);
  if (scriptWords.length === 0) return 0;

  const spokenSet = new Set(clean(spokenText));
  const hitCount = scriptWords.filter((word) => spokenSet.has(word)).length;

  return Math.min(100, Math.round((hitCount / scriptWords.length) * 100));
}

// API 호출 실패 또는 키 미입력 시 기본 분석 결과 생성
function buildFallbackResult({
  originalScript,
  spokenText,
  avgSPM,
  targetSPM = 330,
  toleranceSPM = 50,
  eyeContactRate = null,
  reason,
}) {
  const scriptMatchRate = calculateLocalMatchRate(originalScript, spokenText);
  const fillerWords = countFillerWords(spokenText);

  let paceComment = '적정한 속도로 발표를 진행했습니다.';
  if (avgSPM > targetSPM + toleranceSPM) {
    paceComment = '말 빠르기가 다소 빠른 편이므로 문장 끝에서 호흡을 길게 두어 보세요.';
  } else if (avgSPM > 0 && avgSPM < targetSPM - toleranceSPM) {
    paceComment = '말 빠르기가 다소 느린 편이므로 핵심 문장에 리듬감을 살려 보세요.';
  }

  const gazeComment =
    typeof eyeContactRate === 'number'
      ? ` 전체 아이컨택 비율은 ${eyeContactRate}%로 측정되었습니다.`
      : '';

  return {
    fillerWords,
    scriptMatchRate,
    missingPoints: [reason || 'AI 상세 분석 대신 기본 통계 분석이 적용되었습니다.'],
    feedback: `${paceComment}${gazeComment}`,
    isFallback: true,
  };
}

// [발표 종료 후] Gemini API로 발표 음성 텍스트 심층 분석
export async function analyzePresentation({
  originalScript = '',
  spokenText = '',
  avgSPM = 0,
  targetSPM = 330,
  toleranceSPM = 50,
  paceRatios = null,
  eyeContactRate = null,
  apiKey = '',
}) {
  if (!spokenText.trim()) {
    return {
      fillerWords: {},
      scriptMatchRate: 0,
      missingPoints: ['인식된 발화 텍스트가 없어 분석을 진행할 수 없습니다.'],
      feedback: '마이크 입력 상태를 확인한 뒤 다시 연습해 보세요.',
      isFallback: true,
    };
  }

  if (!apiKey.trim()) {
    return buildFallbackResult({
      originalScript,
      spokenText,
      avgSPM,
      targetSPM,
      toleranceSPM,
      eyeContactRate,
      reason: 'Gemini API 키가 입력되지 않아 로컬 기본 분석 결과만 표시됩니다.',
    });
  }

  const minSPM = Math.max(0, targetSPM - toleranceSPM);
  const maxSPM = targetSPM + toleranceSPM;

  const paceRatioLine = paceRatios
    ? `- 속도 구간 비율: 빠름 ${paceRatios.fast}%, 적정 ${paceRatios.normal}%, 느림 ${paceRatios.slow}%`
    : '- 속도 구간 비율: 정보 없음';

  const gazeLine =
    typeof eyeContactRate === 'number'
      ? `- 웹캠 아이컨택 비율: ${eyeContactRate}%`
      : '- 웹캠 아이컨택 비율: 미측정 (웹캠 미사용이므로 피드백에서 아이컨택 언급 제외)';

  const prompt = `
너는 대학생 발표 및 면접 전문 코치야. 아래 데이터를 분석해서 반드시 지정된 JSON 형식으로만 응답해 줘.
실제 발화 텍스트는 브라우저 음성 인식(STT) 결과이므로 사소한 띄어쓰기나 동음이의어 오인식은 감점하지 말고, 핵심 의미 전달 위주로 평가해 줘.

[원본 대본]
${originalScript || '(대본 없음)'}

[실제 발화 텍스트]
${spokenText}

[측정 지표]
- 평균 말 빠르기: ${avgSPM} SPM (적정 기준: ${minSPM}~${maxSPM} SPM)
${paceRatioLine}
${gazeLine}

응답 JSON 스키마:
{
  "fillerWords": { "습관어": 횟수(양의 정수, 감지된 습관어가 없으면 빈 객체 {}) },
  "scriptMatchRate": 0에서 100 사이 정수 (의미 전달 기준 일치율, 원본 대본이 없으면 0),
  "missingPoints": ["대본에서 누락되거나 어색하게 전달된 핵심 내용 0~3개 (누락이 없거나 대본이 없으면 빈 배열 [])"],
  "feedback": "측정된 지표(말 빠르기, 속도 비율, 습관어, 아이컨택 측정 시 포함)를 바탕으로 한 구체적이고 격려가 담긴 2~3문장 코칭"
}
`.trim();

  try {
    const parsed = await requestGeminiJson(prompt, apiKey, 0.3);

    return {
      fillerWords: parsed.fillerWords || {},
      scriptMatchRate: Number(parsed.scriptMatchRate) || 0,
      missingPoints: Array.isArray(parsed.missingPoints) ? parsed.missingPoints : [],
      feedback: parsed.feedback || '분석이 완료되었습니다.',
      isFallback: false,
    };
  } catch (err) {
    console.error('Gemini API 분석 실패, 로컬 분석으로 대체:', err);
    return buildFallbackResult({
      originalScript,
      spokenText,
      avgSPM,
      targetSPM,
      toleranceSPM,
      eyeContactRate,
      reason: '네트워크 또는 API 오류로 인해 로컬 기본 분석으로 대체되었습니다.',
    });
  }
}