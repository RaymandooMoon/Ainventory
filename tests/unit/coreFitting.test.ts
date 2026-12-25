import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { repairSingleVtonAngle } from '../../src/services/vton2d/angleRepair.ts';
import { computeOutfitComboId, normalizeGenderNeutralProfile } from '../../src/services/vton2d/profile.ts';
import {
  buildAiVtonCacheKey,
  clearAllCachedAiVtonSlices,
  peekMemoryAiVtonSlice,
  persistAiVtonSlices,
  readCachedAiVtonSlice,
} from '../../src/services/vton2d/sliceCache.ts';
import { TINY_PNG_DATA_URL, withFixedNow } from '../helpers/coreApi.ts';
import type { SynthesizeVtonResult } from '../helpers/coreFitting.ts';
import {
  ALL_ANGLES,
  HOUR_24_MS,
  TINY_PNG_BASE64,
  createDeferred,
  installFakeIndexedDb,
  jsonResponse,
  makeSha256CacheKey,
  makeVtonSlice,
  unlinkVtonDiskFiles,
  waitUntil,
  withMockFetch,
} from '../helpers/coreFitting.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-core-fitting-unit-'));
const CLEARED_ENV = [
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_GENAI_API_KEY',
  'VERTEX_AI_ENDPOINT',
  'VERTEX_AI_PROJECT',
  'GOOGLE_CLOUD_PROJECT',
  'VERTEX_AI_ACCESS_TOKEN',
  'VERTEX_AI_API_KEY',
  'GEMINI_VTON_MODEL',
  'VTON_LOCAL_CACHE_TTL_MS',
  'VTON_ALLOW_MOCK_SAMPLE',
  'VTON_CACHE_DIR',
] as const;
const savedEnv = new Map<string, string | undefined>();
for (const key of CLEARED_ENV) {
  savedEnv.set(key, process.env[key]);
  delete process.env[key];
}
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'core-fitting.db');
process.env.VTON_CACHE_DIR = path.join(tmpDir, 'vton-cache');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';

const [dbMod, geminiMod, consentMod, cacheMod, constantsMod, profileMod, synthMod] =
  await Promise.all([
    import('../../server/db.js'),
    import('../../server/geminiClient.js'),
    import('../../server/aiProcessingConsent.js'),
    import('../../server/vton/cache.js'),
    import('../../server/vton/constants.js'),
    import('../../server/vton/profile.js'),
    import('../../server/vton/synthesize.js'),
  ]);

const FAKE_KEY = 'fake-vton-key-core-unit';
const BASE_SLOTS = {
  top: { slot: 'top', id: 1, name: '옥스퍼드 셔츠', category: 'top', subcategory: 'shirt', colorName: '화이트', colorHex: '#F5F5F5', fabric: 'cotton', formality: 'smart', imageDigest: 'd1' },
  bottom: { slot: 'bottom', id: 2, name: '슬랙스', category: 'bottom', subcategory: 'trousers', colorName: '네이비', colorHex: '#1F2A44', fabric: 'wool', formality: 'smart', imageDigest: 'd2' },
  shoes: { slot: 'shoes', id: 3, name: '로퍼', category: 'shoes', subcategory: 'loafer', colorName: '블랙', colorHex: '#181818', fabric: 'leather', formality: 'smart', imageDigest: 'd3' },
};
const SYNTH_SLOTS = {
  top: { id: 1, name: '옥스퍼드 셔츠', category: 'top', subcategory: 'shirt', colorName: '화이트', colorHex: '#F5F5F5', imageUrl: TINY_PNG_DATA_URL },
};
const GEMINI_IMG_REPLY = {
  candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_BASE64 } }] } }],
};

async function withGeminiMock<T>(
  apiKey: string | null,
  generateContent: ((req: Record<string, any>) => Promise<Record<string, any>>) | null,
  fn: () => Promise<T>
): Promise<T> {
  const prev = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  let client: { models: { generateContent: unknown } } | null = null;
  let original: unknown = null;
  if (apiKey) {
    process.env.GEMINI_API_KEY = apiKey;
    client = geminiMod.getServerGeminiClient(apiKey) as { models: { generateContent: unknown } } | null;
    if (client && generateContent) {
      original = client.models.generateContent;
      client.models.generateContent = generateContent;
    }
  }
  try {
    return await fn();
  } finally {
    if (client && original !== null) client.models.generateContent = original;
    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  }
}

