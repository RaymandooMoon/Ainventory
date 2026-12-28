export const ACCOUNT_CHANGED = {
  code: 'ACCOUNT_CHANGED',
  error: '로그인한 계정이 바뀌었어요. 화면을 새로고침해 주세요.',
  errorEn: 'Your account changed. Please reload the page.',
};

// The displayed ID is a precondition only. The session still selects the account.
export function matchesMember(expectedMemberId, userId) {
  return Number.isSafeInteger(expectedMemberId) && expectedMemberId > 0 && expectedMemberId === Number(userId);
}
