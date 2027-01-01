/** Shared fetch helper for usage collectors: timeout, status mapping, no secret in errors. */
export async function fetchCollectorJson(fetchImpl, url, headers, label) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error(`${label}: admin key rejected (${res.status})`), { code: 'COLLECTOR_AUTH_REJECTED' });
  }
  if (!res.ok) {
    throw Object.assign(new Error(`${label}: HTTP ${res.status}`), { code: `COLLECTOR_HTTP_${res.status}` });
  }
  return res.json();
}

// Allow even one bucket per page for the entire inclusive window.
export const MAX_USAGE_DAYS = 31;
const MAX_COLLECTOR_PAGES = MAX_USAGE_DAYS;

// Count today as one bucket so even at 23:59 UTC the oldest day is less than 31 days old.
// The page size only limits each request. Keep the same start across all pages.
export function collectorWindow(now, days) {
  const count = Math.min(MAX_USAGE_DAYS, Math.max(1, Math.floor(Number(days) || 7)));
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (count - 1));
  return { start, limit: Math.min(count, 30) };
}

/** Only an actual results list (including []) establishes a bucket total. */
export function dailyBuckets(body) {
  return Array.isArray(body?.data) ? body.data.filter((bucket) => Array.isArray(bucket?.results)) : [];
}

/** Follows `{ data, has_more, next_page }` pages and returns all parsed rows. */
export async function fetchCollectorPages(fetchImpl, baseUrl, headers, label, parsePage) {
  const rows = [];
  const seenPages = new Set();
  let page = '';
  for (let i = 0; i < MAX_COLLECTOR_PAGES; i += 1) {
    const url = page ? `${baseUrl}&page=${encodeURIComponent(page)}` : baseUrl;
    const body = await fetchCollectorJson(fetchImpl, url, headers, label);
    rows.push(...parsePage(body));
    const nextPage = typeof body?.next_page === 'string' && body.next_page ? body.next_page : '';
    if (!body?.has_more) return rows;
    if (!nextPage) {
      // More rows exist but cannot be asked for: a part must not be stored as the whole day.
      throw Object.assign(new Error(`${label}: more pages announced without a page token`), { code: 'COLLECTOR_PAGINATION_INCOMPLETE' });
    }
    if (seenPages.has(nextPage)) {
      throw Object.assign(new Error(`${label}: pagination repeated a page token`), { code: 'COLLECTOR_PAGINATION_LOOP' });
    }
    seenPages.add(nextPage);
    page = nextPage;
  }
  throw Object.assign(new Error(`${label}: pagination limit exceeded`), { code: 'COLLECTOR_PAGINATION_LIMIT' });
}

export const toDay = (unixOrIso) =>
  (typeof unixOrIso === 'number' ? new Date(unixOrIso * 1000) : new Date(String(unixOrIso))).toISOString().slice(0, 10);

/** Merges `{day, ...numbers}` partial rows into one row per day. */
export function mergeDailyRows(...lists) {
  const byDay = new Map();
  for (const row of lists.flat()) {
    const prev = byDay.get(row.day) ?? { day: row.day, tokensIn: null, tokensOut: null, costUsd: null, errors: 0 };
    byDay.set(row.day, {
      ...prev,
      tokensIn: row.tokensIn == null ? prev.tokensIn : (prev.tokensIn ?? 0) + row.tokensIn,
      tokensOut: row.tokensOut == null ? prev.tokensOut : (prev.tokensOut ?? 0) + row.tokensOut,
      costUsd: row.costUsd == null ? prev.costUsd : Math.round(((prev.costUsd ?? 0) + row.costUsd) * 1e6) / 1e6,
    });
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}
