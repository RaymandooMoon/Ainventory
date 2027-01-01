import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  FACE_PHOTO_NOTICE,
  BOTTOM_STAGE_PILLS,
  BRAND_LOGO_ASSETS,
  PREVIEW_VERSION,
  resolveAppPreviewSrc,
  resolveDeviceSiteLang,
  SITE_COPY,
  copyrightYears,
  SITE_IR_DECK_HREF,
  SITE_META,
  SPECS_3D_PILLAR_LABELS,
  stageIdToViewId,
  STUDIO_GARMENT_ASSETS,
  STUDIO_POSE_TELEMETRY,
  viewIdToStageId,
  type AppPreviewScreenId,
  type SiteLang,
  type SiteTheme,
} from '../../src/site/siteContent.ts';

const HERO_TECH = {
  ko: 'Gemini · Google Cloud 기반',
  en: 'Built with Gemini on Google Cloud',
};

describe('ainvtry.com official site content & icon-first architecture contract', () => {
  it('aligns domain, contact email, founder identity, and stage/view mapping for startup verification', () => {
    assert.equal(SITE_META.domain, 'ainvtry.com');
    assert.equal(SITE_META.logoMark, 'iNVTRY');
    assert.equal(SITE_META.contactEmail, 'raymond@ainvtry.com');
    assert.ok(SITE_META.contactEmail.endsWith(`@${SITE_META.domain}`));
    assert.equal(SITE_META.founderName, 'Raymond Moon');

    assert.equal(BOTTOM_STAGE_PILLS.length, 4);
    assert.deepEqual(
      BOTTOM_STAGE_PILLS.map((pill) => pill.stageId),
      ['studio', 'architecture', 'specs', 'about']
    );
    for (const pill of BOTTOM_STAGE_PILLS) {
      assert.equal(stageIdToViewId(pill.stageId), pill.viewId);
      assert.equal(viewIdToStageId(pill.viewId), pill.stageId);
    }
    assert.equal(stageIdToViewId('hero'), 'home');
    assert.equal(viewIdToStageId('home'), 'hero');
  });

  it('ships all 16 theme/language-synced live app preview WebP assets plus brand and garment assets on disk', () => {
    const screens: readonly AppPreviewScreenId[] = ['outfits', 'closet', 'stats', 'profile'];
    const langs: readonly SiteLang[] = ['en', 'ko'];
    const themes: readonly SiteTheme[] = ['dark', 'light'];
    const publicDir = path.resolve(import.meta.dirname, '../../site/public');

    for (const screen of screens) {
      const prefix = screen === 'outfits' ? 'app-fitting-live' : `app-${screen}`;
      for (const lang of langs) {
        for (const theme of themes) {
          const src = resolveAppPreviewSrc(screen, lang, theme);
          assert.equal(src, `/assets/previews/${prefix}-${lang}-${theme}.webp?v=${PREVIEW_VERSION}`);
          const diskPath = path.join(publicDir, src.replace(/^\//, '').replace(/\?.*$/, ''));
          assert.ok(fs.existsSync(diskPath), `Missing preview asset on disk: ${diskPath}`);
        }
      }
    }

    for (const assetSrc of [
      ...Object.values(BRAND_LOGO_ASSETS),
      ...Object.values(STUDIO_GARMENT_ASSETS),
    ]) {
      const diskPath = path.join(publicDir, assetSrc.replace(/^\//, ''));
      assert.ok(fs.existsSync(diskPath), `Missing static site asset on disk: ${diskPath}`);
    }
  });

  it('ships all 6 minimal 3D clay comic journey WebP assets on disk', () => {
    const publicDir = path.resolve(import.meta.dirname, '../../site/public');
    for (const lang of ['en', 'ko'] as const) {
      assert.equal(SITE_COPY[lang].journey.cuts.length, 6);
      for (const cut of SITE_COPY[lang].journey.cuts) {
        assert.match(cut.imageSrc, /^\/assets\/journey\/clay-cut-0[1-6]-v1\.webp$/);
        const diskPath = path.join(publicDir, cut.imageSrc.replace(/^\//, ''));
        assert.ok(fs.existsSync(diskPath), `Missing clay journey asset on disk: ${diskPath}`);
      }
    }
  });

  it('ships lightweight 20-bone skinned studio-mannequin-v1.glb with all 6 sculpted meshes', () => {
    const glbPath = path.resolve(
      import.meta.dirname,
      '../../site/public/assets/models/studio-mannequin-v1.glb'
    );
    assert.ok(fs.existsSync(glbPath), `Missing Studio 3D mannequin GLB on disk: ${glbPath}`);
    const buf = fs.readFileSync(glbPath);
    assert.equal(buf.toString('utf8', 0, 4), 'glTF', 'Must be a valid binary glTF 2.0 container');
    assert.ok(buf.byteLength < 1024 * 1024, `Studio GLB must stay under 1 MB (got ${buf.byteLength})`);

    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen)) as {
      meshes: Array<{ name: string }>;
      skins: Array<{ name: string; joints: number[] }>;
    };
    const meshNames = gltf.meshes.map((m) => m.name);
    assert.deepEqual(meshNames, [
      'mannequin_body',
      'mannequin_hair',
      'garment_coat',
      'garment_knit',
      'garment_slacks',
      'garment_shoes',
    ]);
    assert.equal(gltf.skins.length, 1);
    assert.equal(gltf.skins[0].joints.length, 20);
  });

  it('provides complete bilingual EN/KO icon-first content, 6-cut clay journey, Google API x 3D theater, 6-tier Dev/Prod blueprint, and 4-line privacy defense', () => {
    for (const lang of ['en', 'ko'] as const) {
      const copy = SITE_COPY[lang];
      assert.ok(copy.hero.titleAccent.length > 0);
      assert.ok(copy.hero.marbleHint.length > 0);
      assert.ok(copy.nav.homeAria.length > 0);
      assert.ok(copy.nav.opacityLabel.length > 0);
      assert.ok(copy.tapHint.length > 0);

      // Studio icon-first features
      assert.equal(copy.appPreview.screens.length, 4);
      assert.equal(copy.capabilities.pillars.atelier.features.length, 4);
      assert.equal(copy.capabilities.pillars.intelligence.features.length, 4);

      // Architecture: 6-Tier System & Hardware Blueprint + Right Governance + 4-Line Privacy + 6 Google API x 3D
      assert.equal(copy.architecture.tiers.length, 6);
      assert.equal(copy.architecture.governance.length, 3);
      assert.equal(copy.architecture.privacyShields.length, 4);
      assert.equal(copy.architecture.mapsNodes.length, 6);
      assert.equal(copy.subtabs.archMaps, 'Google API × Three.js 3D');
      assert.equal(copy.subtabs.archLiveDemo, lang === 'ko' ? '라이브 데모' : 'Live Demo');
      assert.ok(
        copy.architecture.tiers.some((tier) => tier.highlight && tier.id === 'core'),
        'Core service tier must spotlight iNVTRY'
      );
      for (const tier of copy.architecture.tiers) {
        assert.ok(tier.nodes.length >= 1, `Tier ${tier.id} must have at least one node`);
        for (const node of tier.nodes) {
          assert.ok(node.devSpec.length > 0, `Node ${node.id} must define devSpec`);
          assert.ok(node.prodSpec.length > 0, `Node ${node.id} must define prodSpec`);
        }
      }

      // Specs & About narrative flow (01 User Journey -> 02 Mission & Roadmap -> 03 BM & Founder)
      assert.equal(copy.stack.heroKpis.length, 4);
      assert.equal(copy.stack.specs.length, 4);
      assert.equal(copy.stack.pillars3d.length, 6);
      assert.deepEqual(copy.stack.pillarLabels, [...SPECS_3D_PILLAR_LABELS]);
      assert.equal(copy.stack.cards.length, 6);
      assert.equal(copy.journey.cuts.length, 6);
      // One status vocabulary everywhere, and the same step never shows two different statuses
      const statusWords = lang === 'ko' ? ['작동 중', '베타', '예정'] : ['Working', 'Beta', 'Planned'];
      const statusByState = { live: statusWords[0], hybrid: statusWords[1], todo: statusWords[2] };
      for (const cut of copy.journey.cuts) {
        const step = copy.coreFeatures.steps.find((s) => s.id === cut.id);
        assert.equal(step?.status, cut.status, `[${lang}] ${cut.id}: features and journey must agree`);
        assert.equal(cut.statusLabel, statusByState[cut.status]);
        assert.equal(cut.shortStatusLabel, statusByState[cut.status]);
        assert.equal(step?.statusLabel, statusByState[cut.status]);
      }
      assert.ok(
        !/LIVE\+|TO-DO|\(LIVE\)/.test(JSON.stringify(copy)),
        `[${lang}] Status words must be ${statusWords.join(' / ')}`
      );
      assert.equal(copy.mission.commitments.length, 3);
      assert.equal(copy.mission.loopNodes.length, 5);
      assert.equal(copy.mission.exits.length, 2);
      assert.equal(copy.vision.milestones.length, 3);
      assert.equal(copy.vision.moats.length, 4);
      assert.equal(copy.vision.revenuePillars.length, 4);
      assert.equal(copy.painPoints.items.length, 6);
      assert.ok(copy.painPoints.bottleneckTitle.length > 0);
      assert.equal(copy.vision.businessModel.funnelSteps.length, 4);
      assert.equal(copy.vision.businessModel.costDefenses.length, 3);

      // Legal & Privacy compliance
      assert.ok(copy.legal.privacySections.length >= 4);
      assert.ok(copy.legal.termsSections.length >= 4);

      const serialized = JSON.stringify(copy);
      // Domain authenticity, Google APIs x Three.js, & TO-DO roadmap coverage
      assert.ok(serialized.includes('Weather API v1'), 'Must document Google Weather API v1');
      assert.ok(serialized.includes('Places API (New)'), 'Must document Google Places API (New)');
      assert.ok(serialized.includes('Street View'), 'Must spotlight Google Street View avatar staging');
      assert.ok(serialized.includes('Three.js 0.187'), 'Must spotlight Three.js 0.187 engine');
      assert.ok(serialized.includes('Google Calendar'), 'Must include Google Calendar TO-DO integration');
      assert.ok(serialized.includes('SNS'), 'Must include Instagram/SNS OOTD tagging TO-DO');
      assert.ok(
        lang === 'ko'
          ? serialized.includes('주변 세탁소 지도와 외부 세탁 서비스 링크 안내')
          : /nearby laundry map and links to outside laundry services/i.test(serialized),
        'Must state live nearby laundry map and outside laundry service links'
      );
      assert.ok(
        lang === 'ko'
          ? serialized.includes('방문수거') && serialized.includes('준비 완료 · 공개 전')
          : serialized.includes('pickup') && /built · not open yet/i.test(serialized),
        'Must mark in-app doorstep pickup as built but not open yet (demo only, PR #156)'
      );
      assert.ok(
        lang === 'ko' ? serialized.includes('모델명') : serialized.includes('model code'),
        'Must include tag/model-code web lookup TO-DO'
      );
      assert.ok(serialized.includes('L4 / A100'), 'Must contrast Prod GPU hardware spec');
      assert.ok(serialized.includes('OIDC'), 'Must highlight Stateless OIDC privacy defense');
      assert.ok(serialized.includes('CMEK'), 'Must highlight 3-Zone CMEK vault defense');
      assert.ok(
        lang === 'ko' ? serialized.includes('정품 인증') : serialized.includes('Authentic'),
        'Must expand resale concept to luxury/purchase-record verified authentic resale'
      );

      // 03 Core Features (IR Page 10 Fit · Care 6-step loop + IR Page 06 8-peer audit)
      assert.equal(copy.coreFeatures.steps.length, 6);
      assert.equal(copy.coreFeatures.kpis.length, 3);
      assert.equal(copy.coreFeatures.peers.length, 8);
      assert.equal(copy.coreFeatures.insights.length, 3);

      // Hygiene & anti-AI / anti-leak / anti-trademark / line-break safety guards
      assert.ok(!serialized.includes('누끼'), 'Must avoid informal 누끼 slang');
      assert.ok(!serialized.includes('모두의 창업'), 'Must not leak internal program strategy report');
      assert.ok(!serialized.includes('쇼미룩'), 'Must not mention legacy unlisted app names');
      assert.ok(!/burberry/i.test(serialized), 'Must never contain third-party luxury brand trademarks');
      assert.ok(!serialized.includes('Capacitor 6'), 'Must reference Capacitor 8');
      assert.ok(!serialized.includes('concierge@'), 'Must use verified raymond@ainvtry.com');
      assert.ok(!serialized.includes('MILANO'), 'Must not contain fabricated office claims');
      assert.ok(!serialized.includes('99.99%'), 'Must not contain unverified mock SLA metrics');
      assert.ok(!serialized.includes('Kyber768'), 'Must not contain fabricated cryptography claims');
      assert.ok(!serialized.includes('H100'), 'Must not contain fabricated H100 hardware claims');
      assert.ok(!serialized.includes('V4.8'), 'Must not contain fake Stitch version badges');
      assert.ok(
        !/[가-힣]·[가-힣]/.test(serialized),
        'Must place spaces around Korean middle dots ( · ) to prevent awkward line-break runs'
      );
    }
  });

  it('enforces Checklist 0~4 zero-loss content parity across both EN and KO', () => {
    // Shared pose bone & drape telemetry contract
    assert.deepEqual(STUDIO_POSE_TELEMETRY.stand, {
      bone: 'BONE_SPINE_02',
      drape: '0.942 N/m²',
    });
    assert.deepEqual(STUDIO_POSE_TELEMETRY.walk, {
      bone: 'BONE_L_CLAVICLE_12',
      drape: '1.184 N/m²',
    });
    assert.deepEqual(STUDIO_POSE_TELEMETRY.rain, {
      bone: 'BONE_R_WRIST_UMBRELLA',
      drape: '1.310 N/m²',
    });

    for (const lang of ['en', 'ko'] as const) {
      const copy = SITE_COPY[lang];
      const serialized = JSON.stringify(copy);
      const isKo = lang === 'ko';

      // 0. Global Chrome, HERO & Legal
      assert.equal(copy.nav.silkLuxury, isKo ? '럭셔리' : 'Luxury');
      assert.equal(copy.nav.silkAurora, isKo ? '오로라' : 'Aurora');
      assert.equal(copy.nav.switchToLight, isKo ? '라이트' : 'Light');
      assert.equal(copy.nav.switchToDark, isKo ? '다크' : 'Dark');
      assert.equal(copy.nav.switchLang, isKo ? 'EN' : 'KO');
      assert.equal(copy.hero.headline, isKo
        ? '내 옷장을 폰에 담고, 입기 전에 입어보세요'
        : 'Put your wardrobe in your phone and try it on before you wear it');
      assert.equal(copy.hero.tryCta, isKo ? '로그인 없이 체험하기' : 'Try without signing in');
      assert.equal(copy.hero.heroTech, HERO_TECH[lang]);
      assert.equal(copy.hero.irCta, 'IR');
      assert.equal(copy.hero.irPublic, isKo ? '공개' : 'Public');
      assert.equal(copy.hero.irPrivate, isKo ? '비공개' : 'Private');
      assert.equal(
        copy.hero.previewAlt,
        isKo ? 'iNVTRY 앱의 코디 미리보기' : 'Outfit preview in the iNVTRY app'
      );
      assert.equal(copy.hero.kicker, 'The CyberTrunk');
      assert.equal(copy.hero.titleLead, isKo ? '어서 오세요, 당신의 인벤토리에' : 'Welcome to your');
      assert.equal(copy.hero.secondaryCta, isKo ? '창업자 문의' : 'Contact Founder');
      assert.ok(
        copy.legal.updatedAt.includes(isKo ? '2027년 1월 25일' : 'January 25, 2027'),
        `[${lang}] Privacy Policy effective date must match Jan 25, 2027`
      );
      assert.ok(serialized.includes('Raymond Moon'), `[${lang}] Must credit Raymond Moon`);
      assert.ok(serialized.includes('raymond@ainvtry.com'), `[${lang}] Must include raymond@ainvtry.com`);

      // 1. Studio — Live App (4 screens)
      const [fitting, closet, stats, profile] = copy.appPreview.screens;
      assert.equal(fitting.locationTag, isKo ? '서울 · 명동' : 'Seoul · Myeongdong');
      assert.ok(
        fitting.hudMetrics.some((m) => m.value === (isKo ? '서울 · 명동' : 'Seoul · Myeongdong')),
        `[${lang}] Fitting screen must show Seoul · Myeongdong location`
      );
      assert.ok(
        closet.hudMetrics.some((m) => m.value === '233 ITEMS'),
        `[${lang}] Closet screen must show 233 ITEMS`
      );
      assert.ok(closet.brands?.includes('HALVENNE'), `[${lang}] Closet screen must include the sample label HALVENNE`);
      assert.ok(
        closet.hudMetrics.some((m) => m.value.includes('HALVENNE')),
        `[${lang}] Closet HUD metrics must list HALVENNE`
      );
      assert.ok(
        stats.hudMetrics.some((m) => m.value === '100% UTILIZATION'),
        `[${lang}] Stats screen must show 100% UTILIZATION`
      );
      assert.ok(
        stats.hudMetrics.some((m) => m.value === '3167'),
        `[${lang}] Stats screen must show 3167 total wears`
      );
      assert.ok(
        stats.hudMetrics.some((m) => m.value === '₩83,000'),
        `[${lang}] Stats screen must show ₩83,000 avg cost/wear`
      );
      assert.ok(
        profile.modeOptions?.includes(isKo ? '캐릭터 시뮬레이션' : 'Character Simulation'),
        `[${lang}] Profile screen must expose Character Simulation mode`
      );
      assert.ok(
        profile.hudMetrics.some(
          (m) => m.value === (isKo ? '미니멀 / 밸런스 / 레이어드' : 'Minimal / Balanced / Layered')
        ),
        `[${lang}] Profile screen must expose Minimal / Balanced / Layered density`
      );

      // 1. Studio — 3D Fitting pose telemetry + PCCS + Care & CPW
      assert.equal(copy.interactive.poseTelemetry.stand.bone, 'BONE_SPINE_02');
      assert.equal(copy.interactive.poseTelemetry.stand.drape, '0.942 N/m²');
      assert.equal(copy.interactive.poseTelemetry.walk.bone, 'BONE_L_CLAVICLE_12');
      assert.equal(copy.interactive.poseTelemetry.walk.drape, '1.184 N/m²');
      assert.equal(copy.interactive.poseTelemetry.rain.bone, 'BONE_R_WRIST_UMBRELLA');
      assert.equal(copy.interactive.poseTelemetry.rain.drape, '1.310 N/m²');
      assert.equal(copy.interactive.pccsNote, isKo ? 'PCCS 12톤 · MST-04' : 'PCCS 12-Tone · MST-04');
      assert.equal(copy.interactive.cpwValue, '₩14,200');
      assert.equal(copy.interactive.sampleBadge, isKo ? '예시 화면' : 'Sample screen');
      assert.equal(copy.interactive.balanceValue, '98.4%');
      // Demo numbers never read as real results
      assert.ok(!/-18%|이염 충돌|bleed conflicts/.test(JSON.stringify(copy)), `[${lang}] Demo results must stay out`);

      // 2. Architecture — Privacy & Security + Google API × Three.js 3D
      assert.equal(
        copy.interactive.ingestionMeta,
        isKo
          ? '582 KB → 24 KB WebP (-96% · 예시 사진 1장)'
          : '582 KB → 24 KB WebP (-96% · 1 sample photo)'
      );
      assert.ok(
        serialized.includes('resolveAuthorizedClosets'),
        `[${lang}] Must specify resolveAuthorizedClosets tenant guard`
      );
      assert.ok(
        serialized.includes(isKo ? '15분 서명 URL' : '15m Signed URL'),
        `[${lang}] Must specify 15m Signed URL in 3-Zone storage`
      );
      assert.ok(
        serialized.includes('DELETE /api/auth/account'),
        `[${lang}] Must specify DELETE /api/auth/account atomic erasure`
      );

      const streetViewNode = copy.architecture.mapsNodes.find((n) => n.id === 'streetview');
      assert.ok(streetViewNode?.coordinates?.includes('37.54°N'), `[${lang}] Street View must include 37.54°N`);

      const placesNode = copy.architecture.mapsNodes.find((n) => n.id === 'places');
      assert.deepEqual(
        placesNode?.nearbyCareSpots?.map((spot) => spot.distance),
        ['180m', '320m', '490m'],
        `[${lang}] Places API care spots must preserve 180m / 320m / 490m distances`
      );

      const calendarNode = copy.architecture.mapsNodes.find((n) => n.id === 'calendar');
      // Google Calendar one-tap link + .ics export shipped in PR #152.
      assert.equal(calendarNode?.status, 'live');
      assert.equal(calendarNode?.statusLabel, isKo ? '작동 중' : 'Working');

      // 3. Specs — Key Metrics + Tech Stack (deduplicated pure engineering specs)
      assert.deepEqual(
        copy.stack.heroKpis.map((kpi) => kpi.value),
        isKo
          ? ['582→24 KB', '21관절', '매 변경', '4 APIs']
          : ['582→24 KB', '21-Bone', 'Every PR', '4 APIs'],
        `[${lang}] Hero KPIs must spotlight pure deduplicated engineering specs`
      );
      assert.ok(
        !copy.stack.pillarLabels.includes('5-STAGE') && !copy.stack.pillarLabels.includes('0B FACE'),
        `[${lang}] Specs 3D pillars must exclude duplicated About/Privacy items`
      );
      assert.ok(
        copy.stack.cards.some((card) => card.metric === 'Three.js 0.187'),
        `[${lang}] Tech Stack must include Three.js 0.187`
      );
      assert.ok(
        copy.stack.cards.some((card) => card.metric === 'Capacitor 8'),
        `[${lang}] Tech Stack must include Capacitor 8`
      );
      assert.ok(copy.vision.faqs.length >= 4, `[${lang}] Vision must include at least 4 FAQ entries`);

      // 4. About — User Journey+Mission | Pain Points | Business Model | Team
      assert.equal(copy.subtabs.aboutMission, isKo ? '페인포인트' : 'Pain Points');
      assert.equal(copy.subtabs.aboutFounder, isKo ? '비즈니스 모델' : 'Business Model');
      assert.equal(copy.subtabs.aboutConnect, isKo ? '팀 · 연락' : 'Team');
      assert.ok(copy.vision.founderBio.length > 40, `[${lang}] About must include a founder bio`);
      assert.equal(copy.vision.hiringRoles.length, 3);
      assert.equal(copy.journey.badge, isKo ? '6컷 AI 여정' : '6-Cut AI Cycle');
      assert.equal(copy.mission.centerKicker, 'iNVTRY LOOP');
      assert.deepEqual(
        copy.vision.milestones.map((m) => m.phase),
        isKo ? ['1단계', '2단계', '3단계'] : ['Phase 01', 'Phase 02', 'Phase 03']
      );
      assert.equal(copy.vision.irDeckCta, isKo ? '사업기획서' : 'Business Plan');
    }
  });

  it('ships the hosted HTML IR Business Plan (/ir/) and all referenced static visuals on disk', () => {
    assert.equal(SITE_IR_DECK_HREF, '/ir/');
    const publicDir = path.resolve(import.meta.dirname, '../../site/public');
    const irDir = path.join(publicDir, 'ir');

    for (const rel of [
      'index.html',
      'ir-deck.css',
      'ir-deck.js',
      'ir-deck.data.json',
      'assets/bg/silk-luxury-light.webp',
      'assets/bg/silk-luxury-dark.webp',
      'assets/bg/silk-aurora-light.webp',
      'assets/bg/silk-aurora-dark.webp',
    ]) {
      const diskPath = path.join(irDir, rel);
      assert.ok(fs.existsSync(diskPath), `Missing hosted IR Business Plan file on disk: ${diskPath}`);
    }

    const html = fs.readFileSync(path.join(irDir, 'index.html'), 'utf8');
    assert.ok(
      !html.includes('../../site/public/assets/'),
      'Hosted /ir/index.html must not contain unrewritten relative docs paths'
    );

    const referencedAssets = new Set(html.match(/\/assets\/[a-z0-9/_-]+\.(?:webp|png|jpg)/gi) ?? []);
    assert.ok(
      referencedAssets.size >= 14,
      `Expected live app/journey/brand visuals in hosted IR deck (got ${referencedAssets.size})`
    );
    for (const assetSrc of referencedAssets) {
      const diskPath = path.join(publicDir, assetSrc.replace(/^\//, ''));
      assert.ok(fs.existsSync(diskPath), `Missing IR deck visual asset on disk: ${diskPath}`);
    }
  });

  it('configures site/public/_headers to allow ainvtry.com & www.ainvtry.com framing of /app.html and ships complete EN/KO newsletter copy and clean architectureTechCatalog copy', () => {
    const headersPath = path.resolve(import.meta.dirname, '../../site/public/_headers');
    const headersRaw = fs.readFileSync(headersPath, 'utf8');
    assert.ok(
      !headersRaw.includes('X-Frame-Options: DENY'),
      '_headers must not set global X-Frame-Options: DENY which blocks /app.html Studio embed'
    );
    assert.ok(
      headersRaw.includes('/app.html') && headersRaw.includes('! X-Frame-Options'),
      '_headers must detach X-Frame-Options on /app.html for apex/www compatibility'
    );
    assert.ok(
      headersRaw.includes("frame-ancestors 'self' https://ainvtry.com https://www.ainvtry.com"),
      '_headers must restrict framing via CSP frame-ancestors to self, ainvtry.com, and www.ainvtry.com'
    );

    const techCatalogPath = path.resolve(
      import.meta.dirname,
      '../../src/site/hud/architectureTechCatalog.ts'
    );
    const techCatalogRaw = fs.readFileSync(techCatalogPath, 'utf8');
    assert.ok(!techCatalogRaw.includes('누끼'), 'architectureTechCatalog must avoid informal 누끼 slang');
    assert.equal(
      techCatalogRaw.match(/[가-힣]·[가-힣]/),
      null,
      'architectureTechCatalog must space Korean middle dots ( · )'
    );
    assert.ok(
      !techCatalogRaw.includes("'3D Engine'"),
      'architectureTechCatalog must pair 3D wording with Three.js'
    );
    assert.ok(
      techCatalogRaw.includes('Auto Tests'),
      'architectureTechCatalog QA badge must avoid stale hard-coded test counts'
    );

    for (const lang of ['en', 'ko'] as const) {
      const copy = SITE_COPY[lang];
      assert.ok(copy.footer.newsletter.length > 0);
      assert.ok(copy.footer.newsletterShort.length > 0);
      assert.ok(copy.newsletter.title.length > 0);
      assert.ok(copy.newsletter.submitLabel.length > 0);
      assert.ok(copy.newsletter.consentLabel.length > 0);
      assert.ok(copy.newsletter.successTitle.length > 0);
      assert.ok(copy.newsletter.unsubscribeCta.length > 0);
    }
  });

  it('names the first year and the current year in the footer, by the calendar in Seoul', () => {
    assert.equal(copyrightYears(new Date('2026-12-31T14:59:59Z')), '2026');
    assert.equal(copyrightYears(new Date('2026-12-31T15:00:00Z')), '2026–2027');
    assert.equal(copyrightYears(new Date('2030-06-01T00:00:00Z')), '2026–2030');
    for (const lang of ['en', 'ko'] as const) {
      assert.equal(SITE_COPY[lang].footer.rights, `© ${copyrightYears()} Ainvtry. All rights reserved.`);
    }
  });

  it('enforces zero duplicate buttons, names, or tier-level icons across all 7 Architecture tiers and binds API/Privacy to real operational tiers', async () => {
    const {
      getTechItemsForBlueprintNode,
      getUnifiedGovernanceTechItems,
      getUnifiedTierTechItems,
      GOOGLE_API_TIER_MAP,
      PRIVACY_SHIELD_TIER_MAP,
    } = await import('../../src/site/hud/architectureTechCatalog.ts');

    const arch = SITE_COPY.en.architecture;
    const allNodes = [...arch.tiers.flatMap((t) => t.nodes), ...arch.governance];
    const allTierNodeGroups = [
      ...arch.tiers.map((t) => ({ num: t.num, nodeIds: t.nodes.map((n) => n.id) })),
      { num: '07', nodeIds: arch.governance.map((n) => n.id) },
    ];

    for (const mode of ['mvp', 'prod'] as const) {
      const seenIds = new Set<string>();
      const seenNames = new Set<string>();

      for (const node of allNodes) {
        const items = getTechItemsForBlueprintNode(node.id, mode);
        assert.ok(items.length >= 1, `[${mode}] Node ${node.id} must define at least 1 tech item`);
        const nodeIcons = new Set<string>();
        for (const item of items) {
          assert.ok(
            !seenIds.has(item.id),
            `[${mode}] Duplicate Architecture tech item id "${item.id}" in node ${node.id}`
          );
          seenIds.add(item.id);

          const normalizedName = item.name.trim().toLowerCase();
          assert.ok(
            !seenNames.has(normalizedName),
            `[${mode}] Duplicate Architecture tech item name "${item.name}" in node ${node.id}`
          );
          seenNames.add(normalizedName);

          assert.ok(
            !nodeIcons.has(item.icon),
            `[${mode}] Duplicate icon "${item.icon}" within node ${node.id}`
          );
          nodeIcons.add(item.icon);
        }
      }

      // Every tier 01..07 unified strip must have 100% unique icons and <= 6 consolidated items
      for (const tierGroup of allTierNodeGroups) {
        const unified = getUnifiedTierTechItems(tierGroup.nodeIds, mode);
        assert.ok(
          unified.length >= 3 && unified.length <= 6,
          `[${mode}] Tier ${tierGroup.num} must consolidate cleanly to 3..6 items (got ${unified.length})`
        );
        const tierIcons = new Set(unified.map((item) => item.icon));
        assert.equal(
          tierIcons.size,
          unified.length,
          `[${mode}] Every icon in Tier ${tierGroup.num} unified strip must be unique`
        );
      }

      // 07 Governance unified strip: 6 consolidated items (2 Audit + 2 RBAC + 2 CI/CD)
      const unifiedGov = getUnifiedGovernanceTechItems(mode);
      assert.equal(unifiedGov.length, 6, `[${mode}] 07 Governance must expose 6 consolidated items`);
      assert.deepEqual(
        [0, 1, 2].map((pillarIdx) => unifiedGov.filter((item) => item.pillarIndex === pillarIdx).length),
        [2, 2, 2],
        `[${mode}] 07 Governance must balance 2 Audit + 2 RBAC + 2 CI/CD items`
      );
    }

    // Real Google API -> Operational Tier bindings
    assert.equal(GOOGLE_API_TIER_MAP.weather.tierIndex, 3);
    assert.equal(GOOGLE_API_TIER_MAP.streetview.tierIndex, 3);
    assert.equal(GOOGLE_API_TIER_MAP.places.tierIndex, 3);
    assert.equal(GOOGLE_API_TIER_MAP.calendar.tierIndex, 3);
    assert.equal(GOOGLE_API_TIER_MAP.vertex.tierIndex, 5);
    assert.equal(GOOGLE_API_TIER_MAP.mediapipe.tierIndex, 0);

    // Real Privacy Defense -> Security Tier bindings
    assert.equal(PRIVACY_SHIELD_TIER_MAP.biometric.tierIndex, 0);
    assert.equal(PRIVACY_SHIELD_TIER_MAP.oidc.tierIndex, 2);
    assert.equal(PRIVACY_SHIELD_TIER_MAP.vault.tierIndex, 4);
    assert.equal(PRIVACY_SHIELD_TIER_MAP.exif.tierIndex, 6);
  });

  it('enforces Stage 1 AI-crawler blocking and Stage 4 public bundle business-secret hygiene', () => {
    const publicDir = path.resolve(import.meta.dirname, '../../site/public');
    const siteRoot = path.resolve(import.meta.dirname, '../../site');
    const docsIrPath = path.resolve(import.meta.dirname, '../../docs/ir-deck/index.html');

    // Stage 1: robots.txt blocks AI bots & private routes; Googlebot gets /assets/; sitemap.xml exists
    assert.equal(
      fs.existsSync(path.join(publicDir, 'sitemap.xml')),
      true,
      'Public sitemap.xml must exist for Google Search'
    );

    const robots = fs.readFileSync(path.join(publicDir, 'robots.txt'), 'utf8');
    for (const bot of ['GPTBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) {
      assert.ok(robots.includes(`User-agent: ${bot}`), `robots.txt must explicitly disallow ${bot}`);
    }
    assert.ok(robots.includes('Disallow: /ir/'), 'robots.txt must disallow /ir/');
    assert.ok(robots.includes('Disallow: /assets/'), 'robots.txt must disallow /assets/');
    assert.ok(
      robots.includes('Sitemap: https://ainvtry.com/sitemap.xml'),
      'robots.txt must publish the public sitemap URL'
    );

    const headersRaw = fs.readFileSync(path.join(publicDir, '_headers'), 'utf8');
    assert.ok(headersRaw.includes('X-Robots-Tag: noai, noimageai'));
    assert.ok(headersRaw.includes('/ir/*') && headersRaw.includes('X-Robots-Tag: noindex, nofollow, noarchive'));

    const siteIndexHtml = fs.readFileSync(path.join(siteRoot, 'index.html'), 'utf8');
    assert.ok(siteIndexHtml.includes('content="noai, noimageai"'));
    const unapprovedHtml = siteIndexHtml.replaceAll(HERO_TECH.en, '').replaceAll(HERO_TECH.ko, '');
    assert.ok(!/Gemini/i.test(unapprovedHtml), 'site/index.html must not expose AI vendor name');

    const docsIrHtml = fs.readFileSync(docsIrPath, 'utf8');
    assert.ok(
      docsIrHtml.includes('content="noindex, nofollow, noarchive, nosnippet, noai, noimageai"'),
      'docs/ir-deck/index.html must include strict noindex/noai robots meta'
    );

    // Stage 4: Zero confidential pricing, take rates, profit margins, partner stores, or Gemini leakage in public copy
    for (const lang of ['en', 'ko'] as const) {
      const copy = SITE_COPY[lang];
      // The owner approved naming the AI processor in the hero credit, face-photo notice and privacy summary only.
      const { privacySections, ...legalRest } = copy.legal;
      assert.ok(JSON.stringify(privacySections).includes('Google Gemini'), `[${lang}] Privacy summary must name the processor`);
      const serialized = JSON.stringify({ ...copy, legal: legalRest })
        .replace(`"heroTech":"${HERO_TECH[lang]}"`, '')
        .replaceAll(FACE_PHOTO_NOTICE[lang], '');
      for (const secret of [
        '6,900',
        '6.9–9.9K',
        '6.9~9.9K',
        '5–12%',
        '5~12%',
        '3–8%',
        '3~8%',
        'Musinsa',
        '무신사',
        '29CM',
        '2027 H2',
        'Gemini',
      ]) {
        assert.ok(
          !serialized.includes(secret),
          `[${lang}] Public SITE_COPY must not expose confidential string "${secret}"`
        );
      }
      assert.notEqual(
        copy.vision.businessModel.marginValue,
        '70%+',
        `[${lang}] Public businessModel.marginValue must defer target margin to authenticated Investor Brief`
      );
    }
  });

  it('lists only the five public pages in sitemap.xml and enforces robots.txt rules per agent', () => {
    const publicDir = path.resolve(import.meta.dirname, '../../site/public');
    const siteRoot = path.resolve(import.meta.dirname, '../../site');
    const sitemap = fs.readFileSync(path.join(publicDir, 'sitemap.xml'), 'utf8');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    const expectedPages = [
      'https://ainvtry.com/',
      'https://ainvtry.com/overview/',
      'https://ainvtry.com/support/',
      'https://ainvtry.com/privacy/',
      'https://ainvtry.com/account-deletion/',
    ];
    assert.deepEqual(locs, expectedPages);
    assert.ok(!/<lastmod>/i.test(sitemap), 'sitemap.xml must not include <lastmod>');
    for (const priv of ['/ceo', '/ir', '/app', '/dev', '/hq', '/minigame']) {
      assert.ok(
        locs.every((loc) => !new URL(loc).pathname.startsWith(priv)),
        `sitemap.xml must not list private path ${priv}`
      );
    }
    for (const loc of locs) {
      const rel = new URL(loc).pathname.replace(/^\/+|\/+$/g, '');
      const candidates = rel
        ? [path.join(publicDir, rel, 'index.html'), path.join(siteRoot, rel, 'index.html')]
        : [path.join(siteRoot, 'index.html')];
      const pagePath = candidates.find((p) => fs.existsSync(p));
      assert.ok(pagePath, `Listed sitemap page must exist in site/: ${loc}`);
      const pageHtml = fs.readFileSync(pagePath, 'utf8');
      const robotsMetas = pageHtml.match(/<meta\b[^>]*\bname=["'](?:robots|googlebot)["'][^>]*>/gi) ?? [];
      for (const tag of robotsMetas) {
        assert.doesNotMatch(tag, /\bnoindex\b/i, `Listed sitemap page must not have noindex: ${loc}`);
      }
    }

    const robots = fs.readFileSync(path.join(publicDir, 'robots.txt'), 'utf8');
    const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; pattern: string }> }> = [];
    let current: { agents: string[]; rules: Array<{ allow: boolean; pattern: string }> } | null = null;
    for (const rawLine of robots.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      const sep = line.indexOf(':');
      if (sep <= 0) continue;
      const key = line.slice(0, sep).trim().toLowerCase();
      const value = line.slice(sep + 1).trim();
      if (key === 'user-agent') {
        if (!current || current.rules.length > 0) {
          current = { agents: [], rules: [] };
          groups.push(current);
        }
        current.agents.push(value.toLowerCase());
      } else if (current && (key === 'allow' || key === 'disallow') && value) {
        current.rules.push({ allow: key === 'allow', pattern: value });
      }
    }
    const isAllowed = (agent: string, targetPath: string): boolean => {
      const name = agent.toLowerCase();
      const matched = groups.filter((g) => g.agents.includes(name));
      const active = matched.length > 0 ? matched : groups.filter((g) => g.agents.includes('*'));
      let best = { len: -1, allow: true };
      for (const group of active) {
        for (const rule of group.rules) {
          const anchored = rule.pattern.endsWith('$');
          const body = anchored ? rule.pattern.slice(0, -1) : rule.pattern;
          const hit = anchored ? targetPath === body : targetPath.startsWith(body);
          if (!hit) continue;
          if (rule.pattern.length > best.len || (rule.pattern.length === best.len && rule.allow)) {
            best = { len: rule.pattern.length, allow: rule.allow };
          }
        }
      }
      return best.allow;
    };

    assert.equal(isAllowed('Googlebot', '/assets/x.js'), true);
    assert.equal(isAllowed('Googlebot', '/ir/'), false);
    assert.equal(isAllowed('Googlebot', '/app'), false);
    assert.equal(isAllowed('Googlebot', '/dev'), false);
    assert.equal(isAllowed('Googlebot', '/api/'), false);
    assert.equal(isAllowed('*', '/assets/'), false);
    assert.equal(isAllowed('Google-Extended', '/'), false);
    assert.equal(isAllowed('Google-Extended', '/assets/x.js'), false);
    assert.equal(isAllowed('Google-Extended', '/sitemap.xml'), false);
  });

  it('tells the truth about face photos: skin tone on device, body estimate and try-on only with consent', () => {
    const banned =
      /\b0B\b|\b0 Bytes|0-byte|Zero (face|raw)|never (stored or )?uploaded|zero face image|strictly on your device|얼굴 ?(원본 ?)?(사진 ?)?(외부 ?)?전송 0|서버로 보내지 않고|일절 전송되지|미전송/i;
    for (const lang of ['en', 'ko'] as const) {
      const copy = SITE_COPY[lang];
      const profile = copy.appPreview.screens.find((s) => s.id === 'profile');
      assert.equal(profile?.caption, FACE_PHOTO_NOTICE[lang]);
      const faq = copy.vision.faqs.find((f) => f.id === 'faq-privacy');
      assert.ok(faq?.answer.includes(FACE_PHOTO_NOTICE[lang]), `[${lang}] FAQ must carry the approved notice`);
      assert.doesNotMatch(JSON.stringify(copy), banned, `[${lang}] No zero-upload face claims`);
    }
    const root = path.resolve(import.meta.dirname, '../..');
    for (const rel of [
      'site/index.html',
      'site/public/ir/index.html',
      'site/public/ir/ir-deck-i18n.js',
      'src/site/hud/architectureTechCatalog.ts',
    ]) {
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.doesNotMatch(text, banned, `${rel}: no zero-upload face claims`);
    }
  });

  it('ships official NVIDIA Inception Program badge SVG and guideline-compliant bilingual attribution copy', () => {
    const publicDir = path.resolve(import.meta.dirname, '../../site/public');
    const badgeDiskPath = path.join(publicDir, BRAND_LOGO_ASSETS.nvidiaInceptionBadge.replace(/^\//, ''));
    assert.ok(fs.existsSync(badgeDiskPath), `Missing official NVIDIA Inception SVG: ${badgeDiskPath}`);
    const svgRaw = fs.readFileSync(badgeDiskPath, 'utf8');
    assert.ok(svgRaw.includes('#76b900'), 'Official NVIDIA Inception badge must preserve unmodified NVIDIA Green #76b900');

    for (const lang of ['en', 'ko'] as const) {
      const { inception, legal } = SITE_COPY[lang];
      assert.equal(inception.cardTitle, 'NVIDIA Inception Program');
      assert.ok(
        inception.cardBody.includes('NVIDIA Inception program'),
        `[${lang}] Prose must use lowercase "NVIDIA Inception program" per official NVIDIA writing guide`
      );
      assert.ok(
        inception.legalAttribution.includes('trademarks and/or registered trademarks of NVIDIA Corporation'),
        `[${lang}] Required NVIDIA legal trademark attribution must be present`
      );
      assert.ok(
        legal.termsSections.some((sec) => sec.body.includes('NVIDIA Corporation')),
        `[${lang}] Terms of Service must include NVIDIA trademark attribution`
      );
    }
  });

  it('auto-detects Korean vs English from device locale and defaults homepage marble to click-only mode with icon-only top-right toggles', () => {
    // 1. Device language resolution: Korean primary -> ko; non-Korean -> en
    assert.equal(resolveDeviceSiteLang(['ko-KR', 'en-US'], 'en-US'), 'ko');
    assert.equal(resolveDeviceSiteLang(['ko'], null), 'ko');
    assert.equal(resolveDeviceSiteLang(['ko_KR'], null), 'ko');
    assert.equal(resolveDeviceSiteLang(['en-US', 'ko-KR'], 'ko-KR'), 'en');
    assert.equal(resolveDeviceSiteLang(['ja-JP', 'en-US'], 'ja-JP'), 'en');
    assert.equal(resolveDeviceSiteLang([], 'ko-KR'), 'ko');
    assert.equal(resolveDeviceSiteLang([], 'fr-FR'), 'en');
    assert.equal(resolveDeviceSiteLang(null, undefined), 'en');

    // 2. Homepage click-only default marble mode & icon-only top-right utility buttons
    const siteAppSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/site/AinvtrySiteApp.tsx'),
      'utf8'
    );
    assert.doesNotMatch(siteAppSrc, /site-member-sign-in/);
    const topbar = siteAppSrc.match(/<div className="site-topbar">([\s\S]*?)\{settingsOpen &&/);
    assert.ok(topbar);
    assert.doesNotMatch(topbar[1], /auth_stage=auth/);
    assert.ok(
      siteAppSrc.includes("useState<MarbleControlMode>('click')"),
      'Homepage marble mode must default to click-only (gyro off)'
    );
    assert.ok(
      siteAppSrc.includes('resolveDeviceSiteLang(navigator.languages, navigator.language)'),
      'Homepage must initialize default language from device locale'
    );

    assert.ok(
      siteAppSrc.includes('readStoredSiteLang() ?? detectedLang') &&
        siteAppSrc.includes('writeStoredSiteLang(next)'),
      'A language the visitor picked must win over the device locale on the next visit'
    );

    // Escape closes the settings popover only, not the stage behind it, and focus follows it
    assert.match(siteAppSrc, /!offlineGameInlineOpen &&\s+!settingsOpen &&\s+activeStageRef\.current !== 'hero'/);
    assert.match(siteAppSrc, /settingsPanelRef\.current\?\.querySelector<HTMLElement>\('button, input'\)\?\.focus\(\)/);

    const marbleToggleIdx = siteAppSrc.indexOf('data-testid="site-marble-mode-toggle"');
    const visualToggleIdx = siteAppSrc.indexOf('data-testid="site-visual-style-toggle"');
    assert.ok(marbleToggleIdx > 0 && visualToggleIdx > 0, 'Both top-right icon buttons must exist');
    assert.ok(
      marbleToggleIdx < visualToggleIdx,
      'Marble mode toggle button must appear directly to the left of the Real/Clay button'
    );

    // Visual style toggle button must be icon-only (no Photo/Clay/실사/클레이 label <span>)
    const visualButtonSlice = siteAppSrc.slice(visualToggleIdx, siteAppSrc.indexOf('</button>', visualToggleIdx));
    assert.ok(
      !visualButtonSlice.includes('<span'),
      'Real/Clay toggle button must render icon-only without visible text label'
    );

    // 3. Shared marble hook & Three.js controller honor click-only mode (gyro, hover, scroll & bumper clicks off)
    const hookSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/auth/useMarbleBackdropStage.ts'),
      'utf8'
    );
    const scenesSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/auth/loginThreeScenes.ts'),
      'utf8'
    );
    assert.ok(hookSrc.includes("marbleControlModeRef.current === 'click'"));
    assert.ok(scenesSrc.includes("marbleControlMode === 'click'") && scenesSrc.includes('clickTargetWorldX'));
  });

  it('suppresses mobile Chrome blue tap-highlight and rolls marble to strike Hero buttons before opening menus', () => {
    const tokensCss = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/site/styles/tokensAndShell.css'),
      'utf8'
    );
    assert.match(
      tokensCss,
      /\*,\s*\*::before,\s*\*::after\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent/,
      'Universal reset must suppress mobile browser blue tap highlight'
    );
    assert.match(
      tokensCss,
      /\.site-marble-stage\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent/,
      'Full-viewport marble stage must explicitly suppress mobile tap highlight'
    );
    assert.ok(
      tokensCss.includes('.site-root .is-marble-targeting') &&
        tokensCss.includes('.site-root .is-marble-hit'),
      'Site stylesheet must define targeting and strike impact animations'
    );

    const scenesSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/auth/loginThreeScenes.ts'),
      'utf8'
    );
    assert.ok(
      scenesSrc.includes('launchMarbleStrike(') &&
        scenesSrc.includes('cancelMarbleStrike(') &&
        scenesSrc.includes('hasStrikeTarget'),
      'Three.js marble controller must expose guided launchMarbleStrike/cancelMarbleStrike physics'
    );

    const hookSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/auth/useMarbleBackdropStage.ts'),
      'utf8'
    );
    assert.ok(
      hookSrc.includes('onStrikeControllerReady') &&
        hookSrc.includes('completePendingStrike') &&
        hookSrc.includes('is-marble-targeting'),
      'Shared marble backdrop hook must manage guided strike collision, bounce, and delayed onImpact callback'
    );

    const heroSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/site/SiteMarbleHero.tsx'),
      'utf8'
    );
    assert.ok(
      heroSrc.includes('onStrikeControllerReady'),
      'SiteMarbleHero must forward onStrikeControllerReady to useMarbleBackdropStage'
    );

    const siteAppSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/site/AinvtrySiteApp.tsx'),
      'utf8'
    );
    assert.ok(
      siteAppSrc.includes('runWithMarbleStrike(') &&
        siteAppSrc.includes('runLinkWithMarbleStrike(') &&
        siteAppSrc.includes("handleSelectStage(pill.stageId, 'dock')") &&
        siteAppSrc.includes('onStrikeControllerReady={handleMarbleStrikeReady}'),
      'AinvtrySiteApp must route Hero menu & utility button clicks through marble strike before opening'
    );
  });

  it('keeps banned overclaim phrases out of public site content and IR sources', () => {
    const banned = /무학습|No-Training|\b0-day|Atomic|원자적\s*삭제|검증\s*통과/i;
    for (const lang of ['en', 'ko'] as const) {
      assert.doesNotMatch(
        JSON.stringify(SITE_COPY[lang]),
        banned,
        `[${lang}] SITE_COPY must not contain banned claim phrases`
      );
    }
    const root = path.resolve(import.meta.dirname, '../..');
    for (const rel of [
      'src/site/hud/architectureTechCatalog.ts',
      'src/site/hud/siteA2uiDemoPresets.ts',
      'src/site/hud/SiteArchA2uiLiveDemo.tsx',
      'src/site/data/parallaxScenes.ts',
      'src/three/stages/architectureStage.ts',
      'src/components/common/AppUI.jsx',
      'site/index.html',
      'site/public/overview/index.html',
      'site/public/account-deletion/index.html',
      'site/public/support/index.html',
      'docs/ir-deck/index.html',
      'docs/ir-deck/ir-deck.data.json',
      'docs/ir-deck/ir-deck-i18n.js',
      'scripts/sync-ir-deck.mjs',
      'scripts/sync-site-seo.mjs',
    ]) {
      const raw = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.doesNotMatch(raw, banned, `${rel} must not contain banned claim phrases`);
    }
  });
});



