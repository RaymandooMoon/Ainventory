import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  areColorFamiliesCompatible,
  classifyColorFamily,
  classifyColorFromHex,
  ensureColorInSearchSeed,
  matchesGarmentSearchQuery,
} from '../../src/shared/garmentColorSearch.js';
import {
  buildCompositeLookParts,
  computeVtonHashes,
  normalizeVtonProfile,
  resolveGarmentNeckline,
} from '../../server/vtonService.js';
import {
  ensureCbtFeedbackTable,
  getCbtDailyHealthStats,
} from '../../server/cbtFeedbackService.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function createSqliteAsyncAdapter() {
  const raw = new DatabaseSync(':memory:');
  return {
    dialect: 'sqlite',
    async exec(sql: string) {
      raw.exec(sql);
    },
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        async get(...params: SQLInputValue[]) {
          return stmt.get(...params);
        },
        async all(...params: SQLInputValue[]) {
          return stmt.all(...params);
        },
        async run(...params: SQLInputValue[]) {
          return stmt.run(...params);
        },
      };
    },
    close() {
      raw.close();
    },
  };
}

test('CBT #20: color-aware garment search matches black turtleneck and excludes white garments', () => {
  const blackTurtleneck = {
    id: 101,
    name: '캐시미어 터틀넥 니트',
    name_en: 'Cashmere Turtleneck Knit',
    brand: 'Uniqlo',
    color_name: '블랙',
    color_hex: '#161618',
    category: 'top',
    subcategory: 'knit',
    fabric: 'cashmere',
  };
  const whiteTurtleneckWithBlackLogo = {
    id: 102,
    name: '화이트 블랙로고 목폴라 니트',
    name_en: 'White Turtleneck with Black Logo',
    brand: 'Givenchy',
    color_name: '화이트',
    color_hex: '#F6F6F4',
    category: 'top',
    subcategory: 'knit',
    fabric: 'wool',
  };
  const blackCrewTee = {
    id: 103,
    name: '블랙 라운드넥 반팔 티셔츠',
    name_en: 'Black Crew-Neck T-Shirt',
    brand: 'COS',
    color_name: '블랙',
    color_hex: '#18181A',
    category: 'top',
    subcategory: 'tshirt',
    fabric: 'cotton',
  };

  assert.equal(matchesGarmentSearchQuery(blackTurtleneck, '검은색 목폴라'), true);
  assert.equal(matchesGarmentSearchQuery(blackTurtleneck, 'black turtleneck'), true);
  assert.equal(
    matchesGarmentSearchQuery(whiteTurtleneckWithBlackLogo, '검은색 목폴라'),
    false,
    'White garment mentioning black logo must NEVER match a black turtleneck search'
  );
  assert.equal(
    matchesGarmentSearchQuery(whiteTurtleneckWithBlackLogo, '블랙 목폴라'),
    false
  );
  assert.equal(
    matchesGarmentSearchQuery(whiteTurtleneckWithBlackLogo, '흰색 목폴라'),
    true
  );
  assert.equal(matchesGarmentSearchQuery(blackCrewTee, '검은색 목폴라'), false);
  assert.equal(matchesGarmentSearchQuery(blackCrewTee, '검은색 반팔'), true);
});

test('CBT #20: color family classification, compatibility guard, and search seed color enrichment', () => {
  assert.equal(classifyColorFromHex('#141416'), 'black');
  assert.equal(classifyColorFromHex('#F8F8F6'), 'white');
  assert.equal(classifyColorFromHex('#1E2A4A'), 'navy');
  assert.equal(classifyColorFamily('오프화이트', '#F4F1EA'), 'white');
  assert.equal(classifyColorFamily('검정', '#181818'), 'black');
  assert.equal(classifyColorFamily('차콜', '#3A3B3F'), 'gray');

  assert.equal(areColorFamiliesCompatible('black', 'white'), false);
  assert.equal(areColorFamiliesCompatible('white', 'black'), false);
  assert.equal(areColorFamiliesCompatible('black', 'black'), true);
  assert.equal(
    areColorFamiliesCompatible('black', 'gray', { candidateText: '차콜 블랙 터틀넥' }),
    true
  );
  assert.equal(areColorFamiliesCompatible('navy', 'blue'), true);

  assert.equal(
    ensureColorInSearchSeed('Uniqlo 450514 turtleneck', '블랙'),
    'Uniqlo 450514 turtleneck Black'
  );
  assert.equal(
    ensureColorInSearchSeed('유니클로 450514 목폴라', '블랙'),
    '유니클로 450514 목폴라 블랙'
  );
  assert.equal(
    ensureColorInSearchSeed('Uniqlo 450514 Black turtleneck', '블랙'),
    'Uniqlo 450514 Black turtleneck'
  );
});

