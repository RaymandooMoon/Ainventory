/**
 * Measures the garment photo reading on public or self-made pictures. Never on a member's picture.
 *   node --experimental-strip-types scripts/garment-eval/run.mjs --mode=cost|outfit|order [--limit=N] [--thinking=low|medium]
 * Needs GEMINI_API_KEY. Prints counts, token numbers and the readings of these test pictures; stores nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ThinkingLevel, Type } from '@google/genai';
import { getServerGeminiClient } from '../../server/geminiClient.js';
import { extractGeminiUsage, getGeminiUsageSnapshot } from '../../server/geminiUsageTelemetry.js';
import { analyzeGarmentPhotos, generateStudioCutoutImage, resolveGarmentVisionModel } from '../../server/garmentVisionService.js';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const mode = args.mode || 'cost';
const limit = Math.max(1, Number(args.limit) || 99);
const thinkingLevel = args.thinking === 'medium' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
const here = import.meta.dirname;
const root = path.join(here, '..', '..');
const out = (label, value) => console.log(`EVAL ${label} ${JSON.stringify(value)}`);

/** Official list prices (USD per 1M tokens, read 2027-01-02): thinking is billed as output. */
const PRICE = { in: 1.5, cached: 0.075, out: 7.5 };
const usd = (u) => ((u.promptTokens - u.cachedTokens) * PRICE.in + u.cachedTokens * PRICE.cached + (u.outputTokens + u.thoughtTokens) * PRICE.out) / 1e6;
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/** Same size rule as the app before sending: at most 1280 px on the long side. */
const asAppSends = (buffer) => sharp(buffer).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();

async function pool(items, size, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      try { results[i] = await work(items[i], i); } catch (error) { results[i] = { error: String(error?.message || error).slice(0, 200) }; }
    }
  }));
  return results;
}

async function read(imageBuffer, prompt, schema) {
  const ai = getServerGeminiClient();
  if (!ai) throw new Error('GEMINI_API_KEY is not set');
  const started = Date.now();
  const response = await ai.models.generateContent({
    model: resolveGarmentVisionModel(),
    contents: { parts: [{ text: prompt }, { inlineData: { mimeType: 'image/webp', data: imageBuffer.toString('base64') } }] },
    config: { thinkingConfig: { thinkingLevel }, responseMimeType: 'application/json', responseSchema: schema },
  });
  const usage = extractGeminiUsage(response);
  return { json: JSON.parse(response.text), usage, ms: Date.now() - started, usd: usd(usage) };
}

async function runCost() {
  const dir = path.join(root, 'public', 'seed');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).slice(0, Math.min(limit, 40));
  const before = () => getGeminiUsageSnapshot().buckets.filter((b) => b.feature === 'garment_vision_analyze');
  const rows = await pool(files, 4, async (file) => {
    const image = await asAppSends(fs.readFileSync(path.join(dir, file)));
    const started = Date.now();
    await analyzeGarmentPhotos({ frontImage: `data:image/webp;base64,${image.toString('base64')}` });
    return { ms: Date.now() - started };
  });
  const sum = before()[0];
  out('cost', { pictures: files.length, failed: rows.filter((r) => r.error), model: sum?.model, calls: sum?.calls,
    perCall: sum && { prompt: sum.promptTokens / sum.calls, cached: sum.cachedTokens / sum.calls, output: sum.outputTokens / sum.calls, thought: sum.thoughtTokens / sum.calls },
    usdPerCall: sum && usd(sum) / sum.calls, seconds: mean(rows.filter((r) => r.ms).map((r) => r.ms)) / 1000 });
  const cut = Math.min(3, files.length);
  for (const file of files.slice(0, cut)) {
    const image = await asAppSends(fs.readFileSync(path.join(dir, file)));
    await generateStudioCutoutImage({ imageData: `data:image/webp;base64,${image.toString('base64')}` }).catch((e) => out('cutout-error', String(e?.message).slice(0, 200)));
  }
  out('buckets', getGeminiUsageSnapshot().buckets);
}

