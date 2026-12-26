import { CONNECT_REPORT_FRESH_MS } from './connectQuest.ts';

export function startConnectPolling(
  page: EventTarget & { readonly hidden: boolean },
  waitingForHello: boolean,
  reload: () => void,
) {
  const interval = waitingForHello ? 10_000 : 30_000;
  let timer: ReturnType<typeof setInterval> | undefined;
  const onVisibilityChange = () => {
    clearInterval(timer);
    if (page.hidden) return;
    reload();
    timer = setInterval(reload, interval);
  };
  if (!page.hidden) timer = setInterval(reload, interval);
  page.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    clearInterval(timer);
    page.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

/** The last fresh millisecond still counts. Expire even if the next read fails. */
export function scheduleReportExpiry(updatedAt: string | undefined, refresh: () => void) {
  if (!updatedAt) return;
  const delay = Date.parse(updatedAt) + CONNECT_REPORT_FRESH_MS + 1 - Date.now();
  if (!Number.isFinite(delay) || delay <= 0 || delay > CONNECT_REPORT_FRESH_MS + 1) return;
  const timer = setTimeout(refresh, delay);
  return () => clearTimeout(timer);
}
