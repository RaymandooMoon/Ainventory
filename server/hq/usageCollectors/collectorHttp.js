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

/**
 * Only an actual results list (including []) establishes a bucket total. A bucket without
 * one yields a null entry, so its day stays unknown instead of looking like a smaller total.
 */
export function dailyBuckets(body) {
  if (!Array.isArray(body?.data)) return [];
  return body.data.filter(Boolean).map((bucket) => (Array.isArray(bucket.results) ? bucket : { ...bucket, results: [null] }));
}

/** Money may arrive as a JSON number or a decimal string. Anything else is not a known amount. */
export const decimalAmount = (value) =>
  typeof value === 'string' && /^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(value) ? Number(value) : value;

export function sumResults(results, read) {
  let sum = 0;
  for (const result of results) {
    const value = read(result);
    if (!Number.isFinite(value)) return null;
    sum += value;
  }
  return Number.isFinite(sum) ? sum : null;
}

export function tokenTotals(results, readInput) {
  const tokensIn = sumResults(results, readInput);
  const tokensOut = sumResults(results, (r) => r?.output_tokens);
  return tokensIn == null || tokensOut == null ? { tokensIn: null, tokensOut: null } : { tokensIn, tokensOut };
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

// An absent field belongs to the other report. A null invalidates all pages of this part.
function addPart(previous, value) {
  if (previous === null || value === null) return null;
  if (value === undefined) return previous;
  return (previous ?? 0) + value;
}

export function mergeDailyRows(...lists) {
  const byDay = new Map();
  for (const row of lists.flat()) {
    const prev = byDay.get(row.day) ?? {};
    byDay.set(row.day, {
      day: row.day,
      tokensIn: addPart(prev.tokensIn, row.tokensIn),
      tokensOut: addPart(prev.tokensOut, row.tokensOut),
      costUsd: addPart(prev.costUsd, row.costUsd),
    });
  }
  return [...byDay.values()].map(({ day, tokensIn, tokensOut, costUsd }) => ({
    day, tokensIn: tokensIn ?? null, tokensOut: tokensOut ?? null,
    costUsd: costUsd == null ? null : Math.round(costUsd * 1e6) / 1e6, errors: 0,
  })).sort((a, b) => a.day.localeCompare(b.day));
}
