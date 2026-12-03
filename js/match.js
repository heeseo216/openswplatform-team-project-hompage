// 담당: 
//

// 담당: 편채영
const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

const FILLER_WORDS = ['음', '어', '그', '약간', '이제', '막', '진짜', '좀'];

/**
 * 로컬 습관어(추임새) 카운트 (API 실패 시 대체용)
 */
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

/**
 * 로컬 대본 일치율 계산 (단어 기반 Jaccard/포함률 추정)
 */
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

/**
 * API 호출 실패 또는 키 미입력 시 기본 분석 결과 생성
 */
function buildFallbackResult({ originalScript, spokenText, avgSPM, eyeContactRate, reason }) {
  const scriptMatchRate = calculateLocalMatchRate(originalScript, spokenText);
  const fillerWords = countFillerWords(spokenText);

  let paceComment = '적정한 속도로 발표를 진행했습니다.';
  if (avgSPM > 380) paceComment = '말 빠르기가 다소 빠른 편이므로 문장 끝에서 호흡을 길게 두어 보세요.';
  else if (avgSPM > 0 && avgSPM < 280) paceComment = '말 빠르기가 다소 느린 편이므로 핵심 문장에 리듬감을 살려 보세요.';

  return {
    fillerWords,
    scriptMatchRate,
    missingPoints: [reason || 'AI 상세 분석 대신 기본 통계 분석이 적용되었습니다.'],
    feedback: `${paceComment} 전체 아이컨택 비율은 ${eyeContactRate}%로 측정되었습니다.`,
    isFallback: true,
  };
}

/**
 * Gemini API를 호출해 발표 음성 텍스트 심층 분석
 */
export async function analyzePresentation({
  originalScript = '',
  spokenText = '',
  avgSPM = 0,
  eyeContactRate = 0,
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
      eyeContactRate,
      reason: 'Gemini API 키가 입력되지 않아 로컬 기본 분석 결과만 표시됩니다.',
    });
  }

  const prompt = `
너는 대학생 발표 및 면접 전문 코치야. 아래 데이터를 분석해서 반드시 지정된 JSON 형식으로만 응답해 줘.

[원본 대본]
${originalScript || '(대본 없음)'}

[실제 발화 텍스트]
${spokenText}

[측정 지표]
- 평균 말 빠르기: ${avgSPM} SPM (한국어 적정 기준: 300~360 SPM)
- 웹캠 아이컨택 비율: ${eyeContactRate}%

응답 JSON 스키마:
{
  "fillerWords": { "습관어": 횟수 },
  "scriptMatchRate": 0에서 100 사이 정수 (대본이 없으면 0),
  "missingPoints": ["대본에서 누락되거나 어색하게 전달된 핵심 구간 1~3개"],
  "feedback": "말 빠르기, 아이컨택, 습관어를 종합한 구체적인 2~3문장 코칭"
}
`.trim();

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
          temperature: 0.3,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Gemini API HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini 응답 텍스트가 비어 있습니다.');
    }

    // 혹시 모를 마크다운 코드펜스 제거 후 파싱
    const cleanedJson = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
    const parsed = JSON.parse(cleanedJson);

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
      eyeContactRate,
      reason: '네트워크 또는 API 오류로 인해 로컬 기본 분석으로 대체되었습니다.',
    });
  }
}