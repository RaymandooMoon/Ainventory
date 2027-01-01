import type { MemberCheckOrder, AuthenticitySubmissionRecord } from '../../services/authenticityGuardService.ts';
import { formatAuthenticityEditedLabel } from '../../shared/authenticityEditStatus.js';
import { ADMIN_CONTACT_EMAIL_FALLBACK } from '../../utils/accessControl.ts';
import { tx } from '../../utils/i18n.ts';

export interface AuthenticityEditDisclosure {
  authenticity_edited?: boolean | null;
  authenticity_edited_at?: string | null;
  authenticity_recheck_status?: string | null;
  authenticity_recheck_notes?: string | null;
}

export interface AuthenticityActionState {
  description: string;
  label: string;
  canReapply?: boolean;
  recheckNotes?: string | null;
}

export function getRecheckFallbackNote(status: string, lang: string): string {
  return status === 'cancelled'
    ? tx(lang, '접수가 취소됐어요', 'Request cancelled')
    : tx(lang, '판정을 확정하지 못했어요', 'Could not reach a verdict');
}

export function getAuthenticityAction(
  status: string,
  lang: string,
  editInfo?: AuthenticityEditDisclosure | null
): AuthenticityActionState | null {
  switch (status) {
    case 'authentic': {
      const baseDescription = tx(
        lang,
        '정품 인증 완료 · 디지털 인증서 발급됨',
        'Authenticated · Certificate issued'
      );
      const editedLabel = editInfo?.authenticity_edited
        ? formatAuthenticityEditedLabel(true, editInfo.authenticity_edited_at ?? null, lang)
        : '';
      const baseWithEdited = editedLabel ? `${baseDescription} · ${editedLabel}` : baseDescription;
      const recheckStatus = String(editInfo?.authenticity_recheck_status || '').trim().toLowerCase();
      if (recheckStatus === 'submitted' || recheckStatus === 'in_review') {
        return {
          description: `${baseWithEdited} · ${tx(lang, '다시 확인 중', 'Being rechecked')}`,
          label: tx(lang, '정품 인증서', 'Certificate'),
          canReapply: false,
          recheckNotes: null,
        };
      }
      if (recheckStatus === 'additional_photos_needed') {
        return {
          description: `${baseWithEdited} · ${tx(lang, '다시 확인 중', 'Being rechecked')}`,
          label: tx(lang, '사진 추가', 'Add photos'),
          canReapply: false,
          recheckNotes: null,
        };
      }
      if (recheckStatus === 'inconclusive' || recheckStatus === 'cancelled') {
        if (!editInfo?.authenticity_edited) {
          return {
            description: baseWithEdited,
            label: tx(lang, '정품 인증서', 'Certificate'),
            canReapply: false,
            recheckNotes: null,
          };
        }
        const rawNotes =
          typeof editInfo?.authenticity_recheck_notes === 'string'
            ? editInfo.authenticity_recheck_notes.trim()
            : '';
        return {
          description: baseWithEdited,
          label: tx(lang, '정품 인증서', 'Certificate'),
          canReapply: true,
          recheckNotes: rawNotes || getRecheckFallbackNote(recheckStatus, lang),
        };
      }
      return {
        description: baseWithEdited,
        label: tx(lang, '정품 인증서', 'Certificate'),
        canReapply: Boolean(editInfo?.authenticity_edited),
        recheckNotes: null,
      };
    }
    case 'pending':
    case 'in_review':
      return {
        description: tx(lang, '정가품 감정이 진행 중입니다', 'Authenticity check in progress'),
        label: tx(lang, '진행 상태', 'Check Status'),
      };
    case 'submitted':
      return { description: checkWaitMessage(status, false, lang), label: tx(lang, '진행 상태', 'Check Status') };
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

export function formatCheckPrice(amount?: number | null) {
  return amount != null && Number.isFinite(amount) ? `₩${amount.toLocaleString()}` : '–';
}

export function paymentMessage(
  status: string | null | undefined,
  lang: string,
  attached = false,
  unusable = false
) {
  switch (status) {
    case 'pending':
    case 'confirming':
      return tx(lang, '결제 확인 중입니다. 다시 결제하지 마세요.', 'Checking payment. Do not pay again.');
    case 'paid':
      if (unusable) {
        return tx(
          lang,
          '이 결제는 지금 설정과 달라 감정에 사용할 수 없어요. 환불을 요청해 주세요.',
          'This payment can no longer be used for a check. Please request a refund.'
        );
      }
      return attached ? tx(lang, '결제 완료', 'Paid') :
        tx(lang, '결제 완료. 다시 결제할 필요가 없습니다.', 'Paid. No further payment needed.');
    case 'refund_pending':
      return tx(lang, '환불 요청을 접수했어요. 담당자가 처리해요.',
        "We've recorded your refund request. A person will handle it.") + ' ' + ADMIN_CONTACT_EMAIL_FALLBACK;
    case 'refunded':
      return tx(lang, '결제 취소가 확인됐어요', 'Payment cancellation confirmed');
    default:
      return '';
  }
}

export function checkWaitMessage(status: string, needsPerson: boolean, lang: string) {
  if (needsPerson) return tx(lang, '담당자 확인이 필요해요. 계속 기다리거나 감정을 취소할 수 있어요.',
    'A person needs to check this request. You can keep waiting or cancel the check.');
  return status === 'submitted'
    ? tx(lang, '감정기관에서 접수했는지 확인 중이에요.', 'Checking whether the partner received your request.')
    : tx(lang, '감정 중입니다.', 'Under review.');
}

interface PaymentChoice {
  blocked?: boolean;
  orderId?: string;
  partnerId?: string;
  turnaroundTier?: 'standard' | 'express';
  paymentKey?: string;
}

export async function resolveCheckPayment(
  read: () => Promise<{ order: MemberCheckOrder | null; submissions: AuthenticitySubmissionRecord[] }>,
  open: () => Promise<PaymentChoice>
): Promise<PaymentChoice> {
  const { order, submissions } = await read();
  if (submissions.some(s => ['submitted', 'in_review', 'additional_photos_needed'].includes(s.status)) ||
      order?.status === 'confirming' || order?.status === 'pending') return { blocked: true };
  if (order?.status === 'paid') {
    if (order.unusable) return { blocked: true };
    return { orderId: order.orderId, partnerId: order.partnerId, turnaroundTier: order.turnaroundTier };
  }
  return open();
}
