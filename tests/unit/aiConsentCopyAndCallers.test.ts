import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  AI_CONSENT_COPY,
  AI_CONSENT_REFUSED_COPY,
} from '../../src/components/common/aiConsentCopy.ts';
import {
  AI_CONSENT_REQUIRED_CODE,
  __resetAiConsentGateForTests,
  clearAiConsentDeclineCooldown,
  isAiConsentRequiredError,
  registerAiConsentPrompt,
  requestAiProcessingConsent,
  syncAiConsentFromUser,
} from '../../src/services/aiConsentGate.ts';
import { streamClosetAiChat } from '../../src/services/alwaysOnAiService.ts';
import {
  curateStyledRecommendations,
  stripDirectorFields,
  type StudioRecommendationLike,
} from '../../src/components/studio/outfitStudioRecommendations.ts';
import { buildOutfitExplanation } from '../../src/shared/outfitExplanationBuilder.js';
import { buildMorningLooks } from '../../src/services/morningLook.ts';

const ROOT = process.cwd();
const originalFetch = globalThis.fetch;

function readRepo(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

function makeSseResponse(frames: ReadonlyArray<{ event: string; data: unknown }>): Response {
  const payload = frames
    .map((f) => `event: ${f.event}\ndata: ${JSON.stringify(f.data)}\n\n`)
    .join('');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  __resetAiConsentGateForTests();
});

