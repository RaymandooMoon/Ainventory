/**
 * server/geminiCostPriceTable.js
 * ---------------------------------------------------------------------------
 * ESTIMATED Gemini prices in USD per 1M tokens — the single place to edit them.
 *
 * These numbers are NOT read from Google billing. They are rough list-price
 * estimates used only to watch the monthly Gemini budget (GEMINI_MONTHLY_CAP_USD).
 * Real charges live in Google Cloud Billing / AI Studio; when they differ,
 * update this table and bump `version`.
 *
 * Matching: the first entry whose `match` is a prefix of the model id wins, so
 * keep more specific prefixes above broader ones. Unknown models use
 * `fallback`, which is deliberately on the expensive side so the cap watch errs
 * toward warning early.
 */

export const GEMINI_PRICE_TABLE = Object.freeze({
  version: '2027-01-02-estimate',
  note: 'Estimates only (USD per 1M tokens). Not billing data.',
  models: Object.freeze([
    // Image-output families: image tokens are billed far above text tokens.
    Object.freeze({ match: 'gemini-3-pro-image', inputPerMTok: 2.0, cachedInputPerMTok: 0.2, outputPerMTok: 12.0, imageOutputPerMTok: 120.0 }),
    // No cached price is published for this model, so cached input counts at the full input price.
    Object.freeze({ match: 'gemini-nano-banana-3', inputPerMTok: 1.5, cachedInputPerMTok: 1.5, outputPerMTok: 7.5, imageOutputPerMTok: 30.0 }),
    Object.freeze({ match: 'gemini-nano-banana', inputPerMTok: 0.3, cachedInputPerMTok: 0.03, outputPerMTok: 2.5, imageOutputPerMTok: 30.0 }),
    Object.freeze({ match: 'gemini-3.1-flash-lite-image', inputPerMTok: 0.3, cachedInputPerMTok: 0.03, outputPerMTok: 2.5, imageOutputPerMTok: 30.0 }),
    Object.freeze({ match: 'gemini-2.5-flash-image', inputPerMTok: 0.3, cachedInputPerMTok: 0.03, outputPerMTok: 2.5, imageOutputPerMTok: 30.0 }),
    // Text families.
    Object.freeze({ match: 'gemini-4-hydrogen', inputPerMTok: 1.5, cachedInputPerMTok: 0.075, outputPerMTok: 7.5 }),
    Object.freeze({ match: 'gemini-4', inputPerMTok: 2.0, cachedInputPerMTok: 0.2, outputPerMTok: 12.0 }),
    Object.freeze({ match: 'gemini-3.1-flash-lite', inputPerMTok: 0.25, cachedInputPerMTok: 0.025, outputPerMTok: 1.5 }),
    Object.freeze({ match: 'gemini-3-pro', inputPerMTok: 2.0, cachedInputPerMTok: 0.2, outputPerMTok: 12.0 }),
    Object.freeze({ match: 'gemini-3-flash', inputPerMTok: 0.5, cachedInputPerMTok: 0.05, outputPerMTok: 3.0 }),
    Object.freeze({ match: 'gemini-2.5-flash-lite', inputPerMTok: 0.1, cachedInputPerMTok: 0.01, outputPerMTok: 0.4 }),
    Object.freeze({ match: 'gemini-2.5-flash', inputPerMTok: 0.3, cachedInputPerMTok: 0.03, outputPerMTok: 2.5 }),
    Object.freeze({ match: 'gemini-2.5-pro', inputPerMTok: 1.25, cachedInputPerMTok: 0.125, outputPerMTok: 10.0 }),
  ]),
  fallback: Object.freeze({ match: '*', inputPerMTok: 2.0, cachedInputPerMTok: 0.2, outputPerMTok: 12.0, imageOutputPerMTok: 120.0 }),
});

/**
 * @param {string} model
 * @returns {{ price: { match: string, inputPerMTok: number, cachedInputPerMTok: number, outputPerMTok: number, imageOutputPerMTok?: number }, priced: boolean }}
 */
export function resolveGeminiPrice(model, table = GEMINI_PRICE_TABLE) {
  const id = String(model || '')
    .trim()
    .toLowerCase()
    .replace(/^models\//, '');
  const hit = table.models.find((entry) => id.startsWith(entry.match));
  return hit ? { price: hit, priced: true } : { price: table.fallback, priced: false };
}

/**
 * Estimated USD for one `generateContent` call. Thinking tokens bill at the
 * output rate; image output tokens at `imageOutputPerMTok` when the model has one.
 *
 * @param {{ promptTokens?: number, cachedTokens?: number, outputTokens?: number, thoughtTokens?: number, imageOutputTokens?: number }} usage
 * @param {string} model
 */
export function estimateGeminiCostUsd(usage, model, table = GEMINI_PRICE_TABLE) {
  const { price, priced } = resolveGeminiPrice(model, table);
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const prompt = n(usage?.promptTokens);
  const cached = Math.min(prompt, n(usage?.cachedTokens));
  const output = n(usage?.outputTokens);
  const imageOut = price.imageOutputPerMTok ? Math.min(output, n(usage?.imageOutputTokens)) : 0;
  const thought = n(usage?.thoughtTokens);
  const micros =
    (prompt - cached) * price.inputPerMTok +
    cached * price.cachedInputPerMTok +
    (output - imageOut + thought) * price.outputPerMTok +
    imageOut * (price.imageOutputPerMTok || 0);
  return { costUsd: Math.round(micros) / 1e6, priced, priceMatch: price.match };
}
