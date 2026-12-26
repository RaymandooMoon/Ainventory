import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveCachePrefixForMutationPath } from '../../src/utils/offlineSync.ts';
import { resolveDefaultWeatherFields } from '../../src/components/calendar/calendarHelpers.js';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(import.meta.dirname, '../../', relPath), 'utf8');
}

describe('Wave 1 Non-UI Frontend & Offline Sync Core Fixes', () => {
  it('maps /calendar and legacy /wear-logs mutation paths to the /calendar cache prefix', () => {
    assert.equal(resolveCachePrefixForMutationPath('/calendar'), '/calendar');
    assert.equal(resolveCachePrefixForMutationPath('/calendar/42'), '/calendar');
    assert.equal(resolveCachePrefixForMutationPath('/calendar/42?closet=u1'), '/calendar');
    assert.equal(resolveCachePrefixForMutationPath('/wear-logs'), '/calendar');
    assert.equal(resolveCachePrefixForMutationPath('/garments/99'), '/garments');
    assert.equal(resolveCachePrefixForMutationPath('/outfits'), '/outfits');
  });

  it('uses atomic PATCH /calendar/:id on edit and fetches liveWeather in CalendarView.jsx', () => {
    const src = readRepoFile('src/components/CalendarView.jsx');
    assert.match(src, /await apiFetch\(`\/calendar\/\$\{existingEntry\.id\}`/);
    assert.match(src, /method:\s*'PATCH'/);
    assert.equal(
      src.includes('await apiFetch(`/calendar/${existingEntry.id}`, { method: \'DELETE\' });'),
      false,
      'CalendarView edit path must not fall back to destructive DELETE+POST'
    );
    assert.match(src, /\/weather\/recommendations\?closet=\$\{q\}&day_target=today/);
    assert.match(src, /liveWeather=\{liveWeather\}/);
  });

  it('auto-populates liveWeather in CalendarSlideOverDrawer.jsx when logging new entries', () => {
    const today = '2026-12-25';
    assert.deepEqual(resolveDefaultWeatherFields(null), { weatherKey: '', tempInput: '' });
    assert.deepEqual(resolveDefaultWeatherFields({ condition: '비 예보', tempCurrent: 13.4 }), {
      weatherKey: '',
      tempInput: '',
    });
    assert.deepEqual(
      resolveDefaultWeatherFields({ condition: '비 예보', tempCurrent: 13.4, date: today }, today, today),
      {
        weatherKey: 'rain',
        tempInput: '13',
      }
    );
    assert.deepEqual(
      resolveDefaultWeatherFields(
        { condition: '구름 조금', tempMin: 8, tempMax: 18, date: today },
        today,
        today
      ),
      {
        weatherKey: 'partly',
        tempInput: '13',
      }
    );

    const src = readRepoFile('src/components/calendar/CalendarSlideOverDrawer.jsx');
    assert.match(src, /resolveDefaultWeatherFields/);
    assert.match(src, /liveWeather = null/);
    assert.match(src, /const defaultWeather = resolveDefaultWeatherFields\(liveWeather,\s*selectedDate,\s*todayStr\)/);
  });

  it('enforces 4 live-camera-only inputs + LivePossessionCamera (zero gallery uploads) in AddGarmentModal.jsx', () => {
    const src = readRepoFile('src/components/AddGarmentModal.jsx');
    const fileInputMatches = src.match(/type="file"/g) || [];
    assert.equal(fileInputMatches.length, 4, 'Must only expose 4 camera-capture inputs (front/back/neck/care) with zero gallery inputs');
    assert.doesNotMatch(src, /CARBON_DOM_CONTRACT\.wardrobeGalleryInputId/);
    assert.match(src, /CARBON_DOM_CONTRACT\.wardrobeCameraInputId/);
    assert.match(src, /CARBON_DOM_CONTRACT\.wardrobeSubmitAddBtnId/);
    assert.match(src, /<LivePossessionCamera/);
    assert.match(src, /const requiresBackPhoto = false;/);
    assert.match(src, /realClosetKey=\{effectiveRealCloset\}/);
  });

  it('defaults official acquisitions to wishlist and requires live camera or receipt proof for owned closet saves in NewAcquisitionWizard.jsx', () => {
    const src = readRepoFile('src/components/NewAcquisitionWizard.jsx');
    assert.match(src, /defaultSaveTarget\s*=\s*'wishlist'/);
    assert.match(src, /data-official-save-target="wishlist"/);
    assert.match(src, /data-official-save-target="closet"/);
    assert.match(src, /data-official-ownership-proof-panel="true"/);
    assert.match(src, /data-official-proof-mode="live_camera"/);
    assert.match(src, /data-official-proof-mode="receipt"/);
    assert.match(src, /<LivePossessionCamera/);
    assert.match(src, /내 옷장에 바로 저장/);
  });

  it('exposes onTryInStudio callback and Try with My Closet button in StoreQuickCheckModal.tsx', () => {
    const src = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    assert.match(src, /export interface StoreQuickCheckStudioPayload/);
    assert.match(src, /onTryInStudio\?:/);
    assert.match(src, /data-store-check-try-studio-btn="true"/);
    assert.match(src, /내 옷과 바로 입어보기/);
    assert.match(src, /Try with My Closet/);
  });

  it('implements Stitch UI-1 B BatchGarmentUploadSheet (max 10, existing photos allowed, concurrency-2, opacity sync) and wires it in WardrobeView.jsx', () => {
    const sheetSrc = readRepoFile('src/components/BatchGarmentUploadSheet.tsx');
    const sheetCss = readRepoFile('src/components/BatchGarmentUploadSheet.css');
    const wardrobeSrc = readRepoFile('src/components/WardrobeView.jsx');

    assert.match(sheetSrc, /export const MAX_BATCH_UPLOAD_ITEMS = 10;/);
    assert.match(sheetSrc, /const PROCESSING_CONCURRENCY = 2;/);
    assert.match(sheetSrc, /data-batch-upload-sheet="true"/);
    assert.match(sheetSrc, /data-batch-target="closet"/);
    assert.match(sheetSrc, /data-batch-target="wishlist"/);
    assert.match(readRepoFile('src/services/batchUploadRows.ts'), /uploadSource: 'batch_existing_photo'/);
    assert.doesNotMatch(sheetSrc, /capture="environment"/);
    assert.match(sheetCss, /--hig-nav-bg-opacity/);
    assert.match(sheetCss, /--hig-overlay-blur/);
    assert.match(wardrobeSrc, /data-batch-upload-btn="true"/);
    assert.match(wardrobeSrc, /<BatchGarmentUploadSheet/);
  });

  it('implements Stitch UI-2 B Mindful Savings Bento & Horizontal Sleeper Gallery in StatsView and StatsEditorialRankings', () => {
    const statsSrc = readRepoFile('src/components/StatsView.jsx');
    const rankingsSrc = readRepoFile('src/components/stats/StatsEditorialRankings.jsx');

    assert.match(statsSrc, /apiFetch\(`\/analytics\?closet=\$\{q\}`\)/);
    assert.match(statsSrc, /data-stats-mindful-bento="true"/);
    assert.match(statsSrc, /중복 방지 절약액/);
    assert.match(statsSrc, /옷장 활용률/);
    assert.match(rankingsSrc, /data-stats-sleeper-gallery="true"/);
    assert.match(rankingsSrc, /오늘 코디하기/);
    assert.match(rankingsSrc, /중고 판매 글/);
    assert.match(rankingsSrc, /방치 의류 회수 예상액/);
  });

  it('wires Store Quick Check -> Studio Try-On, 1-tap Worn Today, and Onboarding Step 4 live starter capsule preview', () => {
    const appSrc = readRepoFile('src/App.jsx');
    const studioSrc = readRepoFile('src/components/OutfitStudioView.jsx');
    const studioSlotsSrc = readRepoFile('src/components/studio/outfitStudioSlots.ts');
    const flatLaySrc = readRepoFile('src/components/EditorialFlatLayBoard.jsx');
    const onboardingSrc = readRepoFile('src/components/onboarding/OnboardingWizardModal.tsx');

    assert.match(appSrc, /handleTryStoreCandidateInStudio/);
    assert.match(studioSrc, /buildInitialStudioSlots/);
    assert.match(studioSlotsSrc, /__pairingItems/);
    assert.match(studioSrc, /handleLogWornToday/);
    assert.match(flatLaySrc, /data-studio-worn-today-btn="true"/);
    assert.match(onboardingSrc, /data-onboarding-live-preview="true"/);
  });

  it('keeps all Wave 1 UI files free of forbidden Humanizer jargon', () => {
    const wave1UiFiles = [
      'src/components/BatchGarmentUploadSheet.tsx',
      'src/components/StatsView.jsx',
      'src/components/stats/StatsEditorialRankings.jsx',
      'src/components/NewAcquisitionWizard.jsx',
      'src/components/StoreQuickCheckModal.tsx',
    ];
    const forbidden = [/누끼/, /오류 로그/, /원천 차단/, /파편화된/, /effortlessly/i, /seamless/i];
    for (const rel of wave1UiFiles) {
      const text = readRepoFile(rel);
      for (const re of forbidden) {
        assert.equal(re.test(text), false, `${rel} matched forbidden Humanizer pattern ${re}`);
      }
    }
  });
});

it('skips removed photos during preparation and aborts only the removed request', async () => {
  const src = readRepoFile('src/components/BatchGarmentUploadSheet.tsx');
  const handlers = src.slice(src.indexOf('const runVisionAnalysisForRow'), src.indexOf('const handleCycleCategory'));
  const controllers = new Map<string, AbortController>();
  const requests: AbortSignal[] = [];
  const rows = await import('../../src/services/batchUploadRows.ts');
  const ref = <T,>(current: T) => ({ current });
  const { handleSelectFiles, handleRemoveItem } = runInNewContext(
    stripTypeScriptTypes(handlers) + '\n;({ handleSelectFiles, handleRemoveItem })',
    {
      ...rows,
      submittingRef: ref(false),
      savedIdsRef: ref(new Set()),
      queuedIdsRef: ref(new Set()),
      inFlightIdsRef: ref(new Set()),
      rowAttemptsRef: ref(rows.createBatchRowAttemptStore()),
      AbortController, analysisControllers: { current: controllers }, mountedRef: { current: true },
      queueEpochRef: { current: 0 }, useCallback: (fn: unknown) => fn, lang: 'en', items: [],
      submitting: false, PROCESSING_CONCURRENCY: 2, MAX_BATCH_UPLOAD_ITEMS: 10,
      triggerHaptic() {}, setItems() {}, tx() {}, prepareUploadPreview: () => 'preview',
      runCutoutWithTimeout: () => 'cutout',
      apiFetch: (_path: string, { signal }: RequestInit) => {
        requests.push(signal!);
        return new Promise((resolve) => signal!.addEventListener('abort', resolve));
      },
    }
  );
  handleSelectFiles({ target: { files: Array(3).fill({ type: 'image/jpeg' }) } });
  const [first, second, third] = controllers.keys();
  await Promise.resolve();
  handleRemoveItem(first);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 2);
  handleRemoveItem(second);
  assert.deepEqual(requests.map((signal) => signal.aborted), [true, false]);
  handleRemoveItem(third);
  assert.equal(requests[1].aborted, true);
});

