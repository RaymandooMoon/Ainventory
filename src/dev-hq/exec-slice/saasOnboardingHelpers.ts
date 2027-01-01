/** Pure helpers for the 30-second SaaS onboarding drawer and workspace publish action. */

export interface OnboardingNotice {
  readonly ok: boolean;
  readonly text: string;
}

export function onboardingNoticeColor(ok: boolean, isNoir: boolean): string {
  if (ok) return isNoir ? '#4ADE80' : '#166534';
  return isNoir ? '#F87171' : '#B91C1C';
}

export function shouldRefreshBadgeNonce(ok: boolean): boolean {
  return ok;
}

export const WORKSPACE_PAIR_GRID_STYLE = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: 6,
} as const;

export const WORKSPACE_PAIR_LABEL_STYLE = {
  display: 'flex',
  flexDirection: 'column',
  gap: 3,
  fontSize: 10,
  minWidth: 0,
} as const;

export const WORKSPACE_PAIR_INPUT_STYLE = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  padding: '6px 8px',
  borderRadius: 7,
  fontSize: 11,
  outline: 'none',
} as const;

export interface WorkspacePackShape {
  readonly packId: string;
  readonly tenant: {
    readonly tenantId: string;
    readonly brandName: string;
    readonly githubRepo?: string;
  };
}

export async function applyQuickWorkspacePack<TPack extends WorkspacePackShape>(opts: {
  readonly pack: TPack;
  readonly next: { readonly tenantId: string; readonly brandName: string; readonly githubRepo: string };
  readonly locale?: 'ko' | 'en';
  readonly fetchImpl?: typeof fetch;
  readonly onApplied: (nextPack: TPack) => void;
}): Promise<{ ok: boolean; message: string }> {
  const { pack, next, onApplied, locale = 'ko' } = opts;
  const en = locale === 'en';
  const fetchFn = opts.fetchImpl ?? fetch;
  const nextPack = {
    ...pack,
    packId: `${next.tenantId}-pack-v1`,
    tenant: {
      ...pack.tenant,
      tenantId: next.tenantId,
      brandName: next.brandName,
      githubRepo: next.githubRepo,
    },
  } as TPack;
  try {
    const res = await fetchFn(`/api/office-platform/v1/tenants/${encodeURIComponent(next.tenantId)}/pack`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pack: nextPack }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        message:
          res.status === 401 || res.status === 403
            ? (en
                ? 'Could not save the workspace. Check Chairman sign-in or API key.'
                : '워크스페이스를 저장하지 못했어요. 의장 로그인이나 API 키를 확인해 주세요.')
            : !res.ok
              ? (en ? `Could not save the workspace. (HTTP ${res.status})` : `워크스페이스를 저장하지 못했어요. (HTTP ${res.status})`)
              : (en ? 'Could not save the workspace.' : '워크스페이스를 저장하지 못했어요.'),
      };
    }
    onApplied(nextPack);
    return {
      ok: true,
      message: en
        ? `Published live workspace ${next.brandName} (${next.tenantId}).`
        : `${next.brandName} (${next.tenantId}) 라이브 워크스페이스를 발행했어요.`,
    };
  } catch {
    return {
      ok: false,
      message: en
        ? 'Could not reach the server to save the workspace.'
        : '서버에 연결하지 못해 워크스페이스를 저장하지 못했어요.',
    };
  }
}