const S = (description) => ({ type: Type.STRING, description });
const OUTFIT_PROMPT = [
  'This photo shows a person wearing an outfit. List every separate garment that the person wears or carries, so that each can be added to a digital closet.',
  '1. Count the people in the foreground. person=1 is the largest person, person=2 the second largest, and so on. Leave out passers-by in the background.',
  '2. One entry for each garment: outerwear, each visible top layer, bottom or dress or jumpsuit, shoes (a pair is one entry), bag, hat, scarf, belt, jewelry, glasses. A one-piece jumpsuit or dress is part "dress", never a top plus a bottom.',
  '3. Leave out paper or plastic shopping bags, phones, cups, umbrellas, helmets, vehicles, face masks, and anything nobody wears or carries.',
  '4. Never guess a garment that you cannot see. If shoes or a bag are outside the picture, leave them out.',
  '5. box_2d is [ymin, xmin, ymax, xmax] normalized to 0-1000 around the visible part of that garment only. outlines holds one polygon of [y, x] points, normalized to 0-1000 of the whole photo, for each separate visible piece of that garment: two shoes are two polygons, trousers cut in two by a coat are two polygons. Put a point wherever the edge turns, 15 to 50 points each, close to the cloth, and leave out skin, hair, hands, held things and other garments.',
  '6. visible: "full" when nearly the whole garment shows, "partly" when another garment, an arm or the picture edge hides a good part, "little" when only a small piece shows.',
  '7. type_certain and color_certain are false when you would not bet on them, for example because of coloured light, blur, darkness or a hidden part.',
  'Names are natural and short: name_ko in Korean, name_en in English, with the real colour of the garment.',
  'A black top over black trousers or a black skirt is two garments when a waistband, hem or different cloth shows; only a real one-piece is part "dress".',
].join('\n');
const OUTFIT_SCHEMA = {
  type: Type.OBJECT, required: ['people', 'items'],
  properties: {
    people: { type: Type.INTEGER },
    items: { type: Type.ARRAY, items: { type: Type.OBJECT,
      required: ['person', 'part', 'name_ko', 'name_en', 'color_name', 'color_hex', 'box_2d', 'outlines', 'visible', 'type_certain', 'color_certain'],
      properties: {
        person: { type: Type.INTEGER },
        part: S('One of: outer, top, bottom, dress, shoes, bag, hat, accessory, jewelry'),
        subcategory: S('Specific subtype, e.g. coat, knit, denim, sneakers'), name_ko: S('Korean name'), name_en: S('English name'),
        color_name: S('Korean colour name'), color_hex: S('#RRGGBB'), material: S('Material if visible, else empty'),
        box_2d: { type: Type.ARRAY, items: { type: Type.INTEGER } },
        outlines: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.INTEGER } } } },
        visible: S('full, partly or little'), type_certain: { type: Type.BOOLEAN }, color_certain: { type: Type.BOOLEAN },
      } } },
  },
};

const cacheDir = path.join(root, '.garment-eval-cache');

