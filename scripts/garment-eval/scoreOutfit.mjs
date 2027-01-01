/**
 * Compares the garments read from one photo with the answers written down before.
 * A garment counts as found only when person, kind and place all fit. Colour is not scored:
 * the log prints the written and the read colour side by side.
 */
function scoreWith(truth, found, whoOf) {
  const left = truth.map((t) => ({ ...t }));
  const rows = found.map((f) => {
    const [y0, x0, y1, x1] = f.box_2d.map((n) => n / 1000);
    const at = [(x0 + x1) / 2, (y0 + y1) / 2];
    const part = f.part === 'jewelry' ? 'accessory' : f.part;
    const same = left
      .filter((t) => !t.hit && (t.who || 'main') === whoOf(f.person) && t.part.includes(part))
      .map((t) => ({ t, d: Math.hypot(t.at[0] - at[0], t.at[1] - at[1]) }))
      .filter((c) => c.d < 0.22)
      .sort((a, b) => a.d - b.d)[0]?.t;
    if (!same) return { ...f, truth: null, verdict: part === 'accessory' || part === 'hat' ? 'extra-small' : 'wrong' };
    same.hit = true;
    return { ...f, truth: same.what, verdict: same.trap ? 'trap' : same.optional ? 'optional' : 'found' };
  });
  return { rows, missed: left.filter((t) => !t.hit && !t.optional && !t.trap) };
}

/** In a photo of two people the reading may number them the other way round, so both orders are tried, for the whole photo at once. */
export function scoreOutfit(truth, found) {
  const asNumbered = scoreWith(truth, found, (person) => ['main', 'other'][person - 1]);
  if (!truth.some((t) => t.who === 'other')) return asNumbered;
  const swapped = scoreWith(truth, found, (person) => ['other', 'main'][person - 1]);
  return swapped.missed.length < asNumbered.missed.length ? swapped : asNumbered;
}
