/**
 * Attaches the Korean instrumental particle ('으로' or '로') to a name.
 * Uses '으로' after a Hangul final consonant other than ㄹ, '로' otherwise,
 * Korean digit readings for trailing digits, and '(으)로' for Latin or unknown endings.
 * @param {string | null | undefined} name
 * @returns {string}
 */
export function withRo(name) {
  const text = String(name ?? '').trim();
  if (!text) return '(으)로';
  const chars = [...text];
  let idx = chars.length - 1;
  while (idx >= 0 && /[\s\p{P}]/u.test(chars[idx])) {
    idx -= 1;
  }
  if (idx < 0) return `${text}(으)로`;
  const ch = chars[idx];
  const code = ch.codePointAt(0);
  if (code !== undefined && code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return `${text}${jong !== 0 && jong !== 8 ? '으로' : '로'}`;
  }
  if (ch >= '0' && ch <= '9') {
    return `${text}${'036'.includes(ch) ? '으로' : '로'}`;
  }
  return `${text}(으)로`;
}
