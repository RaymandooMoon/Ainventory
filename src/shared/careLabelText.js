// Only these label fields can carry a short verbatim instruction.
const labelFields = {
  washMethod: 'wash_method',
  waterTempC: 'water_temp_c',
  tumbleDry: 'tumble_dry',
  bleach: 'bleach',
  iron: 'iron',
};

/** @returns {Partial<Record<keyof typeof labelFields, string>> | undefined} */
export function sanitizeCareLabelText(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const words = {};
  for (const [field, alias] of Object.entries(labelFields)) {
    const value = raw[field] ?? raw[alias];
    if (typeof value !== 'string') continue;
    const text = value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 80);
    if (text) words[field] = text;
  }
  return Object.keys(words).length ? words : undefined;
}
