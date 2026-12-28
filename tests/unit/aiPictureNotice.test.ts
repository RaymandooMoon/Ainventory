import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SITE_COPY } from '../../src/data/content.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const EXPECTED_SCREEN_KO = 'AI가 만든 그림입니다. 실제 모습과 다를 수 있습니다.';
const EXPECTED_SCREEN_EN = 'This picture was made by AI. The real look may differ.';
const EXPECTED_TERMS_KO =
  '피팅 그림은 AI가 만든 결과이며, 실제 옷의 크기나 입은 모습과 다를 수 있습니다.';
const EXPECTED_TERMS_EN =
  'Fitting pictures are made by AI and may differ from the real size or look of the garment.';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('AI fitting picture notice and terms', () => {
  it('defines the exact bilingual screen notice in the shared component and keeps it in normal wrapping flow', () => {
    const component = readRepoFile('src/components/common/AiPictureNotice.tsx');
    assert.ok(component.includes(EXPECTED_SCREEN_KO));
    assert.ok(component.includes(EXPECTED_SCREEN_EN));
    assert.ok(component.includes('tx(lang,'));
    assert.ok(component.includes('data-ai-picture-notice="true"'));
    assert.equal(/position\s*:\s*['"]?(absolute|fixed)/i.test(component), false);

    const noticeRule = readRepoFile('src/components/common/AiPictureNotice.css');
    assert.equal(/position\s*:\s*(absolute|fixed)/i.test(noticeRule), false);
    assert.equal(/white-space\s*:\s*nowrap/i.test(noticeRule), false);
    assert.equal(/text-overflow\s*:\s*ellipsis/i.test(noticeRule), false);
    assert.ok(/white-space\s*:\s*normal/i.test(noticeRule));

    const viewerCss = readRepoFile('src/components/Studio2DFittingViewer.css');
    const rowStart = viewerCss.indexOf('.studio-ai-picture-notice-row {');
    assert.ok(rowStart >= 0);
    const rowEnd = viewerCss.indexOf('}', rowStart);
    const rowRule = viewerCss.slice(rowStart, rowEnd);
    assert.equal(/position\s*:\s*(absolute|fixed)/i.test(rowRule), false);
    assert.ok(/flex\s*:\s*0\s+0\s+auto/i.test(rowRule));
  });

  it('shows the stage notice only when a finished AI picture is active and keeps existing estimated marks', () => {
    const viewer = readRepoFile('src/components/Studio2DFittingViewer.jsx');
    assert.ok(viewer.includes("import AiPictureNotice from './common/AiPictureNotice.tsx';"));
    assert.ok(
      viewer.includes(
        'resolvedAiImageUrl && stageMode === \'ai-vton\' && !canReturnToCharacter && !postLoginRevealActive'
      )
    );
    assert.ok(
      viewer.includes(
        "const showAiPictureNotice = Boolean(resolvedAiImageUrl && stageMode === 'ai-vton');"
      )
    );
    assert.ok(viewer.includes('data-has-ai-picture-notice={showAiPictureNotice ? \'true\' : \'false\'}'));

    const viewportOpenIdx = viewer.indexOf('<div className="studio-vton-stage-viewport">');
    const noticeRowIdx = viewer.indexOf('{showAiPictureNotice && (');
    assert.ok(viewportOpenIdx >= 0 && noticeRowIdx > viewportOpenIdx);
    const noticeBlock = viewer.slice(noticeRowIdx, noticeRowIdx + 180);
    assert.ok(noticeBlock.includes('<AiPictureNotice lang={resolvedLang} />'));

    const historyStart = viewer.indexOf('data-vton-history-popover="true"');
    const historyListIdx = viewer.indexOf('<div className="studio-vton-history-list">', historyStart);
    const historyEnd = viewer.indexOf('{/* Right Vertically Scrollable Worn-Slot Chips Dock', historyStart);
    assert.ok(historyStart >= 0 && historyListIdx > historyStart && historyEnd > historyListIdx);
    const historySection = viewer.slice(historyStart, historyEnd);
    const historyNoticeMatches = historySection.match(/<AiPictureNotice\b/g) || [];
    assert.equal(historyNoticeMatches.length, 1);
    assert.ok(historySection.indexOf('<AiPictureNotice') < historySection.indexOf('historyItems.map('));
    assert.ok(historySection.includes('historyItems.length === 0 ?'));

    const modalStart = viewer.indexOf('data-vton-original-modal="true"');
    const canvasStart = viewer.indexOf('studio-original-lightbox-canvas', modalStart);
    const modalEnd = viewer.indexOf('document.body', modalStart);
    assert.ok(modalStart >= 0 && canvasStart > modalStart && modalEnd > canvasStart);
    const modalSection = viewer.slice(modalStart, modalEnd);
    const imgEndIdx = modalSection.indexOf('/>', modalSection.indexOf('studio-original-lightbox-img'));
    const modalNoticeIdx = modalSection.indexOf('<AiPictureNotice');
    assert.ok(modalNoticeIdx > imgEndIdx);

    assert.ok(viewer.includes('data-vton-history-estimated="true"'));
    assert.ok(viewer.includes('평균 키와 몸무게로 그린 추정 그림이에요'));
    assert.ok(viewer.includes('Drawn with average height and weight (estimated)'));
  });

  it('shows the OOTD share-card preview notice only for a finished snapshot image and outside the frame', () => {
    const modal = readRepoFile('src/components/ResaleListingKitModal.tsx');
    const frameIdx = modal.indexOf('data-ootd-preview-card="true"');
    const noticeIdx = modal.indexOf('ootd-ai-picture-notice', frameIdx);
    const controlsIdx = modal.indexOf('data-ootd-ratio="9:16"', frameIdx);
    assert.ok(frameIdx >= 0 && noticeIdx > frameIdx && controlsIdx > noticeIdx);
    const snippet = modal.slice(noticeIdx - 80, noticeIdx + 80);
    assert.ok(snippet.includes('snapshotUrl ?'));
    assert.ok(snippet.includes('<AiPictureNotice lang={lang}'));
  });

  it('includes the exact AI fitting picture sentence in both app and site terms', () => {
    const appUi = readRepoFile('src/components/common/AppUI.jsx');
    const termsIdx = appUi.indexOf("doc === 'privacy' ?");
    const termsEnd = appUi.indexOf('export function LegalDisclosureModal(', termsIdx);
    assert.ok(termsIdx >= 0 && termsEnd > termsIdx);
    const termsBlock = appUi.slice(termsIdx, termsEnd);
    assert.ok(termsBlock.includes('3. AI 피팅 그림'));
    assert.ok(termsBlock.includes('3. AI Fitting Pictures'));
    assert.ok(termsBlock.includes(EXPECTED_TERMS_KO));
    assert.ok(termsBlock.includes(EXPECTED_TERMS_EN));

    assert.equal(SITE_COPY.ko.legal.termsSections[2]?.heading, '3. 미리보기 및 세탁 안내 참고 기준');
    assert.ok(SITE_COPY.ko.legal.termsSections[2]?.body.endsWith(EXPECTED_TERMS_KO));
    assert.equal(SITE_COPY.en.legal.termsSections[2]?.heading, '3. Preview & Care Guidance');
    assert.ok(SITE_COPY.en.legal.termsSections[2]?.body.endsWith(EXPECTED_TERMS_EN));
  });
});
