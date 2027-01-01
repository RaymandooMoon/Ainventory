/** Pure controller for the chairman read-only share link copy button. */

export const READ_LINK_DEFAULT_LABEL = '보기 링크 복사';
export const READ_LINK_COPIED_LABEL = '복사됨';
export const READ_LINK_FAILED_LABEL = '복사 실패';
export const READ_LINK_RESET_MS = 2000;

export function readLinkDefaultLabel(locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? 'Copy view link' : READ_LINK_DEFAULT_LABEL;
}

export function readLinkCopiedLabel(locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? 'Copied' : READ_LINK_COPIED_LABEL;
}

export function readLinkFailedLabel(locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? 'Copy failed' : READ_LINK_FAILED_LABEL;
}

export interface ReadLinkCopyDeps<TTimer = ReturnType<typeof setTimeout>> {
  readonly fetchImpl?: typeof fetch;
  readonly writeText?: (text: string) => Promise<void>;
  readonly setTimeoutImpl?: (cb: () => void, ms: number) => TTimer;
  readonly clearTimeoutImpl?: (id: TTimer) => void;
  readonly resetMs?: number;
  readonly locale?: 'ko' | 'en';
  readonly onLabel: (label: string) => void;
}

export interface ReadLinkCopyController {
  copy(tenantId: string): Promise<boolean>;
  reset(): void;
  dispose(): void;
}

export function createReadLinkCopyController<TTimer = ReturnType<typeof setTimeout>>(
  deps: ReadLinkCopyDeps<TTimer>,
): ReadLinkCopyController {
  const locale = deps.locale ?? 'ko';
  const fetchFn = deps.fetchImpl ?? fetch;
  const writeTextFn = deps.writeText ?? ((text: string) => navigator.clipboard.writeText(text));
  const setTimer = deps.setTimeoutImpl ?? ((cb, ms) => setTimeout(cb, ms) as unknown as TTimer);
  const clearTimer =
    deps.clearTimeoutImpl ?? ((id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>));
  const resetMs = deps.resetMs ?? READ_LINK_RESET_MS;
  let timer: TTimer | null = null;
  let attempt = 0;

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  return {
    async copy(tenantId: string): Promise<boolean> {
      const seq = ++attempt;
      let ok = false;
      try {
        const res = await fetchFn(
          `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/read-link`,
          { cache: 'no-store' },
        );
        const body = (await res.json().catch(() => ({}))) as { url?: unknown };
        if (!res.ok || typeof body.url !== 'string') throw new Error('READ_LINK_UNAVAILABLE');
        await writeTextFn(body.url);
        ok = true;
      } catch {
        ok = false;
      }
      if (seq !== attempt) return ok;
      cancelTimer();
      deps.onLabel(ok ? readLinkCopiedLabel(locale) : readLinkFailedLabel(locale));
      timer = setTimer(() => {
        timer = null;
        if (seq !== attempt) return;
        deps.onLabel(readLinkDefaultLabel(locale));
      }, resetMs);
      return ok;
    },
    reset(): void {
      attempt += 1;
      cancelTimer();
      deps.onLabel(readLinkDefaultLabel(locale));
    },
    dispose(): void {
      attempt += 1;
      cancelTimer();
    },
  };
}