describe('AI consent copy (bilingual completeness)', () => {
  it('uses a title covering all AI features rather than only photos', () => {
    assert.ok(AI_CONSENT_COPY.title.ko.trim().length > 0);
    assert.ok(AI_CONSENT_COPY.title.en.trim().length > 0);
    assert.doesNotMatch(AI_CONSENT_COPY.title.ko, /사진/);
    assert.doesNotMatch(AI_CONSENT_COPY.title.en, /\bphoto\b/i);
    assert.match(AI_CONSENT_COPY.title.ko, /AI/);
    assert.match(AI_CONSENT_COPY.title.en, /AI/);
  });

  it('lists all seven sent-data flows in both Korean and English', () => {
    assert.equal(AI_CONSENT_COPY.sentItems.length, 7);
    const koAll = AI_CONSENT_COPY.sentItems.map((x) => x.ko).join('\n');
    const enAll = AI_CONSENT_COPY.sentItems.map((x) => x.en).join('\n').toLowerCase();

    // 1. Onboarding photo and hints
    assert.match(koAll, /온보딩.*사진.*얼굴.*성별.*연령대/);
    assert.match(enAll, /onboarding.*photo.*face.*gender.*age/);

    // 2. Fitting (face photo, body, profile, clothes)
    assert.match(koAll, /실사 피팅.*얼굴 사진.*신체.*프로필.*옷 사진/);
    assert.match(enAll, /realistic try-on.*face photo.*body.*profile.*clothes/);

    // 3. Garment photos, links, tags, screenshots
    assert.match(koAll, /옷 사진.*상품 링크.*상표·세탁 라벨.*캡처/);
    assert.match(enAll, /clothing photos.*product links.*tags.*screenshots/);

    // 4. Daily outfit advice (closet list, place name, weather, personal color)
    assert.match(koAll, /오늘의 코디.*옷장 목록.*장소 이름.*날씨.*퍼스널 컬러/);
    assert.match(enAll, /daily outfit advice.*closet list.*place name.*weather.*personal color/);

    // 5. Closet chat (question, conversation, closet list, weather)
    assert.match(koAll, /옷장 질문.*질문.*이전 대화.*옷장 목록.*날씨/);
    assert.match(enAll, /closet chat.*question.*conversation.*closet list.*weather/);

    // 6. Genuine-item capture photos and receipts
    assert.match(koAll, /라이브 촬영 사진.*영수증 사진/);
    assert.match(enAll, /live capture photos.*receipt photos/);

    // 7. Feedback reports
    assert.match(koAll, /사용 제보.*제보 내용.*기기 정보.*오류 기록/);
    assert.match(enAll, /feedback reports.*report text.*device details.*error lines/);
  });

  it('documents purpose and what works or stops without consent in both languages', () => {
    const purposeKo = AI_CONSENT_COPY.purpose.ko;
    const purposeEn = AI_CONSENT_COPY.purpose.en.toLowerCase();
    for (const token of ['추정', '자동 입력', '코디', '질문', '실사 피팅', '영수증', '사용 제보']) {
      assert.ok(purposeKo.includes(token), `Missing KO purpose term: ${token}`);
    }
    for (const token of ['estimating', 'garment', 'outfit', 'closet', 'try-on', 'receipt', 'feedback']) {
      assert.ok(purposeEn.includes(token), `Missing EN purpose term: ${token}`);
    }

    const declineKo = AI_CONSENT_COPY.declineNote.ko;
    const declineEn = AI_CONSENT_COPY.declineNote.en.toLowerCase();
    for (const token of [
      '직접 입력',
      '기기 내 배경 제거',
      '규칙 기반',
      '플랫레이 룩북',
      '사진으로 옷 인식',
      '옷장 질문 대화',
      '실사 피팅',
      '실물 확인',
      '직접 연결한 AI 계정이 있으면 그 계정으로는 계속 쓸 수 있어요.',
      '철회',
    ]) {
      assert.ok(declineKo.includes(token), `Missing KO decline term: ${token}`);
    }
    for (const token of [
      'by hand',
      'on your device',
      'rule-based',
      'flat-lay lookbook',
      'photo recognition',
      'closet chat',
      'realistic try-on',
      'live item verification',
      'connect your own ai account',
      'withdraw',
    ]) {
      assert.ok(declineEn.includes(token), `Missing EN decline term: ${token}`);
    }
  });

  it('contains no em dashes across consent and refused copy, and keeps refused copy vendor-free', () => {
    const copyTexts = [
      AI_CONSENT_COPY.pill,
      AI_CONSENT_COPY.title,
      AI_CONSENT_COPY.desc,
      ...AI_CONSENT_COPY.sentItems,
      AI_CONSENT_COPY.recipientLabel,
      AI_CONSENT_COPY.recipient,
      AI_CONSENT_COPY.purposeLabel,
      AI_CONSENT_COPY.purpose,
      AI_CONSENT_COPY.declineNote,
      AI_CONSENT_COPY.agree,
      AI_CONSENT_COPY.saving,
      AI_CONSENT_COPY.decline,
      AI_CONSENT_COPY.close,
      AI_CONSENT_COPY.saveError,
    ];
    for (const pair of copyTexts) {
      assert.ok(!pair.ko.includes('—'), `Em dash in KO copy: ${pair.ko}`);
      assert.ok(!pair.en.includes('—'), `Em dash in EN copy: ${pair.en}`);
    }

    for (const [key, pair] of Object.entries(AI_CONSENT_REFUSED_COPY)) {
      assert.ok(pair.ko.trim().length > 0, `Empty KO refused copy for ${key}`);
      assert.ok(pair.en.trim().length > 0, `Empty EN refused copy for ${key}`);
      assert.ok(!pair.ko.includes('—'), `Em dash in KO refused copy for ${key}`);
      assert.ok(!pair.en.includes('—'), `Em dash in EN refused copy for ${key}`);
      assert.doesNotMatch(pair.ko, /google|gemini|vertex|openai|anthropic|claude/i);
      assert.doesNotMatch(pair.en, /google|gemini|vertex|openai|anthropic|claude/i);
    }

    assert.match(AI_CONSENT_REFUSED_COPY.closetChat.ko, /입력창/);
    assert.match(AI_CONSENT_REFUSED_COPY.closetChat.en, /box/i);
    assert.match(AI_CONSENT_REFUSED_COPY.liveCapture.ko, /동의/);
    assert.match(AI_CONSENT_REFUSED_COPY.liveCapture.en, /consent/i);
  });
});