test('CBT #22: resolveGarmentNeckline, VTON hash invalidation, and unified neckline + logo directives', () => {
  assert.equal(
    resolveGarmentNeckline({ name: '화이트 라운드넥 반팔 티셔츠', subcategory: 'tshirt' }, 'top'),
    'crew'
  );
  assert.equal(
    resolveGarmentNeckline({ name: '네이비 브이넥 니트', subcategory: 'knit' }, 'top'),
    'v_neck'
  );
  assert.equal(
    resolveGarmentNeckline({ name: '검은색 목폴라', subcategory: 'knit' }, 'top'),
    'turtle'
  );
  assert.equal(
    resolveGarmentNeckline(
      { name: 'Minimal Cotton Tee', garmentDetails: { neckline: 'round_neck' } },
      'top'
    ),
    'crew'
  );

  const profile = normalizeVtonProfile({ gender: 'male', viewAngleDeg: 0 });
  const crewSlot = {
    slot: 'top',
    id: 501,
    category: 'top',
    subcategory: 'tshirt',
    name: '화이트 라운드넥 티셔츠',
    colorName: '화이트',
    colorHex: '#F5F5F3',
    fabric: 'cotton',
    formality: 'casual',
    garmentDetails: { neckline: 'crew' },
    packshot: { mimeType: 'image/jpeg', base64Data: 'AAAA' },
    imageDigest: 'img-crew',
  };
  const vNeckSlot = {
    ...crewSlot,
    garmentDetails: { neckline: 'v_neck' },
  };
  const blazerSlot = {
    slot: 'outer',
    id: 502,
    category: 'outer',
    subcategory: 'blazer',
    name: '블랙 울 블레이저',
    colorName: '블랙',
    colorHex: '#18181A',
    fabric: 'wool',
    formality: 'smart',
    garmentDetails: {},
    packshot: { mimeType: 'image/jpeg', base64Data: 'BBBB' },
    imageDigest: 'img-blazer',
  };

  const crewHash = computeVtonHashes(profile, { top: crewSlot });
  const vNeckHash = computeVtonHashes(profile, { top: vNeckSlot });
  assert.notEqual(
    crewHash.comboHash,
    vNeckHash.comboHash,
    'comboHash must change when neckline metadata changes'
  );

  const parts = buildCompositeLookParts(profile, { top: crewSlot, outer: blazerSlot });
  const promptText = parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('\n');

  assert.ok(
    promptText.includes('INNER TOP NECKLINE PRESERVATION'),
    'must include inner top neckline preservation under open blazer'
  );
  assert.ok(
    promptText.includes('NEVER morph a round crew-neck into a V-neck'),
    'must forbid morphing round crew-neck into V-neck'
  );
  assert.ok(
    promptText.includes('GARMENT LOGO, EMBLEM & PRINT FIDELITY LOCK'),
    'must keep CBT #21 brand logo fidelity lock intact alongside CBT #22 neckline lock'
  );
  assert.ok(
    promptText.includes('Preserve all garment logos, brand wordmarks, emblems, embroidery'),
    'packshot directive must preserve both neckline and authentic garment logos'
  );
});

test('CBT #23: studio cutout preserves authentic garment logos and ItemDetailSheet persists original-photo re-refinement', () => {
  const visionSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'server/garmentVisionService.js'),
    'utf8'
  );
  assert.ok(
    visionSrc.includes('LOGO, EMBLEM & PRINT PRESERVATION LOCK'),
    'generateStudioCutoutImage must instruct Gemini to preserve existing garment logos'
  );
  assert.ok(
    visionSrc.includes('color_mismatch: true'),
    'lookupOfficialGarmentOnWeb must reject contradictory colorway matches'
  );

  const itemDetailSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/ItemDetailSheet.jsx'),
    'utf8'
  );
  assert.ok(
    itemDetailSrc.includes('garment.original_front_url || garment.image_url'),
    'ItemDetailSheet re-refine must prefer saved original_front_url over already-refined image_url'
  );
  assert.ok(
    itemDetailSrc.includes('loadGarmentSourceAsDataUrl'),
    'ItemDetailSheet re-refine must convert stored image URL to base64 data URL before POST /garments/studio-cutout'
  );
  assert.ok(
    itemDetailSrc.includes('keyStudioWhiteCutout'),
    'ItemDetailSheet re-refine must key studio white background into transparent cutout'
  );
  assert.ok(
    itemDetailSrc.includes("method: 'PATCH'") && itemDetailSrc.includes('image_data: keyed.cutoutDataUrl'),
    'ItemDetailSheet re-refine must persist cutout via PATCH /garments/:id'
  );
});

test('Morning Briefing Health Stats: deployed & dismissed critical CBT reports are excluded from openCritical', async () => {
  const db = createSqliteAsyncAdapter();
  try {
    await ensureCbtFeedbackTable(db);
    const now = new Date().toISOString();
    const insertSql = `
      INSERT INTO cbt_feedback_reports (category, severity, message, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `;
    await db.prepare(insertSql).run('crash', 'p0_crash', 'CBT #12 deployed crash', 'deployed', now, now);
    await db.prepare(insertSql).run('crash', 'p0_crash', 'CBT #16 deployed crash', 'deployed', now, now);
    await db.prepare(insertSql).run('bug', 'high', 'dismissed high bug', 'dismissed', now, now);
    await db.prepare(insertSql).run('bug', 'high', 'resolved high bug', 'resolved', now, now);
    await db.prepare(insertSql).run('bug', 'high', 'still open high bug', 'pr_opened', now, now);
    await db.prepare(insertSql).run('bug', 'normal', 'open normal bug', 'new', now, now);

    const stats = await getCbtDailyHealthStats(db);
    assert.equal(
      stats.openCritical,
      1,
      'Only the single non-terminal high/p0_crash report (pr_opened) should count toward openCritical'
    );
  } finally {
    db.close();
  }
});
