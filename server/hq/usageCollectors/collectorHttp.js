/** Shared fetch helper for usage collectors: timeout, status mapping, no secret in errors. */
export async function fetchCollectorJson(fetchImpl, url, headers, label) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (res.status === 401 || res.status === 403) {
    const err = new Error(`${label}: admin key rejected (${res.status})`);
    err.code = 'COLLECTOR_AUTH_REJECTED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`${label}: HTTP ${res.status}`);
    err.code = `COLLECTOR_HTTP_${res.status}`;
    throw err;
  }
  return res.json();
}

const MAX_COLLECTOR_PAGES = 20;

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
    const prev = byDay.get(row.day) || { day: row.day, tokensIn: 0, tokensOut: 0, costUsd: 0, errors: 0 };
    byDay.set(row.day, {
      day: row.day,
      tokensIn: prev.tokensIn + (row.tokensIn || 0),
      tokensOut: prev.tokensOut + (row.tokensOut || 0),
      costUsd: Math.round((prev.costUsd + (row.costUsd || 0)) * 1e6) / 1e6,
      errors: prev.errors,
    });
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}