describe('aiConsentGate error matching and cooldown', () => {
  it('detects consent refusal from data.code, data.error, or status 428', () => {
    assert.equal(
      isAiConsentRequiredError({ data: { code: AI_CONSENT_REQUIRED_CODE } }),
      true
    );
    assert.equal(
      isAiConsentRequiredError({ data: { error: AI_CONSENT_REQUIRED_CODE } }),
      true
    );
    assert.equal(isAiConsentRequiredError({ status: 428 }), true);
    assert.equal(
      isAiConsentRequiredError({ status: 402, data: { code: 'AI_CREDITS_EXHAUSTED' } }),
      false
    );
    assert.equal(isAiConsentRequiredError(new Error('network')), false);
  });

  it('asks once during cooldown and asks again after clearAiConsentDeclineCooldown', async () => {
    let now = 1_000;
    let promptCalls = 0;
    __resetAiConsentGateForTests(() => now);
    syncAiConsentFromUser({ id: 7, aiProcessingConsentAt: null });
    registerAiConsentPrompt((resolvePrompt) => {
      promptCalls += 1;
      resolvePrompt(false);
    });

    assert.equal(await requestAiProcessingConsent(), false);
    assert.equal(await requestAiProcessingConsent(), false);
    assert.equal(promptCalls, 1);

    clearAiConsentDeclineCooldown();
    now += 100;
    assert.equal(await requestAiProcessingConsent(), false);
    assert.equal(promptCalls, 2);
  });
});

describe('streamClosetAiChat 428 consent handling', () => {
  it('prompts once and throws 428 without retrying when declined on HTTP 428', async () => {
    let fetchCalls = 0;
    let promptCalls = 0;
    registerAiConsentPrompt((resolvePrompt) => {
      promptCalls += 1;
      resolvePrompt(false);
    });
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ code: AI_CONSENT_REQUIRED_CODE, error: 'Consent needed' }), {
        status: 428,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    await assert.rejects(
      () => streamClosetAiChat({ message: '오늘 뭐 입지?', lang: 'ko' }),
      (err: unknown) => isAiConsentRequiredError(err)
    );
    assert.equal(promptCalls, 1);
    assert.equal(fetchCalls, 1);
  });

  it('prompts once and retries once when agreed on HTTP 428', async () => {
    let fetchCalls = 0;
    let promptCalls = 0;
    registerAiConsentPrompt((resolvePrompt) => {
      promptCalls += 1;
      resolvePrompt(true);
    });
    globalThis.fetch = async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return new Response(JSON.stringify({ code: AI_CONSENT_REQUIRED_CODE }), {
          status: 428,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return makeSseResponse([
        {
          event: 'done',
          data: {
            ok: true,
            reply: '코트 코디예요.',
            providerUsed: 'managed_gemini',
            modelUsed: 'gemini',
            creditsCharged: 1,
            suggestedGarmentIds: [],
            closetItemCount: 3,
          },
        },
      ]);
    };

    const res = await streamClosetAiChat({ message: '오늘 뭐 입지?', lang: 'ko' });
    assert.equal(res.ok, true);
    assert.equal(res.reply, '코트 코디예요.');
    assert.equal(promptCalls, 1);
    assert.equal(fetchCalls, 2);
  });

  it('does not loop when server keeps returning 428 after consent', async () => {
    let fetchCalls = 0;
    let promptCalls = 0;
    registerAiConsentPrompt((resolvePrompt) => {
      promptCalls += 1;
      resolvePrompt(true);
    });
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ code: AI_CONSENT_REQUIRED_CODE }), {
        status: 428,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    await assert.rejects(
      () => streamClosetAiChat({ message: '오늘 뭐 입지?', lang: 'ko' }),
      (err: unknown) => isAiConsentRequiredError(err)
    );
    assert.equal(promptCalls, 1);
    assert.equal(fetchCalls, 2);
  });

  it('prompts once and retries once on SSE error event with AI_CONSENT_REQUIRED', async () => {
    let fetchCalls = 0;
    let promptCalls = 0;
    registerAiConsentPrompt((resolvePrompt) => {
      promptCalls += 1;
      resolvePrompt(true);
    });
    globalThis.fetch = async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return makeSseResponse([
          {
            event: 'error',
            data: { code: AI_CONSENT_REQUIRED_CODE, status: 428, error: 'Consent needed' },
          },
        ]);
      }
      return makeSseResponse([
        {
          event: 'done',
          data: {
            ok: true,
            reply: '다시 연결했어요.',
            providerUsed: 'managed_gemini',
            modelUsed: 'gemini',
            creditsCharged: 1,
            suggestedGarmentIds: [],
            closetItemCount: 2,
          },
        },
      ]);
    };

    const res = await streamClosetAiChat({ message: '출근 코디', lang: 'ko' });
    assert.equal(res.reply, '다시 연결했어요.');
    assert.equal(promptCalls, 1);
    assert.equal(fetchCalls, 2);
  });
});

