/**
 * Measures the garment photo reading on public or self-made pictures. Never on a member's picture.
 *   node --experimental-strip-types scripts/garment-eval/run.mjs --mode=cost|outfit|order [--limit=N] [--thinking=low|medium]
 * Needs GEMINI_API_KEY. Prints counts, token numbers and the readings of these test pictures; stores nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ThinkingLevel } from '@google/genai';
import { prepareReadingImage as asAppSends, readOrderScreenshot, readOutfitPhoto } from '../../server/multiGarmentVision.js';
import { estimateGeminiCostUsd } from '../../server/geminiCostPriceTable.js';
import { scoreOutfit } from './scoreOutfit.mjs';
import { getGeminiUsageSnapshot } from '../../server/geminiUsageTelemetry.js';
import { analyzeGarmentPhotos, generateStudioCutoutImage } from '../../server/garmentVisionService.js';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const mode = args.mode || 'cost';
const limit = Math.max(1, Number(args.limit) || 99);
const thinkingLevel = args.thinking === 'medium' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
const here = import.meta.dirname;
const root = path.join(here, '..', '..');
const out = (label, value) => console.log(`EVAL ${label} ${JSON.stringify(value)}`);

/** The log is public: an error is named by its kind and status, never by its text. */
const errorKind = (error) => `${error?.name || 'Error'} ${Number(error?.status) || ''}`.trim();
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

async function pool(items, size, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      try { results[i] = await work(items[i], i); } catch (error) { results[i] = { error: errorKind(error) }; }
    }
  }));
  return results;
}

async function read(image, reader) {
  const started = Date.now();
  const { json, usage, model } = await reader(image, { thinkingLevel });
  return { json, usage, ms: Date.now() - started, usd: estimateGeminiCostUsd(usage, model).costUsd };
}

async function runCost() {
  const dir = path.join(root, 'public', 'seed');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).slice(0, Math.min(limit, 40));
  const rows = await pool(files, 4, async (file) => {
    const image = await asAppSends(fs.readFileSync(path.join(dir, file)));
    const started = Date.now();
    await analyzeGarmentPhotos({ frontImage: `data:image/webp;base64,${image.toString('base64')}` });
    return { ms: Date.now() - started };
  });
  // Every model that answered, so a fallback model is counted at its own price.
  const buckets = getGeminiUsageSnapshot().buckets.filter((b) => b.feature === 'garment_vision_analyze');
  const calls = buckets.reduce((n, b) => n + b.calls, 0);
  const usd = buckets.reduce((n, b) => n + estimateGeminiCostUsd(b, b.model).costUsd, 0);
  out('cost', { pictures: files.length, failed: rows.filter((r) => r.error), models: buckets.map((b) => b.model), calls,
    usdPerCall: calls ? usd / calls : null, seconds: mean(rows.filter((r) => r.ms).map((r) => r.ms)) / 1000 });
  const cut = Math.min(3, files.length);
  for (const file of files.slice(0, cut)) {
    const image = await asAppSends(fs.readFileSync(path.join(dir, file)));
    await generateStudioCutoutImage({ imageData: `data:image/webp;base64,${image.toString('base64')}` }).catch((e) => out('cutout-error', errorKind(e)));
  }
  out('buckets', getGeminiUsageSnapshot().buckets);
}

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

