import type {
  SiteBusinessModelSummary,
  SiteLang,
  SiteRevenuePillar,
} from '../siteContent.ts';

export interface InvestorBriefData {
  readonly revenueNote: string;
  readonly revenuePillars: readonly SiteRevenuePillar[];
  readonly businessModel: SiteBusinessModelSummary;
}

export function getInvestorBriefLoadError(lang: SiteLang, afterUnlock: boolean): string {
  if (lang === 'ko') {
    return afterUnlock
      ? '인증은 됐지만 상세 자료를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'
      : '상세 자료를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
  }
  return afterUnlock
    ? 'Verified, but could not load the brief. Please try again shortly.'
    : 'Could not load the investor brief. Please try again shortly.';
}

export function getInvestorLockError(lang: SiteLang): string {
  return lang === 'ko'
    ? '잠그지 못했어요. 세션이 아직 열려 있을 수 있으니 잠시 후 다시 시도해 주세요.'
    : 'Could not lock the session. It may still be active; please try again.';
}

export async function fetchInvestorBrief(
  targetLang: SiteLang,
  fetchImpl: typeof fetch = fetch
): Promise<InvestorBriefData | null> {
  try {
    const res = await fetchImpl(`/api/investor/brief?lang=${targetLang}`, {
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; brief?: InvestorBriefData } | null;
    if (data?.ok === true && data.brief) {
      return data.brief;
    }
    return null;
  } catch {
    return null;
  }
}

export async function lockInvestorSession(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl('/api/investor/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean } | null;
    return data?.ok === true;
  } catch {
    return false;
  }
}
