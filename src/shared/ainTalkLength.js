export const AIN_TALK_MAX_LENGTH = 1000;

export function ainTalkLengthError(body, lang) {
  if (String(body ?? '').length <= AIN_TALK_MAX_LENGTH) return null;
  return String(lang).trim().toLowerCase() === 'en'
    ? `Keep your message to ${AIN_TALK_MAX_LENGTH} characters or fewer.`
    : `메시지는 ${AIN_TALK_MAX_LENGTH}자까지 보낼 수 있습니다.`;
}
