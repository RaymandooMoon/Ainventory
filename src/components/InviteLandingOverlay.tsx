import { useEffect, useRef, useState } from 'react';
import { useModalA11y } from '../hooks/useModalA11y.ts';
import {
  AlertCircle,
  ExternalLink,
  GitMerge,
  Loader2,
  Users,
  X,
} from 'lucide-react';
import {
  type AcceptInvitationResponse,
  type InvitationPreview,
  INVITE_ACCEPT_OFFLINE_CODE,
  INVITE_ACCEPT_QUEUED_CODE,
  INVITE_PREVIEW_OFFLINE_CODE,
  InviteOfflineError,
  acceptClosetInvitationApi,
  clearPendingInviteToken,
  fetchFreshClosetsOverview,
  fetchFreshInvitationPreview,
  fetchInvitationPreviewApi,
  isUncertainClosetError,
  savePendingInviteToken,
} from '../services/closetService.ts';
import { ApiError, getConfiguredApiBaseUrl } from '../utils/api.ts';
import {
  buildExternalBrowserUrl,
  buildGoogleOAuthStartUrl,
  buildInviteRoutePath,
  detectAppBasePath,
  detectInAppBrowser,
} from '../utils/appRouter.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { closetAccessGeneration } from '../utils/offlineSync.ts';

interface InviteLandingOverlayProps {
  token: string;
  user: { id?: number; isSampleDemo?: boolean; isSiteDemo?: boolean } | null;
  lang?: string;
  onRequireAuth: (authMode: 'register' | 'login') => void;
  onAccepted: (res: AcceptInvitationResponse, expectedGeneration?: number) => void;
  onOpenCloset?: (closetKey: string) => void;
  onDismiss: () => void;
}

/**
 * One-Stop Shared Closet Invitation Route (`/app/invite/:token`)
 * - Unauthenticated visitor: previews inviter + mode, offers Google Sign-Up (preserving returnTo)
 *   or Email Sign-Up / Login, with in-app browser escape helper for messenger links.
 * - Authenticated user: shows merge item count confirmation when mode === 'merge' and accepts directly.
 */