describe('daily look hides AI director text and labels when aiSkippedReason is set', () => {
  const sampleGarments = [
    { id: 1, name: '차콜 울 코트', category: 'outer', subcategory: 'coat', color_name: '차콜', fabric: 'wool' },
    { id: 2, name: '화이트 셔츠', category: 'top', subcategory: 'shirt', color_name: '화이트', fabric: 'cotton' },
    { id: 3, name: '블랙 슬랙스', category: 'bottom', subcategory: 'slacks', color_name: '블랙', fabric: 'wool' },
    { id: 4, name: '블랙 로퍼', category: 'shoes', subcategory: 'loafers', color_name: '블랙', fabric: 'leather' },
  ];

  it('stripDirectorFields and curateStyledRecommendations clear all director fields', () => {
    const rawRec: StudioRecommendationLike = {
      id: 'commute',
      presetKey: 'business_casual',
      styleKey: 'business_casual',
      title: '기본 비즈니스 룩',
      titleEn: 'Classic Business Look',
      directorTitleKo: 'AI 디렉터 제목',
      directorTitleEn: 'AI Director Title',
      directorRationaleKo: 'AI 디렉터 총평',
      directorRationaleEn: 'AI Director Rationale',
      directorItemNotes: { '1': { ko: 'AI 코트 메모', en: 'AI coat note' } },
      directorUsed: true,
      items: sampleGarments,
      variants: [
        {
          id: 'commute_v1',
          variantIndex: 0,
          slotNumber: 1,
          available: true,
          locked: false,
          items: sampleGarments,
          directorTitleKo: 'AI 변주 제목',
          directorTitleEn: 'AI Variant Title',
          directorRationaleKo: 'AI 변주 총평',
          directorRationaleEn: 'AI Variant Rationale',
          directorItemNotes: { '1': { ko: 'AI 변주 메모', en: 'AI variant note' } },
        },
        { id: 'commute_v2', variantIndex: 1, slotNumber: 2, available: false, locked: false },
        { id: 'commute_v3', variantIndex: 2, slotNumber: 3, available: false, locked: false },
      ],
    };

    const stripped = stripDirectorFields(rawRec, AI_CONSENT_REQUIRED_CODE);
    assert.equal(stripped.directorTitleKo, null);
    assert.equal(stripped.directorRationaleKo, null);
    assert.equal(stripped.directorItemNotes, null);
    assert.equal(stripped.directorUsed, false);
    assert.equal(stripped.aiSkippedReason, AI_CONSENT_REQUIRED_CODE);

    const curated = curateStyledRecommendations({
      rawRecs: [rawRec],
      garments: sampleGarments,
      weather: { reading: 'live', avgTemp: 12, tempMin: 8, tempMax: 16 },
      lookStyleConfig: { look1Style: 'business_casual', look2Style: 'minimal_daily' },
      isPremium: true,
      aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
    });

    assert.equal(curated[0].directorUsed, false);
    assert.equal(curated[0].directorTitleKo, null);
    assert.equal(curated[0].directorTitleEn, null);
    assert.equal(curated[0].directorRationaleKo, null);
    assert.equal(curated[0].directorRationaleEn, null);
    assert.equal(curated[0].directorItemNotes, null);
    assert.equal(curated[0].aiSkippedReason, AI_CONSENT_REQUIRED_CODE);
    for (const v of curated[0].variants) {
      assert.equal(v.directorUsed, false);
      assert.equal(v.directorTitleKo, null);
      assert.equal(v.directorRationaleKo, null);
      assert.equal(v.directorItemNotes, null);
      assert.equal(v.aiSkippedReason, AI_CONSENT_REQUIRED_CODE);
    }
  });

  it('buildOutfitExplanation ignores director rationale and item notes when aiSkippedReason is set', () => {
    const explanation = buildOutfitExplanation({
      rec: {
        aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
        directorTitleKo: 'AI 비밀 제목',
        directorTitleEn: 'AI Secret Title',
        directorRationaleKo: 'AI가 만든 문구',
        directorRationaleEn: 'AI generated summary',
        directorItemNotes: { '1': { ko: 'AI 코트 설명', en: 'AI coat reason' } },
      },
      variant: {
        aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
        directorRationaleKo: 'AI 변주 문구',
        directorRationaleEn: 'AI variant summary',
        directorItemNotes: { '1': { ko: 'AI 변주 설명', en: 'AI variant reason' } },
      },
      equippedSlots: {
        outer: sampleGarments[0],
        top: sampleGarments[1],
        bottom: sampleGarments[2],
        shoes: sampleGarments[3],
      },
      weather: { reading: 'live', avgTemp: 12, tempMin: 8, tempMax: 16 },
      styleKey: 'business_casual',
    });

    assert.equal(explanation.aiSkippedReason, AI_CONSENT_REQUIRED_CODE);
    assert.ok(!explanation.overallSummaryKo.includes('AI가 만든 문구'));
    assert.ok(!explanation.overallSummaryKo.includes('AI 변주 문구'));
    assert.ok(!explanation.overallSummaryEn.includes('AI generated summary'));
    assert.ok(!explanation.overallSummaryEn.includes('AI variant summary'));
    assert.ok(!explanation.title.includes('AI 비밀 제목'));
    const outerReason = explanation.itemReasons.find((r) => r.slotKey === 'outer');
    assert.ok(outerReason);
    assert.ok(!outerReason.reasonKo.includes('AI 코트 설명'));
    assert.ok(!outerReason.reasonKo.includes('AI 변주 설명'));
    assert.ok(!outerReason.reasonEn.includes('AI coat reason'));
  });

  it('buildMorningLooks ignores directorTitleKo and directorTitleEn when aiSkippedReason is set', () => {
    const looks = buildMorningLooks([
      {
        id: 'commute',
        aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
        directorTitleKo: 'AI 아침 제목',
        directorTitleEn: 'AI Morning Title',
        presetLabelKo: '비즈니스 캐주얼',
        presetLabelEn: 'Business Casual',
        items: sampleGarments,
      },
    ]);

    assert.equal(looks.length, 1);
    assert.equal(looks[0].title, '비즈니스 캐주얼');
    assert.equal(looks[0].titleEn, '');
    assert.ok(!looks[0].title.includes('AI'));
  });
});

