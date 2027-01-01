/**
 * Compares the garments read from one photo with the answers written down before.
 * "found" means: right person, right kind (top, bottom, dress ...) and right place. It does not mean that
 * the colour or the subtype is right: the log prints the written and the read description side by side.
 */
const partOf = (f) => (f.part === 'jewelry' ? 'accessory' : f.part);

/** Centre of the box, or null for a box that is turned round, outside the picture or nearly the whole picture. */
function centre(box) {
  const [y0, x0, y1, x1] = (box || []).map((n) => Number(n) / 1000);
  const inside = [y0, x0, y1, x1].every((n) => n >= 0 && n <= 1);
  if (!inside || y1 <= y0 || x1 <= x0 || (y1 - y0) * (x1 - x0) > 0.8) return null;
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The pairing with the most matches, then the shortest way, so the order of the answer changes nothing. */
function bestPairs(options) {
  let best = { count: -1, way: 0, pairs: [] };
  const go = (i, used, count, way, pairs) => {
    if (count + options.length - i < best.count) return;
    if (i === options.length) {
      if (count > best.count || (count === best.count && way < best.way)) best = { count, way, pairs };
      return;
    }
    for (const { t, d } of options[i]) if (!used.has(t)) go(i + 1, new Set(used).add(t), count + 1, way + d, [...pairs, t]);
    go(i + 1, used, count, way, [...pairs, null]);
  };
  go(0, new Set(), 0, 0, []);
  return best.pairs;
}

function scoreWith(truth, found, whoOf) {
  const at = found.map((f) => centre(f.box_2d));
  const pairs = bestPairs(found.map((f, i) => (at[i] ? truth
    .filter((t) => (t.who || 'main') === whoOf(f.person) && t.part.includes(partOf(f)))
    .map((t) => ({ t, d: apart(t.at, at[i]) }))
    .filter((c) => c.d < 0.22) : [])));
  const rows = found.map((f, i) => {
    const t = pairs[i];
    if (t) return { ...f, truth: t.what, verdict: t.trap ? 'trap' : t.optional ? 'optional' : 'found' };
    const twice = at[i] && found.some((g, j) => j !== i && at[j] && partOf(g) === partOf(f) && apart(at[i], at[j]) < 0.04);
    const small = ['accessory', 'hat'].includes(partOf(f));
    return { ...f, truth: null, verdict: small && at[i] && !twice ? 'extra-small' : 'wrong' };
  });
  return { rows, missed: truth.filter((t) => !pairs.includes(t) && !t.optional && !t.trap) };
}

/** In a photo of two people the reading may number them the other way round, so both orders are tried, for the whole photo at once. */
export function scoreOutfit(truth, found) {
  const asNumbered = scoreWith(truth, found, (person) => ['main', 'other'][person - 1]);
  if (!truth.some((t) => t.who === 'other')) return asNumbered;
  const swapped = scoreWith(truth, found, (person) => ['other', 'main'][person - 1]);
  return swapped.missed.length < asNumbered.missed.length ? swapped : asNumbered;
}