export default function InviteLandingOverlay({
  token,
  user,
  lang = 'ko',
  onRequireAuth,
  onAccepted,
  onOpenCloset,
  onDismiss,
}: InviteLandingOverlayProps) {
  const [previewState, setPreviewState] = useState<{
    key: string;
    preview: InvitationPreview | null;
    errorMsg: string;
  }>({ key: '', preview: null, errorMsg: '' });
  const [acceptError, setAcceptError] = useState('');
  const [accepting, setAccepting] = useState(false);

  const requestKey = `${token}:${user?.id || 0}`;
  const loading = previewState.key !== requestKey;
  const preview = previewState.key === requestKey ? previewState.preview : null;
  const errorMsg = acceptError || (previewState.key === requestKey ? previewState.errorMsg : '');

  const isAuthenticatedMember = Boolean(user && user.id && user.id > 0 && !user.isSampleDemo && !user.isSiteDemo);
  const initialClosetKeysRef = useRef<Set<string> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    initialClosetKeysRef.current = null;
    if (!isAuthenticatedMember) return undefined;
    let active = true;
    fetchFreshClosetsOverview()
      .then((overview) => {
        if (!active) return;
        initialClosetKeysRef.current = new Set(overview.realClosets.map((c) => c.closetKey));
      })
      .catch(() => {
        // Non-fatal baseline snapshot
      });
    return () => {
      active = false;
    };
  }, [isAuthenticatedMember, user?.id]);
  const inAppInfo = typeof navigator !== 'undefined' ? detectInAppBrowser(navigator.userAgent) : { isInApp: false, appName: null };
  const externalBrowserUrl =
    typeof window !== 'undefined' && inAppInfo.isInApp
      ? buildExternalBrowserUrl(window.location.href)
      : null;

  useEffect(() => {
    let active = true;
    savePendingInviteToken(token);

    fetchInvitationPreviewApi(token)
      .then((res) => {
        if (!active) return;
        setPreviewState({ key: requestKey, preview: res.invitation, errorMsg: '' });
      })
      .catch((err) => {
        if (!active) return;
        const message =
          err instanceof InviteOfflineError && err.code === INVITE_PREVIEW_OFFLINE_CODE
            ? tx(
                lang,
                '연결을 확인한 뒤 초대 링크를 다시 열어 주세요.',
                'Check your connection and open the invitation link again.'
              )
            : localizeApiMessage((err as Error)?.message, lang) ||
              tx(lang, '초대 링크를 불러오지 못했어요.', 'Could not load this invitation.');
        setPreviewState({
          key: requestKey,
          preview: null,
          errorMsg: message,
        });
      });

    return () => {
      active = false;
    };
  }, [token, requestKey, lang]);

  const handleGoogleContinue = () => {
    triggerHaptic('selection');
    savePendingInviteToken(token);
    const appBase = detectAppBasePath();
    const returnTo = buildInviteRoutePath(token, appBase || '/app');
    const url = buildGoogleOAuthStartUrl({
      returnTo,
      mode: 'login',
      apiBaseUrl: getConfiguredApiBaseUrl() || '/api',
    });
    window.location.assign(url);
  };

  const emailMismatchMessage = tx(
    lang,
    '초대받은 이메일로 만든 계정으로 로그인하거나, 초대한 분께 새 링크를 요청해 주세요.',
    'Sign in with the account that uses the invited email, or ask the inviter for a new link.'
  );

  const handleAcceptNow = async () => {
    if (accepting) return;
    const expectedGeneration = closetAccessGeneration.get();
    const unconfirmedMsg = tx(
      lang,
      '처리됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.',
      "We couldn't confirm it. Please refresh to check."
    );
    setAccepting(true);
    setAcceptError('');
    try {
      const res = await acceptClosetInvitationApi(token);
      if (!mountedRef.current) return;
      let finalRes = res;
      if (!Array.isArray(res.realClosets)) {
        const refreshed = await fetchFreshClosetsOverview().catch(() => null);
        if (!mountedRef.current) return;
        if (refreshed) {
          finalRes = { ...res, ...refreshed };
        }
      }
      clearPendingInviteToken();
      triggerHaptic('light');
      onAccepted(finalRes, expectedGeneration);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.data?.code === 'INVITE_EMAIL_MISMATCH') {
        triggerHaptic('warning');
        setAcceptError(emailMismatchMessage);
        return;
      }
      if (err instanceof InviteOfflineError && err.code === INVITE_ACCEPT_OFFLINE_CODE) {
        triggerHaptic('warning');
        setAcceptError(
          tx(
            lang,
            '연결된 뒤에 초대를 수락할 수 있어요.',
            'You can accept once you are online.'
          )
        );
        return;
      }
      if (isUncertainClosetError(err, INVITE_ACCEPT_QUEUED_CODE)) {
        const [freshOverview, afterPreview] = await Promise.all([
          fetchFreshClosetsOverview().catch(() => null),
          fetchFreshInvitationPreview(token).catch(() => null),
        ]);
        if (!mountedRef.current) return;
        if (!freshOverview) {
          triggerHaptic('warning');
          setAcceptError(unconfirmedMsg);
          return;
        }
        let joinedCloset =
          afterPreview?.valid === true &&
          afterPreview.emailMismatch !== true &&
          afterPreview.alreadyMember &&
          afterPreview.closetKey
            ? freshOverview.realClosets.find((c) => c.closetKey === afterPreview.closetKey) || null
            : null;
        const previewClosetName =
          preview && preview.valid && preview.emailMismatch !== true ? preview.closetName : '';
        if (!joinedCloset && initialClosetKeysRef.current) {
          const addedShared = freshOverview.realClosets.filter(
            (c) => c.closetType === 'shared' && !initialClosetKeysRef.current?.has(c.closetKey)
          );
          if (afterPreview?.valid === false && afterPreview.status === 'accepted') {
            joinedCloset =
              (previewClosetName
                ? addedShared.find((c) => c.name === previewClosetName)
                : null) ||
              (addedShared.length === 1 ? addedShared[0] : null);
          } else if (!afterPreview && previewClosetName) {
            joinedCloset = addedShared.find((c) => c.name === previewClosetName) || null;
          }
        }
        if (joinedCloset) {
          clearPendingInviteToken();
          triggerHaptic('light');
          onAccepted(
            {
              ok: true,
              mode: isMerge ? 'merge' : 'invite',
              closet: {
                id: joinedCloset.id,
                closetKey: joinedCloset.closetKey,
                closetType: 'shared',
                name: joinedCloset.name,
              },
              mergedCount: 0,
              ...freshOverview,
            },
            expectedGeneration
          );
          return;
        }
        triggerHaptic('warning');
        if (
          afterPreview?.valid === true &&
          afterPreview.emailMismatch !== true &&
          afterPreview.alreadyMember === false
        ) {
          setAcceptError(
            localizeApiMessage((err as Error)?.message, lang) ||
              tx(lang, '초대를 수락하지 못했어요.', 'Could not accept invitation.')
          );
        } else {
          setAcceptError(unconfirmedMsg);
        }
        return;
      }
      triggerHaptic('warning');
      setAcceptError(
        localizeApiMessage((err as Error)?.message, lang) ||
          tx(lang, '초대를 수락하지 못했어요.', 'Could not accept invitation.')
      );
    } finally {
      if (mountedRef.current) {
        setAccepting(false);
      }
    }
  };

  const handleClose = () => {
    clearPendingInviteToken();
    onDismiss();
  };

  const cardRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open: true, containerRef: cardRef, onClose: handleClose, closeDisabled: accepting });

  const isMerge = Boolean(
    preview && preview.valid && preview.emailMismatch !== true && preview.mode === 'merge'
  );

  return (
    <div className="sc-invite-backdrop" role="dialog" aria-modal="true" aria-label={tx(lang, '공유 옷장 초대', 'Shared closet invitation')}>
      <div className="sc-invite-card" ref={cardRef}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold tracking-widest uppercase opacity-60">
            A inventory
          </span>
          <button
            type="button"
            className="hig-circle-icon-btn"
            style={{ width: 36, height: 36 }}
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={handleClose}
          >
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="py-10 flex flex-col items-center gap-3 text-sm opacity-70">
            <Loader2 size={24} className="animate-spin" />
            <span>{tx(lang, '초대 정보를 확인하고 있어요...', 'Loading invitation...')}</span>
          </div>
        ) : !preview || !preview.valid ? (
          <div className="flex flex-col items-center text-center gap-4 py-4">
            <AlertCircle size={28} />
            <div className="space-y-1">
              <h2 className="text-base font-semibold">
                {preview?.status === 'expired'
                  ? tx(lang, '만료된 초대 링크예요', 'This invitation has expired')
                  : preview?.status === 'accepted'
                    ? tx(lang, '이미 사용된 초대 링크예요', 'This invitation was already used')
                    : preview?.status === 'revoked'
                      ? tx(lang, '취소된 초대 링크예요', 'This invitation was cancelled')
                      : tx(lang, '유효하지 않은 초대 링크예요', 'Invalid invitation link')}
              </h2>
              <p className="text-xs opacity-70 leading-relaxed">
                {errorMsg ||
                  tx(
                    lang,
                    '초대해 준 분께 새 링크를 요청해 주세요.',
                    'Please ask the inviter for a fresh invitation link.'
                  )}
              </p>
            </div>
            <button type="button" className="sc-primary-pill" onClick={handleClose}>
              {tx(lang, '홈으로 돌아가기', 'Back to app')}
            </button>
          </div>
        ) : preview.emailMismatch === true ? (
          <div className="flex flex-col items-center text-center gap-4 py-4">
            <AlertCircle size={28} />
            <div className="space-y-1">
              <h2 className="text-base font-semibold">
                {tx(lang, '다른 이메일로 보낸 초대예요', 'This invitation was sent to another email')}
              </h2>
              <p className="text-xs opacity-70 leading-relaxed">
                {emailMismatchMessage}
              </p>
            </div>
            <button type="button" className="sc-primary-pill" onClick={handleClose}>
              {tx(lang, '홈으로 돌아가기', 'Back to app')}
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 rounded-2xl flex items-center justify-center bg-black/5 dark:bg-white/10">
                {isMerge ? <GitMerge size={22} /> : <Users size={22} />}
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-semibold leading-snug">
                  {tx(
                    lang,
                    `${preview.inviterName}님이 옷장을 함께 쓰자고 초대했어요`,
                    `${preview.inviterName} invited you to share a closet`
                  )}
                </h1>
                <p className="text-xs opacity-70 leading-relaxed">
                  {isAuthenticatedMember
                    ? tx(
                        lang,
                        '수락하면 바로 공유 옷장을 함께 보고 정리할 수 있어요.',
                        'Accept to open and manage the shared closet right away.'
                      )
                    : tx(
                        lang,
                        '가입하거나 로그인하면 바로 공유 옷장을 열 수 있어요.',
                        'Sign up or sign in to open the shared closet right away.'
                      )}
                </p>
              </div>
            </div>

            <div className="sc-card-box text-xs">
              <div className="flex items-center justify-between">
                <span className="opacity-65">{tx(lang, '옷장 이름', 'Closet')}</span>
                <span className="font-semibold">{preview.closetName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="opacity-65">{tx(lang, '연결 방식', 'Mode')}</span>
                <span className="font-semibold">
                  {isMerge
                    ? tx(lang, '서로의 옷장 합치기', 'Merge two closets')
                    : tx(lang, '내 옷장에 초대', 'Join shared closet')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="opacity-65">{tx(lang, '등록된 옷', 'Current items')}</span>
                <span className="font-semibold tabular-nums">
                  {tx(lang, `${preview.inviterItemCount}벌`, `${preview.inviterItemCount} items`)}
                </span>
              </div>
            </div>

            {isMerge && (
              <div className="sc-inline-link-box leading-relaxed">
                {isAuthenticatedMember && preview.myPersonalItemCount > 0
                  ? tx(
                      lang,
                      `수락하면 내 옷장의 옷 ${preview.myPersonalItemCount}벌이 내 소유 표시와 함께 "${preview.closetName}"으로 모여요. 사고 싶은 옷과 착용 캘린더는 나만 볼 수 있게 유지돼요.`,
                      `Accepting moves your ${preview.myPersonalItemCount} items into "${preview.closetName}" with your owner tag. Your private wishlist and wear calendar stay personal.`
                    )
                  : tx(
                      lang,
                      '합친 뒤에도 옷마다 원래 주인이 표시돼요. 사고 싶은 옷과 착용 캘린더는 각자 따로 유지돼요.',
                      'Each item keeps its owner tag after merging. Your wishlist and wear calendar stay private.'
                    )}
              </div>
            )}

            {inAppInfo.isInApp && !isAuthenticatedMember && externalBrowserUrl && (
              <div className="sc-inline-link-box flex flex-col gap-2">
                <span>
                  {tx(
                    lang,
                    `${inAppInfo.appName} 안에서 열려 Google 로그인이 제한될 수 있어요. 기본 브라우저로 열면 더 편해요.`,
                    `Opened inside ${inAppInfo.appName}. Open in your default browser for Google sign-in.`
                  )}
                </span>
                <a
                  href={externalBrowserUrl}
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  <ExternalLink size={13} />
                  <span>{tx(lang, '기본 브라우저로 열기', 'Open in browser')}</span>
                </a>
              </div>
            )}

            {errorMsg && (
              <p className="text-xs text-red-500 font-medium text-center" role="alert">
                {errorMsg}
              </p>
            )}

            {isAuthenticatedMember ? (
              preview.isInviterSelf ? (
                <div className="flex flex-col gap-2">
                  <p className="text-xs text-center opacity-70">
                    {tx(
                      lang,
                      '본인이 만든 초대 링크예요. 함께 쓸 상대방에게 보내 주세요.',
                      'You created this invitation. Share the link with your partner.'
                    )}
                  </p>
                  <button type="button" className="sc-primary-pill" onClick={handleClose}>
                    {tx(lang, '옷장으로 돌아가기', 'Back to closet')}
                  </button>
                </div>
              ) : preview.alreadyMember ? (
                <button
                  type="button"
                  className="sc-primary-pill"
                  data-invite-open-closet-btn="true"
                  onClick={() => {
                    const targetKey =
                      typeof preview.closetKey === 'string' ? preview.closetKey.trim() : '';
                    if (targetKey && onOpenCloset) {
                      clearPendingInviteToken();
                      onOpenCloset(targetKey);
                      return;
                    }
                    handleClose();
                  }}
                >
                  {tx(lang, '이미 참여 중인 옷장이에요 · 열기', 'Already a member · Open closet')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={accepting}
                  className="sc-primary-pill"
                  data-invite-accept-btn="true"
                  onClick={() => void handleAcceptNow()}
                >
                  {accepting && <Loader2 size={15} className="animate-spin" />}
                  <span>
                    {isMerge
                      ? tx(lang, '옷장 합치고 시작하기', 'Merge closets and continue')
                      : tx(lang, '초대 수락하고 시작하기', 'Accept and continue')}
                  </span>
                </button>
              )
            ) : (
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  className="sc-primary-pill"
                  onClick={handleGoogleContinue}
                >
                  <span>{tx(lang, 'Google로 가입하고 시작하기', 'Continue with Google')}</span>
                </button>
                <button
                  type="button"
                  className="sc-secondary-pill"
                  data-invite-email-signup-btn="true"
                  onClick={() => {
                    triggerHaptic('selection');
                    savePendingInviteToken(token);
                    onRequireAuth('register');
                  }}
                >
                  <span>{tx(lang, '이메일로 가입하기', 'Sign up with email')}</span>
                </button>
                <button
                  type="button"
                  className="text-xs opacity-70 underline pt-1 cursor-pointer bg-transparent border-0 text-inherit"
                  onClick={() => {
                    triggerHaptic('selection');
                    savePendingInviteToken(token);
                    onRequireAuth('login');
                  }}
                >
                  {tx(lang, '이미 계정이 있어요 · 로그인', 'Already have an account? Sign in')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
