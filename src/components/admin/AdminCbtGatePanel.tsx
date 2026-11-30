import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Unlock,
} from 'lucide-react';
import { apiFetch } from '../../utils/api.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';

export interface CbtInviteCodeRow {
  readonly code: string;
  readonly label: string;
  readonly maxUses: number;
  readonly usedCount: number;
  readonly active: boolean;
  readonly expiresAt: string | null;
  readonly createdBy?: string | null;
  readonly createdAt: string;
}

export interface CbtAllowlistRow {
  readonly email: string;
  readonly note: string;
  readonly active: boolean;
  readonly createdBy?: string | null;
  readonly createdAt: string;
}

interface GateStatusResponse {
  readonly ok?: boolean;
  readonly gateEnabled?: boolean;
}

interface InvitesListResponse {
  readonly ok?: boolean;
  readonly gateEnabled?: boolean;
  readonly invites?: readonly CbtInviteCodeRow[];
}

interface CreateInviteResponse {
  readonly ok?: boolean;
  readonly invite?: CbtInviteCodeRow;
}

interface AllowlistResponse {
  readonly ok?: boolean;
  readonly gateEnabled?: boolean;
  readonly allowlist?: readonly CbtAllowlistRow[];
}

interface AddAllowlistResponse {
  readonly ok?: boolean;
  readonly entry?: CbtAllowlistRow;
}

export interface AdminCbtGatePanelProps {
  readonly lang?: string;
  readonly refreshKey?: number;
  readonly showToast?: (msg: string) => void;
  readonly onCountChange?: (total: number) => void;
}

const STYLES: Record<string, CSSProperties> = {
  sectionBox: {
    display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px',
    borderRadius: '16px', border: '1px solid var(--card-border)', background: 'var(--bg-surface)',
  },
  sectionHeading: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  inviteForm: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px', alignItems: 'center' },
  allowlistForm: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px', alignItems: 'center' },
  submitBtn: { minHeight: '42px' },
  tabular: { fontVariantNumeric: 'tabular-nums' },
  codeText: { fontVariantNumeric: 'tabular-nums', letterSpacing: '0.03em' },
  compactEmpty: { padding: '24px 16px' },
  compactLoading: { padding: '24px 12px' },
};

