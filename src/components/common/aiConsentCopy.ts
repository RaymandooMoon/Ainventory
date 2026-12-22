/**
 * Copy for the one-time AI-processing consent modal (KO/EN kept in pairs).
 * Accuracy notes for reviewers: the server calls the Gemini Developer API
 * (server/geminiClient.js); the try-on can use Vertex AI instead when configured
 * (server/vton/gemini.js). Make no claims about Google's data use beyond that.
 */
export type AiConsentCopyPair = { readonly ko: string; readonly en: string };

export const AI_CONSENT_COPY = {
  pill: { ko: 'AI 처리 동의', en: 'AI processing' },
  title: { ko: 'Google AI에 사진을 보내도 될까요?', en: 'Send your photo to Google AI?' },
  desc: {
    ko: '사진에서 추정할 수 있을 때 성별·연령대·키·몸무게·체지방률·체형을 미리 채우고, AI 실사 피팅 이미지를 만들 때 Google의 Gemini AI를 써요. 동의하면 각 기능에 필요한 아래 정보가 Google로 전송돼요.',
    en: "We use Google's Gemini AI to prefill your gender, age group, height, weight, body fat and build when the photo allows it, and to make realistic AI try-on images. If you agree, the items below are sent to Google for each feature.",
  },
  sentItems: [
    {
      ko: '온보딩 추정: 올린 사진(얼굴 포함)과 설정된 성별·연령대 힌트',
      en: 'Onboarding estimate: the photo you upload (including your face) and your gender/age-group hints',
    },
    {
      ko: '실사 AI 피팅: 얼굴 사진, 키·몸무게 등 신체 치수와 프로필, 입혀 볼 옷 사진',
      en: 'Realistic AI try-on: your face photo, height, weight and other body/profile details, and photos of the clothes in the try-on',
    },
  ],
  recipientLabel: { ko: '받는 곳', en: 'Sent to' },
  recipient: {
    ko: 'Google Gemini API (설정에 따라 Google Cloud Vertex AI)',
    en: 'Google Gemini API (Google Cloud Vertex AI in some setups)',
  },
  purposeLabel: { ko: '목적', en: 'Why' },
  purpose: {
    ko: '사진에서 추정할 수 있을 때 성별·연령대·키·몸무게·체지방률·체형 추정, AI 실사 피팅 이미지 생성',
    en: 'Estimating gender, age group, height, weight, body fat and build when the photo allows it, and creating realistic AI try-on images',
  },
  declineNote: {
    ko: '동의하지 않아도 앱은 그대로 쓸 수 있어요. 프로필·체형 추정과 실사 AI 피팅에 사진은 보내지 않고 키·몸무게는 직접 입력하며, AI 피팅 이미지 대신 플랫레이 룩북으로 보여드려요. 계정 설정에서 언제든 철회할 수 있어요.',
    en: "You can say no and keep using the app. Your photo isn't sent for profile and body estimates or realistic AI try-on: you'll enter your height and weight yourself, and we'll show a flat-lay lookbook instead of AI try-on images. You can withdraw anytime in Account Settings.",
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

