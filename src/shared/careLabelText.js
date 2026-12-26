// Only these label fields can carry a short verbatim instruction.
const labelFields = {
  washMethod: 'wash_method',
  waterTempC: 'water_temp_c',
  tumbleDry: 'tumble_dry',
  bleach: 'bleach',
  iron: 'iron',
};

/**
 * @param {unknown} [temperature]
 * @returns {Partial<Record<keyof typeof labelFields, string>> | undefined}
 */
export function sanitizeCareLabelText(raw, temperature) {
  const labels = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const words = {};
  for (const [field, alias] of Object.entries(labelFields)) {
    const value = labels[field] ?? labels[alias];
    if (typeof value !== 'string') continue;
    const text = value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 80);
    if (text) words[field] = text;
  }
  // Older profiles accepted any finite temperature. Prefer the original wording if present.
  if (!words.waterTempC && (typeof temperature === 'number' || typeof temperature === 'string')) {
    const degrees = Number(temperature);
    if (Number.isFinite(degrees) && ![0, 30, 40, 60].includes(degrees)) {
      words.waterTempC = `${degrees}°C`;
    }
  }
  return Object.keys(words).length ? words : undefined;
}