it('resets unedited analysis fields and colorHex on front photo retake while keeping member values', () => {
  const src = readRepoFile('src/components/AddGarmentModal.jsx');
  const start = src.indexOf('const clearOfficialInfo = () => {');
  const end = src.indexOf('const handlePickPhoto = async (', start);
  assert.ok(start > 0 && end > start, 'Expected clearOfficialInfo and invalidatePhotoAnalysis block');

  const createState = (overrides: Record<string, unknown> = {}) => {
    const state: Record<string, unknown> = {
      webMatch: { found: true },
      officialImageCutout: 'data:image/png;base64,official',
      usingOfficialPhoto: true,
      webLookupStatus: 'applied_all',
      syncModalOpen: true,
      officialSourceUrl: 'https://example.com/item',
      cutoutSource: 'official_web',
      analysisStatus: 'ready',
      analysisNote: 'Pre-filled',
      labelSearchBusy: true,
      studioBusySide: 'front',
      cutoutStatusFront: 'processing_studio',
      cutoutStatusBack: 'ready_local',
      category: 'bottom',
      subcategory: 'trousers',
      name: 'Photo A Pants',
      colorName: 'Olive',
      colorHex: '#4E5E3A',
      material: 'Corduroy',
      textureFeel: 'structured',
      fit: 'wide',
      seasons: ['가을', '겨울'],
      thickness: 'thick',
      waterResistant: true,
      styleMood: 'casual',
      formality: 'casual',
      garmentDetails: {
        waist_type: 'elastic',
        belt_compatible: false,
        size_system: 'inch',
        waist_inch: 32,
      },
      fitNote: 'Photo A note',
      brand: 'LEMAIRE',
      productCode: 'PA1042',
      price: '1480000',
      purchaseStore: 'Official Store',
      size: '32',
      materialComposition: 'Cotton 98%',
      careTip: 'Cold wash',
      careProfileOverride: { washMethod: 'hand_wash' },
      ...overrides,
    };
    const set = (key: string) => (next: unknown) => {
      state[key] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(state[key]) : next;
    };
    const dirtyFieldsRef = { current: new Set<string>() };
    const officialFieldsRef = { current: new Set<string>() };
    const photoSeqRef = { current: 0 };
    const { clearOfficialInfo, invalidatePhotoAnalysis } = runInNewContext(
      `${src.slice(start, end)}\n;({ clearOfficialInfo, invalidatePhotoAnalysis })`,
      {
        dirtyFieldsRef,
        officialFieldsRef,
        photoSeqRef,
        frontCutout: null,
        backCutout: null,
        setWebMatch: set('webMatch'),
        setOfficialImageCutout: set('officialImageCutout'),
        setUsingOfficialPhoto: set('usingOfficialPhoto'),
        setWebLookupStatus: set('webLookupStatus'),
        setSyncModalOpen: set('syncModalOpen'),
        setOfficialSourceUrl: set('officialSourceUrl'),
        setCutoutSource: set('cutoutSource'),
        setAnalysisStatus: set('analysisStatus'),
        setAnalysisNote: set('analysisNote'),
        setLabelSearchBusy: set('labelSearchBusy'),
        setStudioBusySide: set('studioBusySide'),
        setCutoutStatusFront: set('cutoutStatusFront'),
        setCutoutStatusBack: set('cutoutStatusBack'),
        setCategory: set('category'),
        setSubcategory: set('subcategory'),
        setName: set('name'),
        setColorName: set('colorName'),
        setColorHex: set('colorHex'),
        setMaterial: set('material'),
        setTextureFeel: set('textureFeel'),
        setFit: set('fit'),
        setSeasons: set('seasons'),
        setThickness: set('thickness'),
        setWaterResistant: set('waterResistant'),
        setStyleMood: set('styleMood'),
        setFormality: set('formality'),
        setGarmentDetails: set('garmentDetails'),
        setFitNote: set('fitNote'),
        setBrand: set('brand'),
        setProductCode: set('productCode'),
        setPrice: set('price'),
        setPurchaseStore: set('purchaseStore'),
        setSize: set('size'),
        setMaterialComposition: set('materialComposition'),
        setCareTip: set('careTip'),
        setCareProfileOverride: set('careProfileOverride'),
      }
    ) as {
      clearOfficialInfo: () => void;
      invalidatePhotoAnalysis: (opts?: { replaced?: boolean }) => void;
    };
    return {
      state,
      dirtyFieldsRef,
      officialFieldsRef,
      photoSeqRef,
      clearOfficialInfo,
      invalidatePhotoAnalysis,
    };
  };

  const fullReset = createState();
  for (const field of ['color', 'price', 'purchaseStore']) {
    fullReset.officialFieldsRef.current.add(field);
    fullReset.dirtyFieldsRef.current.add(field);
  }
  fullReset.invalidatePhotoAnalysis({ replaced: true });

  assert.equal(fullReset.photoSeqRef.current, 1);
  assert.equal(fullReset.state.analysisStatus, 'idle');
  assert.equal(fullReset.state.analysisNote, '');
  assert.equal(fullReset.state.category, '');
  assert.equal(fullReset.state.subcategory, '');
  assert.equal(fullReset.state.name, '');
  assert.equal(fullReset.state.colorName, '');
  assert.equal(fullReset.state.colorHex, '');
  assert.equal(fullReset.state.material, '');
  assert.equal(fullReset.state.textureFeel, 'soft');
  assert.equal(fullReset.state.fit, 'relaxed');
  assert.deepEqual(JSON.parse(JSON.stringify(fullReset.state.seasons)), []);
  assert.equal(fullReset.state.thickness, 'medium');
  assert.equal(fullReset.state.waterResistant, false);
  assert.equal(fullReset.state.styleMood, 'minimal');
  assert.equal(fullReset.state.formality, 'smart');
  assert.deepEqual(JSON.parse(JSON.stringify(fullReset.state.garmentDetails)), {});
  assert.equal(fullReset.state.fitNote, '');
  assert.equal(fullReset.state.brand, '');
  assert.equal(fullReset.state.productCode, '');
  assert.equal(fullReset.state.price, '');
  assert.equal(fullReset.state.purchaseStore, '');
  assert.equal(fullReset.state.size, '');
  assert.equal(fullReset.state.materialComposition, '');
  assert.equal(fullReset.state.careTip, '');
  assert.equal(fullReset.state.careProfileOverride, null);
  assert.equal(fullReset.state.cutoutStatusFront, 'idle');

  const keepDirty = createState({
    category: 'outer',
    name: 'Member Name',
    colorName: 'Black',
    colorHex: '#1D1D1F',
    styleMood: 'formal',
    formality: 'formal',
  });
  for (const field of ['category', 'name', 'color', 'styleMood', 'size']) {
    keepDirty.dirtyFieldsRef.current.add(field);
  }
  keepDirty.invalidatePhotoAnalysis({ replaced: true });

  assert.equal(keepDirty.state.category, 'outer');
  assert.equal(keepDirty.state.subcategory, '');
  assert.equal(keepDirty.state.name, 'Member Name');
  assert.equal(keepDirty.state.colorName, 'Black');
  assert.equal(keepDirty.state.colorHex, '#1D1D1F');
  assert.equal(keepDirty.state.material, '');
  assert.equal(keepDirty.state.fit, 'relaxed');
  assert.equal(keepDirty.state.styleMood, 'formal');
  assert.equal(keepDirty.state.formality, 'formal');
  assert.equal(keepDirty.state.size, '32');
  assert.deepEqual(JSON.parse(JSON.stringify(keepDirty.state.garmentDetails)), {
    size_system: 'inch',
    waist_inch: 32,
  });
  assert.equal(keepDirty.state.brand, '');

  const officialOnly = createState();
  officialOnly.officialFieldsRef.current.add('color');
  officialOnly.dirtyFieldsRef.current.add('color');
  officialOnly.clearOfficialInfo();
  assert.equal(officialOnly.state.colorName, '');
  assert.equal(officialOnly.state.colorHex, '');

  const noReplace = createState();
  noReplace.invalidatePhotoAnalysis({ replaced: false });
  assert.equal(noReplace.photoSeqRef.current, 1);
  assert.equal(noReplace.state.analysisStatus, 'idle');
  assert.equal(noReplace.state.category, 'bottom');
  assert.equal(noReplace.state.colorHex, '#4E5E3A');

  const clone = <T,>(val: T): T => JSON.parse(JSON.stringify(val)) as T;
  const gdStart = src.indexOf("if (!dirty.has('garmentDetails') && a.garment_details");
  const gdEnd = src.indexOf("if (!dirty.has('fitNote')", gdStart);
  const cpStart = src.indexOf("if (!dirty.has('careProfile') && a.care_profile");
  const cpEnd = src.indexOf('if (a.background_quality?.hasClutterOrBodyPart)', cpStart);
  assert.ok(gdStart > 0 && gdEnd > gdStart, 'Expected garmentDetails analysis block');
  assert.ok(cpStart > 0 && cpEnd > cpStart, 'Expected careProfile analysis block');
  const applyAnalysisComposites = (
    target: ReturnType<typeof createState>,
    analysis: Record<string, unknown>
  ) => {
    const set = (key: string) => (next: unknown) => {
      target.state[key] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(target.state[key]) : next;
    };
    runInNewContext(`${src.slice(gdStart, gdEnd)}\n${src.slice(cpStart, cpEnd)}`, {
      dirty: target.dirtyFieldsRef.current,
      a: analysis,
      setGarmentDetails: set('garmentDetails'),
      setCareProfileOverride: set('careProfileOverride'),
    });
  };

  const perKey = createState({
    garmentDetails: {
      waist_type: 'elastic',
      belt_compatible: false,
      rise: 'high',
      length_profile: 'ankle',
    },
    careProfileOverride: {
      washMethod: 'dry_clean_only',
      waterTempC: 0,
      tumbleDry: 'no_tumble_flat',
      bleach: 'no_bleach',
      iron: 'low_cloth',
      colorBleedRisk: 'high',
      colorGroup: 'dark_vivid',
      needsLaundryNet: true,
      source: 'user_edited',
    },
  });
  perKey.dirtyFieldsRef.current.add('careProfile.needsLaundryNet');
  perKey.dirtyFieldsRef.current.add('garmentDetails.rise');
  perKey.invalidatePhotoAnalysis({ replaced: true });
  assert.deepEqual(clone(perKey.state.careProfileOverride), { needsLaundryNet: true });
  assert.deepEqual(clone(perKey.state.garmentDetails), { rise: 'high' });

  applyAnalysisComposites(perKey, {
    garment_details: {
      waist_type: 'zip_fly',
      belt_compatible: true,
      rise: 'low',
      length_profile: 'full',
    },
    care_profile: {
      washMethod: 'machine_normal',
      waterTempC: 40,
      tumbleDry: 'allowed',
      bleach: 'oxygen_only',
      iron: 'allowed',
      colorBleedRisk: 'low',
      colorGroup: 'white_light',
      needsLaundryNet: false,
      source: 'care_label_scan',
    },
  });
  assert.deepEqual(clone(perKey.state.careProfileOverride), {
    needsLaundryNet: true,
    washMethod: 'machine_normal',
    waterTempC: 40,
    tumbleDry: 'allowed',
    bleach: 'oxygen_only',
    iron: 'allowed',
    colorBleedRisk: 'low',
    colorGroup: 'white_light',
    source: 'care_label_scan',
  });
  assert.deepEqual(clone(perKey.state.garmentDetails), {
    rise: 'high',
    waist_type: 'zip_fly',
    belt_compatible: true,
    length_profile: 'full',
  });

  const onlyEditedIncoming = createState({
    careProfileOverride: { needsLaundryNet: true },
  });
  onlyEditedIncoming.dirtyFieldsRef.current.add('careProfile.needsLaundryNet');
  applyAnalysisComposites(onlyEditedIncoming, {
    care_profile: { needsLaundryNet: false, source: 'inferred' },
  });
  assert.deepEqual(clone(onlyEditedIncoming.state.careProfileOverride), { needsLaundryNet: true });

  const missingEditedKey = createState({
    garmentDetails: { waist_type: 'elastic' },
    careProfileOverride: { washMethod: 'hand_wash', source: 'inferred' },
  });
  missingEditedKey.dirtyFieldsRef.current.add('careProfile.needsLaundryNet');
  missingEditedKey.dirtyFieldsRef.current.add('garmentDetails.rise');
  missingEditedKey.invalidatePhotoAnalysis({ replaced: true });
  assert.equal(missingEditedKey.state.careProfileOverride, null);
  assert.deepEqual(clone(missingEditedKey.state.garmentDetails), {});

  const legacyDraft = createState({
    garmentDetails: { waist_type: 'elastic', belt_compatible: false },
    careProfileOverride: { washMethod: 'hand_wash', needsLaundryNet: true, source: 'user_edited' },
  });
  legacyDraft.dirtyFieldsRef.current.add('careProfile');
  legacyDraft.dirtyFieldsRef.current.add('garmentDetails');
  legacyDraft.invalidatePhotoAnalysis({ replaced: true });
  assert.deepEqual(clone(legacyDraft.state.careProfileOverride), {
    washMethod: 'hand_wash',
    needsLaundryNet: true,
    source: 'user_edited',
  });
  assert.deepEqual(clone(legacyDraft.state.garmentDetails), {
    waist_type: 'elastic',
    belt_compatible: false,
  });
  applyAnalysisComposites(legacyDraft, {
    garment_details: { waist_type: 'zip_fly', rise: 'low' },
    care_profile: { washMethod: 'machine_normal', waterTempC: 40 },
  });
  assert.deepEqual(clone(legacyDraft.state.careProfileOverride), {
    washMethod: 'hand_wash',
    needsLaundryNet: true,
    source: 'user_edited',
  });
  assert.deepEqual(clone(legacyDraft.state.garmentDetails), {
    waist_type: 'elastic',
    belt_compatible: false,
  });

  const sizeAndDetail = createState({
    garmentDetails: {
      waist_type: 'elastic',
      belt_compatible: false,
      rise: 'high',
      size_system: 'inch',
      waist_inch: 32,
    },
  });
  sizeAndDetail.dirtyFieldsRef.current.add('size');
  sizeAndDetail.dirtyFieldsRef.current.add('garmentDetails.rise');
  sizeAndDetail.invalidatePhotoAnalysis({ replaced: true });
  assert.deepEqual(clone(sizeAndDetail.state.garmentDetails), {
    rise: 'high',
    size_system: 'inch',
    waist_inch: 32,
  });
  applyAnalysisComposites(sizeAndDetail, {
    garment_details: {
      waist_type: 'zip_fly',
      belt_compatible: true,
      rise: 'low',
      size_system: 'kr',
      waist_inch: 30,
    },
  });
  assert.deepEqual(clone(sizeAndDetail.state.garmentDetails), {
    rise: 'high',
    size_system: 'inch',
    waist_inch: 32,
    waist_type: 'zip_fly',
    belt_compatible: true,
  });

  const detailStart = src.indexOf('const updateDetailField = (key, value) => {');
  const detailEnd = src.indexOf('const handleSubmit = async (', detailStart);
  assert.ok(detailStart > 0 && detailEnd > detailStart, 'Expected updateDetailField block');
  const detailDirty = new Set<string>();
  let detailState: Record<string, unknown> = {};
  const { updateDetailField } = runInNewContext(
    `${src.slice(detailStart, detailEnd)}\n;({ updateDetailField })`,
    {
      markDirty: (field: string) => {
        detailDirty.add(field);
      },
      WAIST_TYPE_OPTIONS: [{ key: 'elastic', defaultBelt: false }],
      analysisStatus: 'ready',
      setAnalysisNote: () => {},
      setGarmentDetails: (next: unknown) => {
        detailState =
          typeof next === 'function'
            ? (next as (prev: Record<string, unknown>) => Record<string, unknown>)(detailState)
            : (next as Record<string, unknown>);
      },
      dirtyFieldsRef: { current: detailDirty },
      setName: () => {},
      syncGarmentNameWithWaistType: (name: string) => name,
      lang: 'en',
    }
  ) as { updateDetailField: (key: string, value: unknown) => void };
  updateDetailField('rise', 'mid');
  assert.deepEqual(Array.from(detailDirty), ['garmentDetails.rise']);
  updateDetailField('waist_type', 'elastic');
  assert.deepEqual(Array.from(detailDirty), [
    'garmentDetails.rise',
    'garmentDetails.waist_type',
    'garmentDetails.belt_compatible',
  ]);
  assert.deepEqual(clone(detailState), {
    rise: 'mid',
    waist_type: 'elastic',
    belt_compatible: false,
  });

  assert.doesNotMatch(src, /markDirty\('careProfile'\)/);
  assert.doesNotMatch(src, /markDirty\('garmentDetails'\)/);
  assert.match(src, /markDirty\('careProfile\.washMethod'\)/);
  assert.match(src, /markDirty\('careProfile\.waterTempC'\)/);
  assert.match(src, /markDirty\('careProfile\.tumbleDry'\)/);
  assert.match(src, /markDirty\('careProfile\.needsLaundryNet'\)/);
  assert.match(src, /markDirty\('careProfile\.colorBleedRisk'\)/);

  assert.match(
    src,
    /\{category && \(\s*<button\s+type="submit"\s+className="hig-capture-save-btn"\s+data-step0-save-btn="true"/
  );
});
