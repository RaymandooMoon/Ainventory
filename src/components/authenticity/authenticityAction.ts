import { tx } from '../../utils/i18n.ts';

export function getAuthenticityAction(status: string, lang: string) {
  switch (status) {
    case 'authentic':
      return {
        description: tx(lang, '정품 인증 완료 · 디지털 인증서 발급됨', 'Authenticated · Certificate issued'),
        label: tx(lang, '정품 인증서', 'Certificate'),
      };
    case 'pending':
    case 'submitted':
    case 'in_review':
      return {
        description: tx(lang, '정가품 감정이 진행 중입니다', 'Authenticity check in progress'),
        label: tx(lang, '진행 상태', 'Check Status'),
      };
    case 'action_required':
    case 'additional_photos_needed':
      return {
        description: tx(lang, '감정에 추가 사진이 필요합니다', 'More photos are needed for the check'),
        label: tx(lang, '사진 추가', 'Add photos'),
      };
    case 'counterfeit':
    case 'inconclusive':
      return {
        description: status === 'counterfeit'
          ? tx(lang, '가품으로 판정되었습니다', 'Identified as counterfeit')
          : tx(lang, '정가품을 판별할 수 없습니다', 'Authenticity could not be determined'),
        label: tx(lang, '감정 결과', 'View result'),
      };
    default:
      return null;
  }
}
