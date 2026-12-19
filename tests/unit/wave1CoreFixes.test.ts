import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveCachePrefixForMutationPath } from '../../src/utils/offlineSync.ts';
import { resolveDefaultWeatherFields } from '../../src/components/calendar/calendarHelpers.ts';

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

  it('uses atomic PATCH /calendar/:id on edit and fetches liveWeather in CalendarView.tsx', () => {
    const src = readRepoFile('src/components/CalendarView.tsx');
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

  it('auto-populates liveWeather in CalendarSlideOverDrawer.tsx when logging new entries', () => {
    assert.deepEqual(resolveDefaultWeatherFields(null), { weatherKey: 'clear', tempInput: '' });
    assert.deepEqual(resolveDefaultWeatherFields({ condition: '비 예보', tempCurrent: 13.4 }), {
      weatherKey: 'rain',
      tempInput: '13',
    });
    assert.deepEqual(resolveDefaultWeatherFields({ condition: '구름 조금', tempMin: 8, tempMax: 18 }), {
      weatherKey: 'partly',
      tempInput: '13',
    });

    const src = readRepoFile('src/components/calendar/CalendarSlideOverDrawer.tsx');
    assert.match(src, /resolveDefaultWeatherFields/);
    assert.match(src, /liveWeather = null/);
    assert.match(src, /const defaultWeather = resolveDefaultWeatherFields\(liveWeather\)/);
  });

  it('enforces 4 live-camera-only inputs + LivePossessionCamera (zero gallery uploads) in AddGarmentModal.tsx', () => {
    const src = readRepoFile('src/components/AddGarmentModal.tsx');
    const fileInputMatches = src.match(/type="file"/g) || [];
    assert.equal(fileInputMatches.length, 4, 'Must only expose 4 camera-capture inputs (front/back/neck/care) with zero gallery inputs');
    assert.doesNotMatch(src, /CARBON_DOM_CONTRACT\.wardrobeGalleryInputId/);
    assert.match(src, /CARBON_DOM_CONTRACT\.wardrobeCameraInputId/);
    assert.match(src, /CARBON_DOM_CONTRACT\.wardrobeSubmitAddBtnId/);
    assert.match(src, /<LivePossessionCamera/);
    assert.match(src, /const requiresBackPhoto = false;/);
    assert.match(src, /realClosetKey=\{effectiveRealCloset\}/);
  });

  it('defaults official acquisitions to wishlist and requires live camera or receipt proof for owned closet saves in NewAcquisitionWizard.tsx', () => {
    const src = readRepoFile('src/components/NewAcquisitionWizard.tsx');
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

  it('implements Stitch UI-1 B BatchGarmentUploadSheet (max 10, existing photos allowed, concurrency-2, opacity sync) and wires it in WardrobeView.tsx', () => {
    const sheetSrc = readRepoFile('src/components/BatchGarmentUploadSheet.tsx');
    const sheetCss = readRepoFile('src/components/BatchGarmentUploadSheet.css');
    const wardrobeSrc = readRepoFile('src/components/WardrobeView.tsx');

    assert.match(sheetSrc, /export const MAX_BATCH_UPLOAD_ITEMS = 10;/);
    assert.match(sheetSrc, /const PROCESSING_CONCURRENCY = 2;/);
    assert.match(sheetSrc, /data-batch-upload-sheet="true"/);
    assert.match(sheetSrc, /data-batch-target="closet"/);
    assert.match(sheetSrc, /data-batch-target="wishlist"/);
    assert.match(sheetSrc, /batch_existing_photo/);
    assert.doesNotMatch(sheetSrc, /capture="environment"/);
    assert.match(sheetCss, /--hig-nav-bg-opacity/);
    assert.match(sheetCss, /--hig-overlay-blur/);
    assert.match(wardrobeSrc, /data-batch-upload-btn="true"/);
    assert.match(wardrobeSrc, /<BatchGarmentUploadSheet/);
  });

  it('implements Stitch UI-2 B Mindful Savings Bento & Horizontal Sleeper Gallery in StatsView and StatsEditorialRankings', () => {
    const statsSrc = readRepoFile('src/components/StatsView.tsx');
    const rankingsSrc = readRepoFile('src/components/stats/StatsEditorialRankings.tsx');

    assert.match(statsSrc, /apiFetch(?:<[^>]+>)?\(`\/analytics\?closet=\$\{q\}`\)/);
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
    const studioSrc = readRepoFile('src/components/OutfitStudioView.tsx');
    const studioSlotsSrc = readRepoFile('src/components/studio/outfitStudioSlots.ts');
    const flatLaySrc = readRepoFile('src/components/EditorialFlatLayBoard.tsx');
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
      'src/components/StatsView.tsx',
      'src/components/stats/StatsEditorialRankings.tsx',
      'src/components/NewAcquisitionWizard.tsx',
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