async function runOutfit() {
  const { photos } = JSON.parse(fs.readFileSync(path.join(here, 'outfits.json'), 'utf8'));
  const chosen = photos.slice(0, limit);
  const pictures = [];
  for (const photo of chosen) {
    try { pictures.push({ photo, image: await asAppSends(await fetchPublic(photo.file)) }); } catch (error) { pictures.push({ photo, error: errorKind(error) }); }
  }
  const total = { required: 0, found: 0, requiredMain: 0, foundMain: 0, wrong: 0, trap: 0, unlistedSmall: 0, peopleRight: 0, failedPictures: 0 };
  const results = await pool(pictures, 4, async ({ image, error }) => (error ? { error } : read(image, readOutfitPhoto)));
  for (const [i, r] of results.entries()) {
    const { photo } = pictures[i];
    // A picture that could not be read keeps its garments in the count, all of them missed.
    const { rows, missed } = scoreOutfit(photo.items, r.error ? [] : r.json.items);
    const need = photo.items.filter((t) => !t.optional && !t.trap);
    const isMain = (t) => (t.who || 'main') === 'main';
    total.required += need.length; total.requiredMain += need.filter(isMain).length;
    total.found += need.length - missed.length; total.foundMain += need.filter(isMain).length - missed.filter(isMain).length;
    if (r.error) { total.failedPictures += 1; out('outfit-error', { id: photo.id, error: r.error }); continue; }
    for (const [key, verdict] of [['wrong', 'wrong'], ['trap', 'trap'], ['unlistedSmall', 'extra-small']]) total[key] += rows.filter((x) => x.verdict === verdict).length;
    total.peopleRight += Number(r.json.people === photo.people);
    out('outfit', { id: photo.id, people: [photo.people, r.json.people], s: Math.round(r.ms / 1000), usage: r.usage, usd: r.usd, missed: missed.map((m) => `${m.who || 'main'}: ${m.what}`),
      items: rows.map((x) => ({ v: x.verdict, t: x.truth, p: x.person, part: x.part, ko: x.name_ko, c: x.color_name, hex: x.color_hex, vis: x.visible, tc: x.type_certain, cc: x.color_certain, box: x.box_2d, lines: x.outlines })) });
  }
  const good = results.filter((r) => !r.error);
  out('outfit-total', { pictures: chosen.length, ...total, usdPerPhoto: mean(good.map((r) => r.usd)), seconds: mean(good.map((r) => r.ms)) / 1000, output: mean(good.map((r) => r.usage.outputTokens)), thought: mean(good.map((r) => r.usage.thoughtTokens)), prompt: mean(good.map((r) => r.usage.promptTokens)) });
}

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
  const total = { lines: 0, found: 0, wrongLines: 0, fields: 0, fieldsRight: 0, split: 0, splitRight: 0, leaks: 0, nameOnlyPartly: 0, failedPictures: 0, fieldsNotRead: 0 };
  const results = await pool(pictures, 4, async ({ image }) => read(image, readOrderScreenshot));
  for (const [i, r] of results.entries()) {
    const { screen } = pictures[i];
    if (r.error) { total.failedPictures += 1; out('order-error', { id: screen.id, error: r.error }); }
    const problems = [];
    const lines = (r.json?.lines || []).map((l) => ({ ...l, kept: l.is_wearable && ['bought', 'unknown', 'exchanged'].includes(l.status) }));
    const take = (name) => lines.find((l) => !l.used && plain(l.name) === plain(name)) || lines.find((l) => !l.used && plain(l.name).length > 2 && (plain(l.name).includes(plain(name)) || plain(name).includes(plain(l.name))));
    for (const t of screen.items) {
      total.lines += 1;
      const l = take(t.name);
      if (!l || (!l.kept && !t.anyPlace)) { problems.push(`missed: ${t.name}`); total.fieldsNotRead += 6; if (l) l.used = true; continue; }
      l.used = true; total.found += 1;
      if (plain(l.name) !== plain(t.name)) total.nameOnlyPartly += 1;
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
      if (!r.error && (!l || !l.kept)) total.splitRight += 1; else problems.push(`not split out: ${t.name}`);
      if (l && reason !== t.reason) problems.push(`${t.name}: reason ${reason} instead of ${t.reason}`);
    }
    const extra = lines.filter((l) => !l.used && l.kept);
    const open = extra.filter((l) => !(screen.cutOff && l.cut_off));
    total.wrongLines += open.length;
    for (const l of extra) problems.push(`${l.cut_off ? 'cut-off line listed' : 'extra line'}: ${l.brand} ${l.name}`);
    if (r.error) continue;
    const raw = JSON.stringify(r.json);
    const leaks = screen.traps.filter((t) => raw.includes(t));
    total.leaks += leaks.length;
    out('order', { id: screen.id, s: Math.round(r.ms / 1000), usage: r.usage, usd: r.usd, leaks: leaks.length, problems });
  }
  const good = results.filter((r) => !r.error);
  out('order-total', { pictures: pictures.length, ...total, usdPerPicture: mean(good.map((r) => r.usd)), seconds: mean(good.map((r) => r.ms)) / 1000 });
}

await { cost: runCost, outfit: runOutfit, order: runOrder }[mode]();
