import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveNearbyCareErrorMessage } from '../../src/utils/garmentCareEngine.ts';
import { englishGarmentName, localizeClosetName, localizeUserName } from '../../src/utils/i18n.ts';

const ROOT = path.resolve(process.cwd());

describe('Step 2 sample demo care map, account settings, care archive & i18n', () => {
  it('resolves a single localized nearby care error message for sample and member accounts', () => {
    const sampleKo = resolveNearbyCareErrorMessage({
      rawMessage: '사이트 데모 권한에서는 지도·장소 배경 API를 사용할 수 없습니다.',
      isSampleAccount: true,
      lang: 'ko',
    });
    const sampleEn = resolveNearbyCareErrorMessage({
      rawMessage: '사이트 데모 권한에서는 지도·장소 배경 API를 사용할 수 없습니다.',
      isSampleAccount: true,
      lang: 'en',
    });
    assert.ok(sampleKo.includes('회원가입'));
    assert.equal(/[가-힣]/.test(sampleEn), false);
    assert.ok(sampleEn.toLowerCase().includes('sign-up'));

    const inferredSampleEn = resolveNearbyCareErrorMessage({
      rawMessage: '사이트 데모 권한에서는 지도·장소 배경 API를 사용할 수 없습니다.',
      isSampleAccount: false,
      lang: 'en',
    });
    assert.equal(inferredSampleEn, sampleEn);

    const memberEnFromKo = resolveNearbyCareErrorMessage({
      rawMessage: '주변 세탁·수선소를 불러오지 못했습니다.',
      isSampleAccount: false,
      lang: 'en',
    });
    assert.equal(/[가-힣]/.test(memberEnFromKo), false);

    const memberKoFromNetwork = resolveNearbyCareErrorMessage({
      rawMessage: 'Failed to fetch',
      isSampleAccount: false,
      lang: 'ko',
    });
    assert.ok(/[가-힣]/.test(memberKoFromNetwork));
  });

  it('hides empty results and black map in NearbyCareMapModal when request fails', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/NearbyCareMapModal.jsx'), 'utf8');
    assert.ok(src.includes('resolveNearbyCareErrorMessage'));
    assert.ok(src.includes('data-nearby-map-placeholder="true"'));
    assert.ok(src.includes('data-nearby-care-error="true"'));
    assert.ok(src.includes('{!requestFailed && !isSampleAccount && ('));
    assert.equal(src.includes('dark:bg-neutral-900'), false);
    assert.equal(src.includes('API key is configured'), false);
  });

  it('hides Change Password and Delete Account for site_demo while keeping Exit Demo', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/AccountSettingsSheet.jsx'), 'utf8');
    assert.ok(src.includes('const isSampleAccount = Boolean(user?.isSampleDemo || isSiteDemo);'));
    assert.ok(src.includes('const canChangePassword = !isSampleAccount && !isEmbedDemo;'));
    assert.ok(src.includes('const canDeleteAccount = !isSampleAccount && !isEmbedDemo;'));
    assert.ok(src.includes('{canChangePassword && ('));
    assert.ok(src.includes('{canDeleteAccount && ('));
    assert.ok(src.includes('id="account-logout-btn"'));
    assert.ok(src.includes("tx(lang, '데모 종료 및 로그인 화면으로 이동', 'Exit Demo & Go to Sign In')"));
  });

  it('localizes garment names in WardrobeCareArchiveSheet and translates 사이트 데모 to Site Demo', () => {
    assert.equal(localizeUserName('사이트 데모', 'en'), 'Site Demo');
    assert.equal(localizeUserName('사이트 데모', 'ko'), '사이트 데모');
    assert.equal(localizeClosetName('사이트 데모의 옷장', 'en'), "Site Demo's Closet");
    assert.equal(
      englishGarmentName({ name: '블랙 크롭 레더 모토 라이더 자켓' }),
      'Cropped Black Leather Moto Jacket'
    );

    const archiveSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/WardrobeCareArchiveSheet.tsx'),
      'utf8'
    );
    assert.ok(archiveSrc.includes("lang === 'en' ? englishGarmentName(g) : g.name"));
  });
});