describe('core fitting unit flows', () => {
  before(async () => {
    await dbMod.initDb();
  });

  after(() => {
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('14. computeVtonHashes is slot-order invariant and changes for body, tuck, weather, angle, portrait, and anchor', () => {
    const baseProfile = profileMod.normalizeVtonProfile({ heightCm: 172, weightKg: 64, skinToneHex: '#DFBA9B', turnaroundSheet: false, viewAngleDeg: 0, topTuckMode: 'auto' });
    const base = cacheMod.computeVtonHashes(baseProfile, BASE_SLOTS);
    const reordered = cacheMod.computeVtonHashes(baseProfile, { shoes: BASE_SLOTS.shoes, bottom: BASE_SLOTS.bottom, top: BASE_SLOTS.top });
    assert.deepEqual(reordered, base);

    const cases: Array<{ name: string; profile: Record<string, unknown>; slots?: Record<string, any>; baseDiff: boolean; comboDiff: boolean }> = [
      { name: 'body height', profile: { heightCm: 180 }, baseDiff: true, comboDiff: true },
      { name: 'body weight', profile: { weightKg: 78 }, baseDiff: true, comboDiff: true },
      { name: 'body shape', profile: { bodyShape: 'muscular' }, baseDiff: true, comboDiff: true },
      { name: 'body handedness', profile: { dominantHand: 'left' }, baseDiff: true, comboDiff: true },
      { name: 'tuck_out', profile: { topTuckMode: 'tuck_out' }, baseDiff: true, comboDiff: true },
      { name: 'tuck_in', profile: { topTuckMode: 'tuck_in' }, baseDiff: true, comboDiff: true },
      { name: 'tuck ineligible (no bottom)', profile: { topTuckMode: 'tuck_in' }, slots: { top: BASE_SLOTS.top }, baseDiff: false, comboDiff: false },
      { name: 'tuck ineligible (sagging)', profile: { topTuckMode: 'tuck_in', saggingFit: true }, baseDiff: false, comboDiff: false },
      { name: 'weather rain', profile: { weatherMood: profileMod.normalizeWeatherMood('rain') }, baseDiff: true, comboDiff: true },
      { name: 'angle 45 single', profile: { viewAngleDeg: 45 }, baseDiff: true, comboDiff: true },
      { name: 'portrait hash', profile: { portraitHash: 'p_hash_01' }, baseDiff: true, comboDiff: true },
      { name: 'anchor hash', profile: { masterAnchorHash: 'a_hash_01' }, baseDiff: false, comboDiff: true },
    ];
    for (const tc of cases) {
      const refSlots = tc.slots ?? BASE_SLOTS;
      const ref = tc.slots || tc.profile.saggingFit
        ? cacheMod.computeVtonHashes({ ...baseProfile, ...(tc.profile.saggingFit ? { saggingFit: true } : {}) }, refSlots)
        : base;
      const got = cacheMod.computeVtonHashes({ ...baseProfile, ...tc.profile }, refSlots);
      assert.equal(got.baseHash !== ref.baseHash, tc.baseDiff, `${tc.name}.baseHash`);
      assert.equal(got.comboHash !== ref.comboHash, tc.comboDiff, `${tc.name}.comboHash`);
    }

    const sheet4x2A = cacheMod.computeVtonHashes({ ...baseProfile, turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2', viewAngleDeg: 0 }, BASE_SLOTS);
    const sheet4x2B = cacheMod.computeVtonHashes({ ...baseProfile, turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2', viewAngleDeg: 90 }, BASE_SLOTS);
    const sheet3x2 = cacheMod.computeVtonHashes({ ...baseProfile, turnaroundSheet: true, turnaroundLayout: 'turnaround_3x2', viewAngleDeg: 0 }, BASE_SLOTS);
    assert.deepEqual(sheet4x2A, sheet4x2B);
    assert.notEqual(sheet4x2A.comboHash, sheet3x2.comboHash);
    assert.notEqual(
      cacheMod.computeVtonHashes({ ...baseProfile, topTuckMode: 'tuck_in' }, BASE_SLOTS).comboHash,
      cacheMod.computeVtonHashes({ ...baseProfile, topTuckMode: 'tuck_out' }, BASE_SLOTS).comboHash
    );
    assert.match(cacheMod.computeVtonHashes(baseProfile).comboHash, /^[0-9a-f]{64}$/);
  });

  it('15. browser sliceCache separates key dimensions and enforces L1=36 LRU and L2=360 cap', async () => {
    const idb = installFakeIndexedDb();
    try {
      await clearAllCachedAiVtonSlices();
      const base = { avatarConfigHash: 'av1', outfitComboId: 'out1', styleMode: 'photorealistic' as const, angleDeg: 0 as const, effectiveWeather: 'clear' as const };
      const baseKey = buildAiVtonCacheKey(base);
      const keyCases: Array<[string, Parameters<typeof buildAiVtonCacheKey>[0], boolean]> = [
        ['weather', { ...base, effectiveWeather: 'rain' }, true],
        ['raw weather', { ...base, effectiveWeather: null, weather: 'snow' }, true],
        ['outfit', { ...base, outfitComboId: 'out2' }, true],
        ['angle 45', { ...base, angleDeg: 45 }, true],
        ['angle 360 wraps to 0', { ...base, angleDeg: 360 }, false],
        ['angle -45 wraps to 315', { ...base, angleDeg: -45 }, true],
        ['angle NaN falls back to 0', { ...base, angleDeg: Number.NaN }, false],
        ['avatar', { ...base, avatarConfigHash: 'av2' }, true],
        ['style', { ...base, styleMode: 'stylized_isometric' }, true],
      ];
      for (const [name, params, shouldDiffer] of keyCases) {
        assert.equal(buildAiVtonCacheKey(params) !== baseKey, shouldDiffer, name);
      }

      assert.equal(await persistAiVtonSlices([]), null);
      assert.equal(await persistAiVtonSlices([makeVtonSlice({ cacheKey: 'wrong-owner' })], { expectedOwnerId: 'member_9' }), null);

      const l1Params = (i: number) => ({ avatarConfigHash: 'l1', outfitComboId: `o${i}`, styleMode: 'photorealistic' as const, angleDeg: 0 as const, effectiveWeather: 'clear' as const });
      for (let i = 0; i < 36; i += 1) {
        await persistAiVtonSlices([makeVtonSlice({ ...l1Params(i), cacheKey: buildAiVtonCacheKey(l1Params(i)), updatedAt: i + 1 })]);
      }
      assert.ok(peekMemoryAiVtonSlice(l1Params(0))); // refresh entry 0 so entry 1 is oldest used
      await persistAiVtonSlices([makeVtonSlice({ ...l1Params(36), cacheKey: buildAiVtonCacheKey(l1Params(36)), updatedAt: 37 })]);
      assert.ok(peekMemoryAiVtonSlice(l1Params(0)));
      assert.equal(peekMemoryAiVtonSlice(l1Params(1)), null);
      assert.ok(peekMemoryAiVtonSlice(l1Params(36)));

      await clearAllCachedAiVtonSlices();
      const l2Batch = Array.from({ length: 360 }, (_, i) =>
        makeVtonSlice({ outfitComboId: `l2_${i}`, cacheKey: `k_${i}`, updatedAt: i + 1 })
      );
      await persistAiVtonSlices(l2Batch);
      assert.equal(idb.getKeys().length, 360);
      await persistAiVtonSlices([makeVtonSlice({ outfitComboId: 'l2_360', cacheKey: 'k_360', updatedAt: 361 })]);
      assert.equal(idb.getKeys().length, 360);
      assert.equal(idb.getRecord('k_0'), undefined);
      assert.ok(idb.getRecord('k_1'));
      assert.ok(idb.getRecord('k_360'));
    } finally {
      await clearAllCachedAiVtonSlices();
      idb.restore();
    }
  });

  it('17. server cache enforces 24h TTL edge, 32 RAM LRU, and 120 disk sweep cap', async () => {
    const keys: string[] = [];
    const edgeMarginMs = 5_000;
    const realNow = Math.floor(Date.now() / 1000) * 1000;
    const hitKey = makeSha256CacheKey('combo', 'ttl-hit');
    const expKey = makeSha256CacheKey('combo', 'ttl-exp');
    const hitTime = realNow - HOUR_24_MS + edgeMarginMs;
    const expTime = realNow - HOUR_24_MS - edgeMarginMs;
    keys.push(hitKey, expKey);
    const sweepDir = fs.mkdtempSync(path.join(tmpDir, 'sweep-'));

    try {
      await withFixedNow(hitTime, async () => {
        cacheMod.setCacheEntry(hitKey, { kind: 'combo', model: 'm', dataUrl: TINY_PNG_DATA_URL });
      });
      await withFixedNow(expTime, async () => {
        cacheMod.setCacheEntry(expKey, { kind: 'combo', model: 'm', dataUrl: TINY_PNG_DATA_URL });
      });
      fs.utimesSync(path.join(constantsMod.VTON_CACHE_DIR, `${hitKey}.json`), new Date(hitTime), new Date(hitTime));
      fs.utimesSync(path.join(constantsMod.VTON_CACHE_DIR, `${expKey}.json`), new Date(expTime), new Date(expTime));
      await withFixedNow(realNow, async () => {
        assert.ok(await cacheMod.getCacheEntryAsync(hitKey));
        assert.equal(await cacheMod.getCacheEntryAsync(expKey), null);
        assert.equal(await cacheMod.getCacheEntryAsync('../invalid'), null);
      });

      const ramKeys = Array.from({ length: 33 }, (_, i) => makeSha256CacheKey('base', `ram-${i}`));
      keys.push(...ramKeys);
      for (let i = 0; i < 32; i += 1) {
        cacheMod.setCacheEntry(ramKeys[i], { kind: 'base', model: 'm', dataUrl: TINY_PNG_DATA_URL });
      }
      unlinkVtonDiskFiles(constantsMod.VTON_CACHE_DIR, ramKeys.slice(0, 32));
      assert.ok(await cacheMod.getCacheEntryAsync(ramKeys[0])); // touch entry 0 so entry 1 is oldest used
      cacheMod.setCacheEntry(ramKeys[32], { kind: 'base', model: 'm', dataUrl: TINY_PNG_DATA_URL });
      unlinkVtonDiskFiles(constantsMod.VTON_CACHE_DIR, [ramKeys[32]]);
      assert.ok(await cacheMod.getCacheEntryAsync(ramKeys[0]));
      assert.equal(await cacheMod.getCacheEntryAsync(ramKeys[1]), null);
      assert.ok(await cacheMod.getCacheEntryAsync(ramKeys[32]));

      const t0 = realNow - 150_000;
      const diskKeys = Array.from({ length: 120 }, (_, i) => makeSha256CacheKey('combo', `disk-${i}`));
      for (let i = 0; i < 120; i += 1) {
        const mtimeMs = t0 + i * 1_000;
        const fp = path.join(sweepDir, `${diskKeys[i]}.json`);
        fs.writeFileSync(fp, JSON.stringify({ dataUrl: TINY_PNG_DATA_URL, createdAt: mtimeMs }), 'utf8');
        fs.utimesSync(fp, new Date(mtimeMs), new Date(mtimeMs));
      }
      assert.deepEqual(
        cacheMod.sweepLocalVtonDiskCache({ cacheDir: sweepDir, ttlMs: HOUR_24_MS, nowMs: t0 + HOUR_24_MS - edgeMarginMs }),
        { removedExpired: 0, removedOverflow: 0, remaining: 120 }
      );
      const extraKey = makeSha256CacheKey('combo', 'disk-120');
      const extraPath = path.join(sweepDir, `${extraKey}.json`);
      const extraMtimeMs = t0 + 120_000;
      fs.writeFileSync(extraPath, JSON.stringify({ dataUrl: TINY_PNG_DATA_URL, createdAt: extraMtimeMs }), 'utf8');
      fs.utimesSync(extraPath, new Date(extraMtimeMs), new Date(extraMtimeMs));
      assert.deepEqual(
        cacheMod.sweepLocalVtonDiskCache({ cacheDir: sweepDir, ttlMs: HOUR_24_MS, nowMs: extraMtimeMs + 1_000 }),
        { removedExpired: 0, removedOverflow: 1, remaining: 120 }
      );
      assert.equal(fs.existsSync(path.join(sweepDir, `${diskKeys[0]}.json`)), false);
      assert.equal(fs.existsSync(extraPath), true);
      assert.equal(
        cacheMod.sweepLocalVtonDiskCache({ cacheDir: sweepDir, ttlMs: HOUR_24_MS, nowMs: extraMtimeMs + HOUR_24_MS + edgeMarginMs }).removedExpired,
        120
      );
    } finally {
      for (const k of keys) cacheMod.invalidateVtonCacheEntry(k);
      fs.rmSync(sweepDir, { recursive: true, force: true });
    }
  });

  it.todo("17. never serves another member's cached result with the same hash (see CHANGES2.md Looks wrong)");

  it('18. synthesizeVtonLook returns flatlay-fallback with reason when no picture is produced, and rethrows 428 consent separately', async () => {
    const cases: Array<{
      name: string;
      apiKey: string | null;
      params: Record<string, unknown>;
      gen?: (req: Record<string, any>) => Promise<Record<string, any>>;
      reason: RegExp;
    }> = [
      { name: 'empty outfit', apiKey: FAKE_KEY, params: { slots: {}, includeBaseModel: false }, reason: /^empty_outfit$/ },
      { name: 'sample guest', apiKey: FAKE_KEY, params: { slots: SYNTH_SLOTS, isSampleGuest: true, isAuthenticated: false }, reason: /^auth_required_for_vton$/ },
      { name: 'missing API key', apiKey: null, params: { slots: SYNTH_SLOTS, userId: 1 }, reason: /^gemini_api_key_not_configured$/ },
      {
        name: 'text-only STOP',
        apiKey: FAKE_KEY,
        params: { slots: SYNTH_SLOTS, userId: 1, forceRefresh: true, skipCacheWrite: true },
        gen: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'no image' }] } }] }),
        reason: /^gemini_empty_image_stop$/,
      },
      {
        name: 'network failure',
        apiKey: FAKE_KEY,
        params: { slots: SYNTH_SLOTS, userId: 1, forceRefresh: true, skipCacheWrite: true },
        gen: async () => { throw new Error('socket hang up'); },
        reason: /^gemini_network_error$/,
      },
      {
        name: 'base-only failure',
        apiKey: FAKE_KEY,
        params: { slots: {}, includeBaseModel: true, userId: 1, forceRefresh: true, skipCacheWrite: true },
        gen: async () => { throw Object.assign(new Error('denied'), { status: 401 }); },
        reason: /^gemini_http_401$/,
      },
    ];
    for (const tc of cases) {
      await withGeminiMock(tc.apiKey, tc.gen ?? null, async () => {
        const res = (await synthMod.synthesizeVtonLook(tc.params)) as SynthesizeVtonResult;
        assert.equal(res.ok, true, tc.name);
        assert.equal(res.provider, 'flatlay-fallback', tc.name);
        assert.equal(res.geminiUsed, false, tc.name);
        assert.equal(res.compositeImageUrl, null, tc.name);
        assert.match(String(res.fallbackReason), tc.reason, tc.name);
      });
    }

    let consentGeminiCalls = 0;
    await withGeminiMock(FAKE_KEY, async () => {
      consentGeminiCalls += 1;
      return GEMINI_IMG_REPLY;
    }, async () => {
      await assert.rejects(
        () => synthMod.synthesizeVtonLook({
          slots: SYNTH_SLOTS,
          userId: 1,
          forceRefresh: true,
          skipCacheWrite: true,
          assertLiveConsent: async () => { throw consentMod.createAiConsentRequiredError(); },
        }),
        (err: Error & { status?: number; code?: string }) =>
          err.status === 428 && err.code === 'AI_CONSENT_REQUIRED'
      );
      assert.equal(consentGeminiCalls, 0);
    });
  });

  it('19. coalesces concurrent identical requests per member, keeps forceRefresh apart, and frees lock after failure', async () => {
    const gate = createDeferred<void>();
    let calls = 0;
    await withGeminiMock(FAKE_KEY, async () => {
      calls += 1;
      await gate.promise;
      return GEMINI_IMG_REPLY;
    }, async () => {
      const req = { slots: SYNTH_SLOTS, userId: 101, skipCacheWrite: true };
      const p1 = synthMod.synthesizeVtonLook(req);
      await waitUntil(() => calls === 1);
      const p2 = synthMod.synthesizeVtonLook(req);
      const pOtherMember = synthMod.synthesizeVtonLook({ ...req, userId: 102 });
      const pForced = synthMod.synthesizeVtonLook({ ...req, forceRefresh: true });
      await waitUntil(() => calls === 3);
      gate.resolve();
      const results = await Promise.all([p1, p2, pOtherMember, pForced]);
      assert.equal(calls, 3);
      for (const r of results) assert.equal((r as SynthesizeVtonResult).provider, 'gemini-vton');
    });

    let attempt = 0;
    await withGeminiMock(FAKE_KEY, async () => {
      attempt += 1;
      if (attempt === 1) throw Object.assign(new Error('auth'), { status: 401 });
      return GEMINI_IMG_REPLY;
    }, async () => {
      const first = (await synthMod.synthesizeVtonLook({ slots: SYNTH_SLOTS, userId: 103, skipCacheWrite: true })) as SynthesizeVtonResult;
      assert.equal(first.provider, 'flatlay-fallback');
      assert.equal(first.fallbackReason, 'gemini_http_401');
      const second = (await synthMod.synthesizeVtonLook({ slots: SYNTH_SLOTS, userId: 103, skipCacheWrite: true })) as SynthesizeVtonResult;
      assert.equal(attempt, 2);
      assert.equal(second.provider, 'gemini-vton');
      assert.equal(second.geminiUsed, true);
    });
  });

  it('22. repairSingleVtonAngle requests one angle, keeps other cached angles, and never makes a second paid try', async () => {
    const idb = installFakeIndexedDb();
    try {
      await clearAllCachedAiVtonSlices();
      const req = { slots: SYNTH_SLOTS, styleMode: 'photorealistic' as const, weather: { effectiveWeather: 'clear', mood: 'clear' } };
      const profile = normalizeGenderNeutralProfile(req);
      const { outfitComboId } = computeOutfitComboId(req.slots, profile.dominantHand);
      const seedUrl = (angle: number) => `data:image/png;base64,ANGLE${angle}`;
      await persistAiVtonSlices(
        ALL_ANGLES.map((angleDeg) =>
          makeVtonSlice({
            cacheKey: buildAiVtonCacheKey({ avatarConfigHash: profile.avatarConfigHash, outfitComboId, styleMode: 'photorealistic', effectiveWeather: 'clear', angleDeg }),
            avatarConfigHash: profile.avatarConfigHash,
            outfitComboId,
            angleDeg,
            imageUrl: seedUrl(angleDeg),
          })
        )
      );

      let synthCalls = 0;
      let lastBody: Record<string, any> = {};
      let mode: 'ok' | 'http500' | 'fallback' = 'ok';
      await withMockFetch(async (url, init) => {
        if (url.includes('/profile/config')) return jsonResponse({ ok: true, config: { profileKey: 'default', handedness: 'right', hasStoredRecord: false } });
        synthCalls += 1;
        lastBody = JSON.parse(String(init?.body || '{}'));
        if (mode === 'http500') return jsonResponse({ error: 'boom' }, 500);
        if (mode === 'fallback') return jsonResponse({ ok: true, provider: 'flatlay-fallback', geminiUsed: false, fallbackReason: 'gemini_timeout', compositeImageUrl: null });
        return jsonResponse({ ok: true, provider: 'gemini-vton', geminiUsed: true, model: 'gemini-nano-banana-3', nativeAlpha: true, compositeImageUrl: TINY_PNG_DATA_URL });
      }, async () => {
        assert.equal((await repairSingleVtonAngle({ ...req, slots: {} }, 90, null)).reason, 'empty_outfit');
        assert.equal(synthCalls, 0);

        const ok = await repairSingleVtonAngle(req, 90, TINY_PNG_DATA_URL, 'h'.repeat(400));
        assert.equal(ok.ok, true);
        assert.equal(ok.angleDeg, 90);
        assert.equal(synthCalls, 1);
        assert.equal(lastBody.viewAngleDeg, 90);
        assert.equal(lastBody.turnaroundSheet, false);
        assert.equal(lastBody.skipVisionQc, true);
        assert.equal(lastBody.forceRefresh, true);
        assert.equal(lastBody.masterAnchorDataUrl, TINY_PNG_DATA_URL);
        assert.equal(lastBody.correctionHint.length, 360);

        for (const a of ALL_ANGLES) {
          const hit = await readCachedAiVtonSlice({ avatarConfigHash: profile.avatarConfigHash, outfitComboId, styleMode: 'photorealistic', effectiveWeather: 'clear', angleDeg: a });
          assert.equal(hit?.slice.imageUrl, a === 90 ? TINY_PNG_DATA_URL : seedUrl(a), `angle ${a}`);
        }

        mode = 'fallback';
        const fb = await repairSingleVtonAngle(req, 135, TINY_PNG_DATA_URL, '   ');
        assert.equal(fb.ok, false);
        assert.equal(fb.reason, 'gemini_timeout');
        assert.equal(synthCalls, 2);
        assert.equal('correctionHint' in lastBody, false);

        mode = 'http500';
        const errRes = await repairSingleVtonAngle(req, 135, TINY_PNG_DATA_URL);
        assert.equal(errRes.ok, false);
        assert.equal(synthCalls, 3);
        const kept135 = await readCachedAiVtonSlice({ avatarConfigHash: profile.avatarConfigHash, outfitComboId, styleMode: 'photorealistic', effectiveWeather: 'clear', angleDeg: 135 });
        assert.equal(kept135?.slice.imageUrl, seedUrl(135));
      });
    } finally {
      await clearAllCachedAiVtonSlices();
      idb.restore();
    }
  });
});
