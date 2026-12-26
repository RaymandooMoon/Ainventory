/**
 * Copy for the one-time AI-processing consent modal (KO/EN kept in pairs).
 * Accuracy notes for reviewers: the server calls the Gemini Developer API
 * (server/geminiClient.js); the try-on can use Vertex AI instead when configured
 * (server/vton/gemini.js). Make no claims about Google's data use beyond that.
 */
export type AiConsentCopyPair = { readonly ko: string; readonly en: string };

export const AI_CONSENT_COPY = {
  pill: { ko: 'AI 처리 동의', en: 'AI processing' },
  title: {
    ko: 'Google AI에 필요한 정보를 보내도 될까요?',
    en: 'Send the data AI features need to Google AI?',
  },
  desc: {
    ko: '사진 인식, 옷장 질문, 오늘의 코디 제안, 실사 피팅, 실물 확인, 사용 제보 분류에 Google의 Gemini AI를 써요. 동의하면 각 기능에 필요한 아래 정보가 Google로 전송돼요.',
    en: "We use Google's Gemini AI for photo recognition, closet chat, daily outfit advice, realistic try-on, live item verification, and feedback triage. If you agree, the items below are sent to Google for each feature.",
  },
  sentItems: [
    {
      ko: '온보딩 추정: 올린 사진(얼굴 포함)과 성별·연령대 힌트로, 사진에서 추정할 수 있을 때 성별·연령대·키·몸무게·체지방률·체형을 미리 채워요',
      en: 'Onboarding estimate: uploaded photo (including your face) and gender/age-group hints to prefill gender, age group, height, weight, body fat and build when the photo allows it',
    },
    {
      ko: '실사 피팅: 얼굴 사진, 키·몸무게 등 신체·프로필 정보, 입혀 볼 옷 사진',
      en: 'Realistic try-on: face photo, body and profile details (height, weight, etc.), and photos of clothes to try on',
    },
    {
      ko: '옷 등록·인식: 옷 사진, 상품 링크, 상표·세탁 라벨, 화면 캡처',
      en: 'Garment recognition: clothing photos, product links, neck and care tags, and screenshots',
    },
    {
      ko: '오늘의 코디 제안: 옷장 목록, 장소 이름, 날씨, 퍼스널 컬러, 체형',
      en: 'Daily outfit advice: closet list, place name, weather, personal color, and body shape',
    },
    {
      ko: '옷장 질문 대화: 질문, 이전 대화, 옷장 목록, 날씨',
      en: 'Closet chat: your question, conversation history, closet list, and weather',
    },
    {
      ko: '실물·구매 확인: 라이브 촬영 사진과 구매 영수증 사진',
      en: 'Item verification: live capture photos and receipt photos',
    },
    {
      ko: '사용 제보: 제보 내용, 기기 정보, 오류 기록',
      en: 'Feedback reports: report text, device details, and error lines',
    },
  ],
  recipientLabel: { ko: '받는 곳', en: 'Sent to' },
  recipient: {
    ko: 'Google Gemini API (설정에 따라 Google Cloud Vertex AI)',
    en: 'Google Gemini API (Google Cloud Vertex AI in some setups)',
  },
  purposeLabel: { ko: '목적', en: 'Why' },
  purpose: {
    ko: '성별·연령대·키·몸무게·체지방률·체형 추정, 옷 정보 자동 입력, 오늘의 코디 문구 제안, 옷장 질문 답변, 실사 피팅 이미지 생성, 실물·영수증 확인, 사용 제보 분류',
    en: 'Estimating gender, age group, height, weight, body fat and build, filling in garment details, writing daily outfit advice, answering closet questions, creating realistic try-on images, verifying live items and receipts, and triaging feedback reports',
  },
  declineNote: {
    ko: '동의하지 않아도 옷 직접 입력, 기기 내 배경 제거, 날씨·옷장 규칙 기반 코디 제안, 플랫레이 룩북은 그대로 쓸 수 있어요. 사진으로 옷 인식, 옷장 질문 대화, 실사 피팅, 실물 확인은 동작하지 않아요. 직접 연결한 AI 계정이 있으면 그 계정으로는 계속 쓸 수 있어요. 계정 설정에서 언제든 철회할 수 있어요.',
    en: 'You can say no and still type in clothes by hand, remove backgrounds on your device, get rule-based looks from weather and your closet, and use the flat-lay lookbook. Photo recognition, closet chat, realistic try-on, and live item verification do not work without consent. If you connect your own AI account, you can keep using it without this consent. You can withdraw anytime in Account Settings.',
  },
  agree: { ko: '동의하고 계속', en: 'Agree and continue' },
  saving: { ko: '저장하는 중…', en: 'Saving…' },
  decline: { ko: '나중에', en: 'Not now' },
  close: { ko: '닫기', en: 'Close' },
  saveError: {
    ko: '동의를 저장하지 못했어요. 다시 시도해 주세요.',
    en: 'Could not save your choice. Please try again.',
  },
} as const;

export const AI_CONSENT_REFUSED_COPY = {
  closetChat: {
    ko: 'AI 처리 동의가 필요해요. 질문은 입력창에 남겨 두었으니, 동의한 뒤 다시 보내 주세요.',
    en: 'AI processing consent is needed. Your question is still in the box so you can send it after agreeing.',
  },
  garmentManual: {
    ko: 'AI 처리 동의가 없어 자동 인식을 건너뛰었어요. 아래에서 직접 입력해 등록할 수 있어요.',
    en: 'Auto-recognition was skipped without AI consent. You can enter the item details by hand below.',
  },
  garmentLabelNoFront: {
    ko: 'AI 처리 동의가 없어 라벨 인식을 건너뛰었어요. 직접 입력해 등록할 수 있어요.',
    en: 'Label recognition was skipped without AI consent. You can enter the item details by hand.',
  },
  studioCutout: {
    ko: 'AI 처리 동의가 없어 배경 보정을 건너뛰었어요. 기기에서 만든 이미지로 계속 등록할 수 있어요.',
    en: 'Background refinement was skipped without AI consent. You can keep going with your on-device image.',
  },
  liveCapture: {
    ko: '실물 촬영 확인에는 AI 처리 동의가 필요해요. 동의한 뒤 다시 확인해 주세요.',
    en: 'Live item verification needs AI processing consent. Agree to continue verifying.',
  },
} as const;

/** One line under an answer when clothes of other members were left out of a shared closet. */
export function formatExcludedGarmentsNote(count: number | undefined, lang: 'ko' | 'en'): string {
  if (!count || count <= 0) return '';
  return lang === 'en'
    ? `Left out ${count} ${count === 1 ? 'item' : 'items'} of other members in this shared closet.`
    : `공유 옷장에서 다른 회원의 옷 ${count}벌은 빼고 답했어요.`;
}

export const CAPTURE_CHECK_UNAVAILABLE_CODE = 'CAPTURE_CHECK_UNAVAILABLE';

export const CAPTURE_CHECK_UNAVAILABLE_COPY = {
  ko: '지금은 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
  en: "We can't check this right now. Please try again in a moment.",
} as const;