function formatDateCompact(raw: string | null | undefined): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return String(raw).slice(0, 16);
  const yyyy = parsed.getFullYear();
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const dd = String(parsed.getDate()).padStart(2, '0');
  const hh = String(parsed.getHours()).padStart(2, '0');
  const min = String(parsed.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function isInviteExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  return Number.isFinite(parsed) && Date.now() > parsed;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

type ConfirmRemoveProps = Readonly<{
  confirming: boolean; disabled: boolean; label: string; confirmLabel: string;
  ariaLabel: string; cancelAriaLabel: string;
  onRequest: () => void; onConfirm: () => void; onCancel: () => void;
}>;

function ConfirmRemoveControl(p: ConfirmRemoveProps) {
  if (!p.confirming) {
    return (
      <button type="button" disabled={p.disabled} onClick={p.onRequest} className="admin-console-outline-btn admin-console-nl-action-btn" aria-label={p.ariaLabel}>
        <Trash2 size={13} aria-hidden="true" />
        <span>{p.label}</span>
      </button>
    );
  }
  return (
    <div className="admin-console-nl-confirm-group">
      <button type="button" disabled={p.disabled} onClick={p.onConfirm} className="admin-console-nl-danger-btn">
        <Trash2 size={12} aria-hidden="true" />
        <span>{p.confirmLabel}</span>
      </button>
      <button type="button" disabled={p.disabled} onClick={p.onCancel} className="admin-console-outline-btn admin-console-nl-action-btn" aria-label={p.cancelAriaLabel}>
        <RotateCcw size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function AdminCbtGatePanel({
  lang = 'ko',
  refreshKey = 0,
  showToast,
  onCountChange,
}: AdminCbtGatePanelProps) {
  const [gateEnabled, setGateEnabled] = useState(false);
  const [invites, setInvites] = useState<readonly CbtInviteCodeRow[]>([]);
  const [allowlist, setAllowlist] = useState<readonly CbtAllowlistRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [busyKey, setBusyKey] = useState('');

  const [customCode, setCustomCode] = useState('');
  const [inviteLabel, setInviteLabel] = useState('');
  const [maxUsesInput, setMaxUsesInput] = useState('1');
  const [creatingInvite, setCreatingInvite] = useState(false);

  const [allowEmail, setAllowEmail] = useState('');
  const [allowNote, setAllowNote] = useState('');
  const [addingAllowlist, setAddingAllowlist] = useState(false);

  const [copiedCode, setCopiedCode] = useState('');
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
  const [confirmRemoveEmail, setConfirmRemoveEmail] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCountChangeRef = useRef(onCountChange);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchGatePayload = useCallback(async () => {
    const [statusRes, invitesRes, allowlistRes] = await Promise.allSettled([
      apiFetch<GateStatusResponse>('/cbt/gate-status'),
      apiFetch<InvitesListResponse>('/admin/cbt/invites'),
      apiFetch<AllowlistResponse>('/admin/cbt/allowlist'),
    ]);

    let resolvedGate = false;
    let nextInvites: readonly CbtInviteCodeRow[] = [];
    let nextAllowlist: readonly CbtAllowlistRow[] = [];
    const errors: string[] = [];

    if (statusRes.status === 'fulfilled' && statusRes.value) {
      resolvedGate = Boolean(statusRes.value.gateEnabled);
    }

    if (invitesRes.status === 'fulfilled' && invitesRes.value) {
      nextInvites = Array.isArray(invitesRes.value.invites) ? invitesRes.value.invites : [];
      if (statusRes.status !== 'fulfilled' && typeof invitesRes.value.gateEnabled === 'boolean') {
        resolvedGate = invitesRes.value.gateEnabled;
      }
    } else if (invitesRes.status === 'rejected') {
      errors.push(
        invitesRes.reason?.message ||
          tx(lang, '초대 코드 목록을 불러오지 못했습니다.', 'Could not load invite codes.')
      );
    }

    if (allowlistRes.status === 'fulfilled' && allowlistRes.value) {
      nextAllowlist = Array.isArray(allowlistRes.value.allowlist)
        ? allowlistRes.value.allowlist
        : [];
      if (
        statusRes.status !== 'fulfilled' &&
        invitesRes.status !== 'fulfilled' &&
        typeof allowlistRes.value.gateEnabled === 'boolean'
      ) {
        resolvedGate = allowlistRes.value.gateEnabled;
      }
    } else if (allowlistRes.status === 'rejected') {
      errors.push(
        allowlistRes.reason?.message ||
          tx(lang, '사전 승인 이메일 목록을 불러오지 못했습니다.', 'Could not load allowlist.')
      );
    }

    return { resolvedGate, nextInvites, nextAllowlist, firstError: errors[0] || '' };
  }, [lang]);

  const loadGateData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await fetchGatePayload();
      setGateEnabled(data.resolvedGate);
      setInvites(data.nextInvites);
      setAllowlist(data.nextAllowlist);
      if (data.firstError) setErrorMsg(data.firstError);
    } finally {
      setLoading(false);
    }
  }, [fetchGatePayload]);

  useEffect(() => {
    let cancelled = false;
    fetchGatePayload()
      .then((data) => {
        if (cancelled) return;
        setGateEnabled(data.resolvedGate);
        setInvites(data.nextInvites);
        setAllowlist(data.nextAllowlist);
        setErrorMsg(data.firstError);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchGatePayload, refreshKey]);

  useEffect(() => {
    if (!loading) {
      onCountChangeRef.current?.(invites.length + allowlist.length);
    }
  }, [invites.length, allowlist.length, loading]);

  const metrics = useMemo(() => {
    let availableCodes = 0;
    let totalRedeemed = 0;
    for (const inv of invites) {
      totalRedeemed += Number(inv.usedCount || 0);
      if (inv.active && !isInviteExpired(inv.expiresAt) && inv.usedCount < inv.maxUses) {
        availableCodes += 1;
      }
    }
    return {
      totalCodes: invites.length,
      availableCodes,
      totalRedeemed,
      totalAllowlisted: allowlist.length,
    };
  }, [invites, allowlist]);

  const handleCopyInviteCode = async (code: string) => {
    triggerHaptic('selection');
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopiedCode(code);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedCode(''), 1800);
      showToast?.(tx(lang, `초대 코드 ${code}를 복사했습니다.`, `Copied invite code ${code}.`));
    } else {
      showToast?.(tx(lang, '클립보드에 복사하지 못했습니다.', 'Could not copy invite code.'));
    }
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingInvite) return;
    const parsedMaxUses = Math.max(1, Math.min(10000, Math.floor(Number(maxUsesInput) || 1)));
    setCreatingInvite(true);
    setErrorMsg('');
    triggerHaptic('selection');
    try {
      const res = await apiFetch<CreateInviteResponse>('/admin/cbt/invites', {
        method: 'POST',
        body: JSON.stringify({
          code: customCode.trim(),
          label: inviteLabel.trim(),
          maxUses: parsedMaxUses,
        }),
      });
      if (res?.invite) {
        const createdInvite = res.invite;
        setInvites((prev) => [
          createdInvite,
          ...prev.filter((item) => item.code !== createdInvite.code),
        ]);
        showToast?.(
          tx(
            lang,
            `초대 코드 ${createdInvite.code}를 발급했습니다.`,
            `Created invite code ${createdInvite.code}.`
          )
        );
      } else {
        await loadGateData();
      }
      setCustomCode('');
      setInviteLabel('');
      setMaxUsesInput('1');
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, '초대 코드를 발급하지 못했습니다.', 'Could not create invite code.');
      setErrorMsg(msg);
      showToast?.(msg);
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleDeleteInvite = async (code: string) => {
    if (!code || busyKey) return;
    setBusyKey(`inv:${code}`);
    setConfirmDeleteCode(null);
    triggerHaptic('selection');
    try {
      await apiFetch(`/admin/cbt/invites/${encodeURIComponent(code)}`, { method: 'DELETE' });
      setInvites((prev) => prev.filter((item) => item.code !== code));
      showToast?.(tx(lang, `초대 코드 ${code}를 삭제했습니다.`, `Deleted invite code ${code}.`));
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, '초대 코드를 삭제하지 못했습니다.', 'Could not delete invite code.');
      showToast?.(msg);
    } finally {
      setBusyKey('');
    }
  };

  const handleAddAllowlist = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = allowEmail.trim().toLowerCase();
    if (!cleanEmail || addingAllowlist) return;
    setAddingAllowlist(true);
    setErrorMsg('');
    triggerHaptic('selection');
    try {
      const res = await apiFetch<AddAllowlistResponse>('/admin/cbt/allowlist', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, note: allowNote.trim() }),
      });
      if (res?.entry) {
        const savedEntry = res.entry;
        setAllowlist((prev) => [
          savedEntry,
          ...prev.filter((item) => item.email !== savedEntry.email),
        ]);
        showToast?.(
          tx(
            lang,
            `${savedEntry.email} 주소를 사전 승인 목록에 추가했습니다.`,
            `Added ${savedEntry.email} to the CBT allowlist.`
          )
        );
      } else {
        await loadGateData();
      }
      setAllowEmail('');
      setAllowNote('');
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, '이메일을 추가하지 못했습니다.', 'Could not add email to allowlist.');
      setErrorMsg(msg);
      showToast?.(msg);
    } finally {
      setAddingAllowlist(false);
    }
  };

  const handleRemoveAllowlist = async (email: string) => {
    if (!email || busyKey) return;
    setBusyKey(`allow:${email}`);
    setConfirmRemoveEmail(null);
    triggerHaptic('selection');
    try {
      await apiFetch(`/admin/cbt/allowlist/${encodeURIComponent(email)}`, { method: 'DELETE' });
      setAllowlist((prev) => prev.filter((item) => item.email !== email));
      showToast?.(
        tx(
          lang,
          `${email} 주소를 사전 승인 목록에서 제거했습니다.`,
          `Removed ${email} from the CBT allowlist.`
        )
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, '이메일을 제거하지 못했습니다.', 'Could not remove allowlist email.');
      showToast?.(msg);
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="admin-console-panel admin-console-nl-panel" data-admin-cbt-gate-panel="true">
      <div className="admin-console-nl-head">
        <div>
          <h2 className="admin-console-panel-title">
            {tx(lang, 'CBT 초대 관리', 'CBT Invite Gate')}
          </h2>
          <p className="admin-console-subtitle">
            {tx(
              lang,
              '비공개 베타 테스터용 초대 코드를 발급하고 사전 승인 이메일 목록을 관리합니다.',
              'Issue beta invite codes and manage pre-approved tester emails.'
            )}
          </p>
        </div>

        <button
          type="button"
          className="admin-console-outline-btn admin-console-nl-export-btn"
          disabled={loading}
          onClick={() => {
            triggerHaptic('selection');
            void loadGateData();
          }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{tx(lang, '새로고침', 'Refresh')}</span>
        </button>
      </div>

      <div className="admin-console-nl-meta-strip">
        {(
          [
            [tx(lang, '발급 코드', 'Invite Codes'), metrics.totalCodes],
            [tx(lang, '사용 가능', 'Available'), metrics.availableCodes],
            [tx(lang, '누적 사용', 'Redeemed'), metrics.totalRedeemed],
            [tx(lang, '승인 이메일', 'Allowlist'), metrics.totalAllowlisted],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="admin-console-nl-stat">
            <span className="admin-console-kpi-label">{label}</span>
            <span className="admin-console-nl-stat-value">{value}</span>
          </div>
        ))}

        <div className="admin-console-nl-channels">
          <span
            data-cbt-gate-status={gateEnabled ? 'active' : 'open'}
            className={`admin-console-status-chip ${gateEnabled ? 'is-allowed' : 'is-neutral'}`}
          >
            {gateEnabled ? <Lock size={11} aria-hidden="true" /> : <Unlock size={11} aria-hidden="true" />}
            <span>
              {gateEnabled
                ? tx(lang, '초대 게이트 활성화', 'Invite Gate Active')
                : tx(lang, '공개 가입 열림 (게이트 꺼짐)', 'Open Sign-Up (Gate Off)')}
            </span>
          </span>
        </div>
      </div>

      <p className="admin-console-selected-hint" style={{ marginTop: '-4px' }}>
        {gateEnabled
          ? tx(
              lang,
              '사전 승인된 이메일이나 유효한 초대 코드가 있어야 새 계정을 만들 수 있습니다.',
              'New sign-ups require either an allowlisted email or a valid invite code.'
            )
          : tx(
              lang,
              '현재 초대 게이트가 꺼져 있어 누구나 가입할 수 있습니다. 서버에서 CBT_INVITE_GATE_ENABLED=true로 켜면 아래 목록이 적용됩니다.',
              'The invite gate is currently off so anyone can sign up. Set CBT_INVITE_GATE_ENABLED=true on the server to enforce these lists.'
            )}
      </p>

      {errorMsg && <div className="admin-console-error">{errorMsg}</div>}

      {/* Section 1: Invite Codes */}
      <section aria-label={tx(lang, 'CBT 초대 코드', 'CBT Invite Codes')} style={STYLES.sectionBox}>
        <div className="admin-console-panel-head">
          <h3 className="admin-console-panel-title" style={STYLES.sectionHeading}>
            <KeyRound size={14} aria-hidden="true" />
            <span>{tx(lang, '초대 코드 관리', 'Invite Codes')}</span>
          </h3>
        </div>

        <form onSubmit={(e) => void handleCreateInvite(e)} style={STYLES.inviteForm}>
          <input
            type="text"
            value={customCode}
            onChange={(e) => setCustomCode(e.target.value)}
            placeholder={tx(lang, '코드 직접 입력 (비워두면 자동 생성)', 'Custom code (blank = auto)')}
            aria-label={tx(lang, '사용자 지정 초대 코드', 'Custom invite code')}
            className="hig-native-input"
          />
          <input
            type="text"
            value={inviteLabel}
            onChange={(e) => setInviteLabel(e.target.value)}
            placeholder={tx(lang, '메모 (예: 1차 테스터)', 'Label (e.g., Wave 1)')}
            aria-label={tx(lang, '초대 코드 메모', 'Invite code label')}
            className="hig-native-input"
          />
          <input
            type="number"
            min={1}
            max={10000}
            value={maxUsesInput}
            onChange={(e) => setMaxUsesInput(e.target.value)}
            placeholder={tx(lang, '최대 사용 횟수', 'Max uses')}
            aria-label={tx(lang, '최대 사용 횟수', 'Maximum uses')}
            className="hig-native-input"
            style={STYLES.tabular}
          />
          <button
            type="submit"
            disabled={creatingInvite}
            className="admin-console-primary-btn"
            data-cbt-create-invite-btn="true"
            style={STYLES.submitBtn}
          >
            <Plus size={14} aria-hidden="true" />
            <span>
              {creatingInvite
                ? tx(lang, '발급 중...', 'Creating...')
                : tx(lang, '코드 발급', 'Create Code')}
            </span>
          </button>
        </form>

        {loading && invites.length === 0 ? (
          <div className="admin-console-loading" style={STYLES.compactLoading}>
            <div className="hig-spinner" />
            <span>{tx(lang, '초대 코드를 불러오는 중입니다...', 'Loading invite codes...')}</span>
          </div>
        ) : invites.length === 0 ? (
          <div className="admin-console-empty" style={STYLES.compactEmpty}>
            {tx(
              lang,
              '발급된 초대 코드가 없습니다. 위 입력란에서 새 코드를 만들어 보세요.',
              'No invite codes yet. Create one above to invite testers.'
            )}
          </div>
        ) : (
          <div className="admin-console-nl-list" role="list">
            {invites.map((invite) => {
              const expired = isInviteExpired(invite.expiresAt);
              const exhausted = invite.usedCount >= invite.maxUses;
              const usable = invite.active && !expired && !exhausted;
              const rowBusy = busyKey === `inv:${invite.code}`;
              const confirming = confirmDeleteCode === invite.code;
              const isCopied = copiedCode === invite.code;

              return (
                <div
                  key={invite.code}
                  role="listitem"
                  data-cbt-invite-code={invite.code}
                  className={`admin-console-nl-row ${usable ? '' : 'is-unsubscribed'}`}
                >
                  <div className="admin-console-nl-identity">
                    <div className="admin-console-nl-email-line">
                      <span className="admin-console-nl-email" style={STYLES.codeText}>
                        {invite.code}
                      </span>
                      <span
                        className={`admin-console-status-chip ${
                          usable ? 'is-allowed' : expired || !invite.active ? 'is-blocked' : 'is-neutral'
                        }`}
                      >
                        {usable
                          ? tx(lang, '사용 가능', 'Active')
                          : !invite.active
                            ? tx(lang, '비활성', 'Inactive')
                            : expired
                              ? tx(lang, '만료됨', 'Expired')
                              : tx(lang, '소진됨', 'Exhausted')}
                      </span>
                      <span className="admin-console-custom-chip" style={STYLES.tabular}>
                        {invite.usedCount} / {invite.maxUses}
                      </span>
                    </div>

                    <div className="admin-console-nl-meta">
                      {invite.label && <span>{invite.label}</span>}
                      {invite.label && <span aria-hidden="true">·</span>}
                      <span className="admin-console-nl-date">
                        {tx(lang, '발급', 'Created')} {formatDateCompact(invite.createdAt)}
                      </span>
                      {invite.expiresAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="admin-console-nl-date">
                            {tx(lang, '만료', 'Expires')} {formatDateCompact(invite.expiresAt)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="admin-console-nl-actions">
                    <button
                      type="button"
                      data-cbt-copy-code={invite.code}
                      onClick={() => void handleCopyInviteCode(invite.code)}
                      className="admin-console-outline-btn admin-console-nl-action-btn"
                    >
                      {isCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                      <span>{isCopied ? tx(lang, '복사됨', 'Copied') : tx(lang, '복사', 'Copy')}</span>
                    </button>

                    <ConfirmRemoveControl
                      confirming={confirming}
                      disabled={rowBusy}
                      label={tx(lang, '삭제', 'Delete')}
                      confirmLabel={tx(lang, '삭제 확인', 'Confirm')}
                      ariaLabel={tx(lang, `${invite.code} 삭제`, `Delete ${invite.code}`)}
                      cancelAriaLabel={tx(lang, '삭제 취소', 'Cancel delete')}
                      onRequest={() => setConfirmDeleteCode(invite.code)}
                      onConfirm={() => void handleDeleteInvite(invite.code)}
                      onCancel={() => setConfirmDeleteCode(null)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Email Allowlist */}
      <section aria-label={tx(lang, '사전 승인 이메일 목록', 'CBT Email Allowlist')} style={STYLES.sectionBox}>
        <div className="admin-console-panel-head">
          <h3 className="admin-console-panel-title" style={STYLES.sectionHeading}>
            <Mail size={14} aria-hidden="true" />
            <span>{tx(lang, '사전 승인 이메일', 'Allowlisted Emails')}</span>
          </h3>
        </div>

        <form onSubmit={(e) => void handleAddAllowlist(e)} style={STYLES.allowlistForm}>
          <input
            type="email"
            required
            value={allowEmail}
            onChange={(e) => setAllowEmail(e.target.value)}
            placeholder={tx(lang, '테스터 이메일 주소', 'Tester email address')}
            aria-label={tx(lang, '사전 승인 이메일 주소', 'Allowlist email address')}
            className="hig-native-input"
          />
          <input
            type="text"
            value={allowNote}
            onChange={(e) => setAllowNote(e.target.value)}
            placeholder={tx(lang, '메모 (선택)', 'Note (optional)')}
            aria-label={tx(lang, '사전 승인 이메일 메모', 'Allowlist email note')}
            className="hig-native-input"
          />
          <button
            type="submit"
            disabled={addingAllowlist}
            className="admin-console-primary-btn"
            data-cbt-add-allowlist-btn="true"
            style={STYLES.submitBtn}
          >
            <Plus size={14} aria-hidden="true" />
            <span>
              {addingAllowlist
                ? tx(lang, '추가 중...', 'Adding...')
                : tx(lang, '이메일 추가', 'Add Email')}
            </span>
          </button>
        </form>

        {loading && allowlist.length === 0 ? (
          <div className="admin-console-loading" style={STYLES.compactLoading}>
            <div className="hig-spinner" />
            <span>{tx(lang, '승인 이메일 목록을 불러오는 중입니다...', 'Loading allowlist...')}</span>
          </div>
        ) : allowlist.length === 0 ? (
          <div className="admin-console-empty" style={STYLES.compactEmpty}>
            {tx(
              lang,
              '등록된 사전 승인 이메일이 없습니다. 초대 코드 없이 바로 가입할 테스터 이메일을 추가해 보세요.',
              'No allowlisted emails yet. Add tester emails that can sign up without an invite code.'
            )}
          </div>
        ) : (
          <div className="admin-console-nl-list" role="list">
            {allowlist.map((entry) => {
              const rowBusy = busyKey === `allow:${entry.email}`;
              const confirming = confirmRemoveEmail === entry.email;

              return (
                <div
                  key={entry.email}
                  role="listitem"
                  data-cbt-allowlist-email={entry.email}
                  className="admin-console-nl-row"
                >
                  <div className="admin-console-nl-identity">
                    <div className="admin-console-nl-email-line">
                      <span className="admin-console-nl-email">{entry.email}</span>
                      <span className="admin-console-status-chip is-allowed">
                        {tx(lang, '사전 승인', 'Approved')}
                      </span>
                    </div>
                    <div className="admin-console-nl-meta">
                      {entry.note && <span>{entry.note}</span>}
                      {entry.note && <span aria-hidden="true">·</span>}
                      <span className="admin-console-nl-date">
                        {tx(lang, '등록', 'Added')} {formatDateCompact(entry.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div className="admin-console-nl-actions">
                    <ConfirmRemoveControl
                      confirming={confirming}
                      disabled={rowBusy}
                      label={tx(lang, '제거', 'Remove')}
                      confirmLabel={tx(lang, '제거 확인', 'Confirm')}
                      ariaLabel={tx(lang, `${entry.email} 제거`, `Remove ${entry.email}`)}
                      cancelAriaLabel={tx(lang, '제거 취소', 'Cancel remove')}
                      onRequest={() => setConfirmRemoveEmail(entry.email)}
                      onConfirm={() => void handleRemoveAllowlist(entry.email)}
                      onCancel={() => setConfirmRemoveEmail(null)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