describe('UI caller refused-state source contracts', () => {
  it('AlwaysOnClosetAiSheet keeps the question in draft and shows a calm status notice', () => {
    const src = readRepo('src/components/ai/AlwaysOnClosetAiSheet.tsx');
    const noticeSrc = readRepo('src/components/ai/ClosetAiConsentNotice.tsx');
    assert.match(src, /clearAiConsentDeclineCooldown\(\)/);
    assert.match(
      src,
      /if \(isAiConsentRequiredError\(err\)\) \{\s*setMessages\(cleanPriorMessages\);\s*setDraft\(text\);\s*setConsentNotice\(/
    );
    assert.match(src, /<ClosetAiConsentNotice\s+message=\{consentNotice\}/);
    assert.match(noticeSrc, /data-closet-ai-consent-notice="true"/);
    assert.match(noticeSrc, /AI_CONSENT_REFUSED_COPY\.closetChat/);
  });

  it('AddGarmentModal switches to manual entry without failure toast or Sparkles badge', () => {
    const src = readRepo('src/components/AddGarmentModal.jsx');
    const matches = src.match(/isAiConsentRequiredError\(err\)/g) || [];
    assert.equal(matches.length, 4);
    assert.match(src, /AI_CONSENT_REFUSED_COPY\.garmentManual/);
    assert.match(src, /AI_CONSENT_REFUSED_COPY\.garmentLabelNoFront/);
    assert.match(src, /AI_CONSENT_REFUSED_COPY\.studioCutout/);
    assert.match(src, /\{analysisStatus === 'ready' && <Sparkles size=\{13\} \/>\}/);
  });

  it('NewAcquisitionWizard keeps inputs and renders a calm consent status notice with manual option', () => {
    const src = readRepo('src/components/NewAcquisitionWizard.jsx');
    const matches = src.match(/isAiConsentRequiredError\(err\)/g) || [];
    assert.equal(matches.length, 3);
    assert.match(src, /role=\{consentNotice \? 'status' : 'alert'\}/);
    assert.match(src, /data-acq-consent-notice=\{consentNotice \? 'true' : undefined\}/);
    assert.match(src, /onClick=\{onSwitchToExisting\}/);
  });

  it('LivePossessionCamera keeps camera ready and explains verification needs consent', () => {
    const src = readRepo('src/components/camera/LivePossessionCamera.tsx');
    assert.match(src, /clearAiConsentDeclineCooldown\(\)/);
    assert.match(src, /if \(isAiConsentRequiredError\(err\)\) \{/);
    assert.match(src, /setConsentRequired\(true\);\s*setCheckUnavailable\(false\);\s*setCameraStatus\('ready'\);/);
    assert.match(src, /AI_CONSENT_REFUSED_COPY\.liveCapture/);
    assert.match(src, /data-live-camera-consent-notice=\{consentRequired \? 'true' : undefined\}/);
  });

  it('OutfitStudioView and OutfitExplanationPopup propagate aiSkippedReason and hide Sparkles', () => {
    const studioSrc = readRepo('src/components/OutfitStudioView.jsx');
    const popupSrc = readRepo('src/components/studio/OutfitExplanationPopup.tsx');
    const skippedRefs = studioSrc.match(/aiSkippedReason:/g) || [];
    assert.equal(skippedRefs.length, 3);
    assert.match(studioSrc, /const aiSkipped = Boolean\(\s*variantObj\?\.aiSkippedReason/);
    assert.match(popupSrc, /\{!data\.aiSkippedReason && \(\s*<Sparkles/);
    assert.match(popupSrc, /data-ai-skipped-reason=\{data\.aiSkippedReason \|\| undefined\}/);
  });

  it('BatchGarmentUploadSheet shows calm consent copy and keeps manual category picking', () => {
    const src = readRepo('src/components/BatchGarmentUploadSheet.tsx');
    assert.match(src, /isAiConsentRequiredError\(err\)/);
    assert.match(src, /AI_CONSENT_REFUSED_COPY\.garmentManual/);
    assert.match(src, /item\.errorMessage \|\|/);
    assert.match(src, /BATCH_CATEGORY_OPTIONS\.map/);
    assert.match(src, /clearAiConsentDeclineCooldown\(\)/);
    assert.equal((src.match(/clearAiConsentDeclineCooldown\(\)/g) || []).length, 1);
  });
});