/** Gentle with the source: one picture at a time, waits as long as it asks for, and keeps what it has read. */
async function fetchPublic(file) {
  const cached = path.join(cacheDir, encodeURIComponent(file));
  if (fs.existsSync(cached)) return fs.readFileSync(cached);
  const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=1280`;
  const waits = [5, 20, 45, 90, 120];
  for (let i = 0; ; i += 1) {
    const res = await fetch(url, { headers: { 'User-Agent': 'garment-reading-eval/1.0' } });
    if (res.ok) {
      const bytes = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cached, bytes);
      await new Promise((r) => setTimeout(r, 2000));
      return bytes;
    }
    const asked = Number(res.headers.get('retry-after')) || 0;
    out('picture-wait', { file, status: res.status, asked });
    if (i >= waits.length) throw new Error(`picture ${res.status}`);
    await new Promise((r) => setTimeout(r, Math.min(180, Math.max(waits[i], asked)) * 1000));
  }
}

function scoreOutfit(truth, found) {
  const left = truth.map((t) => ({ ...t }));
  const rows = found.map((f) => {
    const [y0, x0, y1, x1] = f.box_2d.map((n) => n / 1000);
    const at = [(x0 + x1) / 2, (y0 + y1) / 2];
    const near = left.filter((t) => !t.hit).map((t) => ({ t, d: Math.hypot(t.at[0] - at[0], t.at[1] - at[1]) })).filter((c) => c.d < 0.22);
    const pick = (ok) => near.filter((c) => ok(c.t)).sort((a, b) => a.d - b.d)[0]?.t;
    const part = f.part === 'jewelry' ? 'accessory' : f.part;
    const same = pick((t) => t.part.includes(part));
    if (same) { same.hit = true; return { ...f, truth: same.what, verdict: same.trap ? 'trap' : same.optional ? 'optional' : 'found', who: same.who || 'main' }; }
    return { ...f, truth: null, verdict: part === 'accessory' || part === 'hat' ? 'extra-small' : 'wrong' };
  });
  return { rows, missed: left.filter((t) => !t.hit && !t.optional && !t.trap) };
}

async function runOutfit() {
  const { photos } = JSON.parse(fs.readFileSync(path.join(here, 'outfits.json'), 'utf8'));
  const pictures = [];
  for (const photo of photos.slice(0, limit)) {
    try { pictures.push({ photo, image: await asAppSends(await fetchPublic(photo.file)) }); } catch (error) { out('outfit-skipped', { id: photo.id, error: String(error?.message) }); }
  }
  const total = { required: 0, found: 0, requiredMain: 0, foundMain: 0, wrong: 0, trap: 0, peopleRight: 0 };
  const results = await pool(pictures, 4, async ({ photo, image }) => ({ photo, ...(await read(image, OUTFIT_PROMPT, OUTFIT_SCHEMA)) }));
  for (const [i, r] of results.entries()) {
    const { photo } = pictures[i];
    if (r.error) { out('outfit-error', { id: photo.id, error: r.error }); continue; }
    const { rows, missed } = scoreOutfit(photo.items, r.json.items);
    const need = photo.items.filter((t) => !t.optional && !t.trap);
    const isMain = (t) => (t.who || 'main') === 'main';
    total.required += need.length; total.requiredMain += need.filter(isMain).length;
    total.found += need.length - missed.length; total.foundMain += need.filter(isMain).length - missed.filter(isMain).length;
    total.wrong += rows.filter((x) => x.verdict === 'wrong').length; total.trap += rows.filter((x) => x.verdict === 'trap').length;
    total.peopleRight += Number(r.json.people === photo.people);
    out('outfit', { id: photo.id, people: [photo.people, r.json.people], s: Math.round(r.ms / 1000), usage: r.usage, usd: r.usd, missed: missed.map((m) => `${m.who || 'main'}: ${m.what}`),
      items: rows.map((x) => ({ v: x.verdict, t: x.truth, p: x.person, part: x.part, ko: x.name_ko, c: x.color_name, hex: x.color_hex, vis: x.visible, tc: x.type_certain, cc: x.color_certain, box: x.box_2d, lines: x.outlines })) });
  }
  const good = results.filter((r) => !r.error);
  out('outfit-total', { pictures: good.length, ...total, usdPerPhoto: mean(good.map((r) => r.usd)), seconds: mean(good.map((r) => r.ms)) / 1000, output: mean(good.map((r) => r.usage.outputTokens)), thought: mean(good.map((r) => r.usage.thoughtTokens)), prompt: mean(good.map((r) => r.usage.promptTokens)) });
}

const ORDER_PROMPT = [
  'This is a screenshot of an order history in an online shop that the member took. Return each product line, in the order shown.',
  '1. Copy the product name as printed, without the brand prefix in brackets, the option text or a badge. brand, size and color_name only when printed, else empty.',
  '2. price_amount is the amount printed for that product line, the one paid when a struck-through price stands beside it. Use null when only an order total is printed. Never divide or copy an order total.',
  '3. price_basis: "paid" for the price after a discount or coupon, or in an order where the line shows one price only; "unknown" when you cannot tell.',
  '4. purchase_date is the printed order date that belongs to that line, as YYYY-MM-DD. Use null when no full date is printed, also for "3 days ago".',
  '5. status: "bought" (ordered, paid, shipping, delivered, confirmed), "returned" (return or refund asked or done), "cancelled", "exchanged", "unknown".',
  '6. is_wearable is true for clothes, shoes, bags, hats, jewelry and other things worn, false for everything else.',
  '7. cut_off is true when the picture edge hides the name, option or price of that line. Never complete a hidden text.',
  '8. Never return an order number, a person name, an address, a phone number, an account or card digits, in any field.',
].join('\n');
const ORDER_SCHEMA = {
  type: Type.OBJECT, required: ['is_order_history', 'lines'],
  properties: {
    is_order_history: { type: Type.BOOLEAN }, shop: S('Shop name if printed, else empty'),
    lines: { type: Type.ARRAY, items: { type: Type.OBJECT,
      required: ['name', 'brand', 'size', 'color_name', 'price_amount', 'currency', 'price_basis', 'quantity', 'purchase_date', 'status', 'is_wearable', 'cut_off', 'box_2d'],
      properties: {
        name: S('Product name'), brand: S('Brand or empty'), size: S('Size or empty'), color_name: S('Colour or empty'),
        price_amount: { type: Type.NUMBER, nullable: true }, currency: S('ISO code, e.g. KRW'), price_basis: S('paid or unknown'),
        quantity: { type: Type.INTEGER }, purchase_date: { type: Type.STRING, nullable: true }, status: S('bought, returned, cancelled, exchanged, unknown'),
        part: S('One of: outer, top, bottom, dress, shoes, bag, hat, accessory, jewelry, none'),
        is_wearable: { type: Type.BOOLEAN }, cut_off: { type: Type.BOOLEAN },
        box_2d: { type: Type.ARRAY, items: { type: Type.INTEGER }, description: 'Product thumbnail [ymin, xmin, ymax, xmax], 0-1000' },
      } } },
  },
};
const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

async function runOrder() {
  const { chromium } = await import('playwright');
  const { ORDER_SCREENS } = await import('./orderScreens.mjs');
  const browser = await chromium.launch();
  const pageOf = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const pictures = [];
  for (const screen of ORDER_SCREENS.slice(0, limit)) {
    await pageOf.setContent(screen.html, { waitUntil: 'load' });
    const shot = screen.clip ? await pageOf.screenshot({ clip: { x: 0, y: 0, width: 390, height: screen.clip } }) : await pageOf.screenshot({ fullPage: true });
    pictures.push({ screen, image: await asAppSends(shot) });
  }
  await browser.close();
  const total = { lines: 0, found: 0, wrongLines: 0, fields: 0, fieldsRight: 0, split: 0, splitRight: 0, leaks: 0 };
  const results = await pool(pictures, 4, async ({ image }) => read(image, ORDER_PROMPT, ORDER_SCHEMA));
  for (const [i, r] of results.entries()) {
    const { screen } = pictures[i];
    if (r.error) { out('order-error', { id: screen.id, error: r.error }); continue; }
    const problems = [];
    const lines = r.json.lines.map((l) => ({ ...l, kept: l.is_wearable && ['bought', 'unknown', 'exchanged'].includes(l.status) }));
    const take = (name) => lines.find((l) => !l.used && plain(l.name) === plain(name)) || lines.find((l) => !l.used && plain(l.name).length > 2 && (plain(l.name).includes(plain(name)) || plain(name).includes(plain(l.name))));
    for (const t of screen.items) {
      total.lines += 1;
      const l = take(t.name);
      if (!l || (!l.kept && !t.anyPlace)) { problems.push(`missed: ${t.name}`); if (l) l.used = true; continue; }
      l.used = true; total.found += 1;
      const want = { name: t.name, brand: t.brand, size: t.size, price_amount: t.amount, purchase_date: t.date, quantity: t.quantity || 1 };
      for (const [k, v] of Object.entries(want)) {
        total.fields += 1;
        const ok = typeof v === 'string' ? plain(l[k]) === plain(v) : (l[k] ?? null) === v;
        if (ok) total.fieldsRight += 1; else problems.push(`${t.name}: ${k} ${JSON.stringify(l[k])} instead of ${JSON.stringify(v)}`);
      }
    }
    for (const t of screen.excluded) {
      total.split += 1;
      const l = take(t.name);
      const reason = l && (!l.is_wearable ? 'not_clothing' : l.status);
      if (l) l.used = true;
      if (!l || !l.kept) total.splitRight += 1; else problems.push(`not split out: ${t.name}`);
      if (l && reason !== t.reason) problems.push(`${t.name}: reason ${reason} instead of ${t.reason}`);
    }
    const extra = lines.filter((l) => !l.used && l.kept);
    const open = extra.filter((l) => !(screen.cutOff && l.cut_off));
    total.wrongLines += open.length;
    for (const l of extra) problems.push(`${l.cut_off ? 'cut-off line listed' : 'extra line'}: ${l.brand} ${l.name}`);
    const raw = JSON.stringify(r.json);
    const leaks = screen.traps.filter((t) => raw.includes(t));
    total.leaks += leaks.length;
    out('order', { id: screen.id, s: Math.round(r.ms / 1000), usage: r.usage, usd: r.usd, leaks: leaks.length, problems });
  }
  const good = results.filter((r) => !r.error);
  out('order-total', { pictures: good.length, ...total, usdPerPicture: mean(good.map((r) => r.usd)), seconds: mean(good.map((r) => r.ms)) / 1000 });
}

await { cost: runCost, outfit: runOutfit, order: runOrder }[mode]();
