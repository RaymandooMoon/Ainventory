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
