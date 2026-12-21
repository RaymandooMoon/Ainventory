export type DominantHand = 'right' | 'left';

const LEFT_HANDED_TOKENS = new Set([
  'left',
  'left-handed',
  'left_handed',
  'lefthanded',
  'l',
  '왼손',
  '왼손잡이',
]);

const RIGHT_HANDED_TOKENS = new Set([
  'right',
  'right-handed',
  'right_handed',
  'righthanded',
  'r',
  '오른손',
  '오른손잡이',
]);

/**
 * Normalizes any handedness token (`'right'`, `'left'`, `'right-handed'`, `'left-handed'`, Korean labels)
 * to canonical `'right' | 'left'`, defaulting to `'right'`.
 */
export function normalizeHandedness(
  raw?: unknown,
  fallback: DominantHand = 'right'
): DominantHand {
  if (raw === null || raw === undefined || raw === '') {
    return fallback;
  }
  const token = String(raw).trim().toLowerCase();
  if (!token) return fallback;
  if (LEFT_HANDED_TOKENS.has(token)) return 'left';
  if (RIGHT_HANDED_TOKENS.has(token)) return 'right';
  return fallback;
}

export function resolveBagCarrySide(handedness?: unknown): DominantHand {
  return normalizeHandedness(handedness) === 'left' ? 'right' : 'left';
}

/**
 * Validates whether an incoming API boundary value is an accepted handedness string.
 */
export function isValidHandednessToken(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const token = raw.trim().toLowerCase();
  return LEFT_HANDED_TOKENS.has(token) || RIGHT_HANDED_TOKENS.has(token);
}
