import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FACE_PHOTO_NOTICE, SITE_COPY } from '../../src/data/content.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('public AI-processing consent disclosures match live server behavior', () => {
  it('site/public/privacy/index.html covers all six AI flows, consent-only sending, fallback, and withdrawal in KO and EN', () => {
    const html = readText('site/public/privacy/index.html');

    // Effective date and posted date preserved
    assert.ok(html.includes('시행일 2027년 1월 25일 (2026년 12월 26일 공고'));
    assert.ok(html.includes('Effective January 25, 2027 (posted December 26, 2026'));

    const koRequired = [
      '아래 2절의 모든 AI 기능은 앱에서 동의한 경우에만',
      '온보딩 추정',
      '실사 피팅',
      '연령대는 보내지 않습니다',
      '옷 등록·인식',
      '상품 링크',
      '상표·세탁 라벨',
      '화면 캡처',
      '오늘의 코디 제안',
      '옷장 목록',
      '장소 이름',
      '퍼스널 컬러',
      '체형 분류',
      '옷장 질문 대화',
      '이전 대화',
      '실물·구매 확인',
      '라이브 촬영 사진',
      '구매 영수증 사진',
      '확인됨으로 표시하지 않습니다',
      '사용 제보',
      '오류 기록',
      '옷 직접 입력',
      '기기 내 배경 제거',
      '규칙 기반 코디 제안',
      '플랫레이 룩북',
      '사진으로 옷 인식',
      '직접 연결한 AI 계정이 있으면 그 계정으로는 계속 쓸 수 있습니다.',
      '계정 설정에서 언제든 동의를 철회',
    ];
    for (const token of koRequired) {
      assert.ok(html.includes(token), `Missing KO privacy disclosure token: ${token}`);
    }

    const enRequired = [
      'all AI features listed in section 2 send data through our server to Google Gemini only after you agree in the app',
      'Onboarding estimate',
      'Realistic try-on',
      'Your age group is not sent',
      'Garment recognition',
      'product links',
      'neck and care tags',
      'screenshots',
      'Daily outfit advice',
      'closet list',
      'place name',
      'personal color',
      'body-shape category',
      'Closet chat',
      'conversation history',
      'Item verification',
      'live capture photos',
      'receipt photos',
      'not marked as verified',
      'Feedback reports',
      'error lines',
      'type in clothes by hand',
      'remove backgrounds on your device',
      'rule-based looks from weather and your closet',
      'flat-lay lookbook',
      'photo recognition',
      'If you connect your own AI account, you can keep using it without this consent.',
      'withdraw consent anytime in Account Settings',
    ];
    for (const token of enRequired) {
      assert.ok(html.includes(token), `Missing EN privacy disclosure token: ${token}`);
    }

    // Old unconditional wording removed
    assert.ok(!html.includes('옷·영수증·케어 라벨 사진을 Gemini로 분석해'));
    assert.ok(!html.includes('garment, receipt and care-label photos are analyzed by Gemini'));
    assert.ok(!html.includes('Garment analysis and Closet AI send data only when you use them'));
    assert.ok(!html.includes('옷 등록 사진 분석과 옷장 AI는 해당 기능을 쓰지 않으면 전송되지 않습니다'));
  });

  it('src/data/content.ts FACE_PHOTO_NOTICE and legal.privacySections cover all six flows in KO and EN', () => {
    for (const lang of ['ko', 'en'] as const) {
      const privacyJson = JSON.stringify(SITE_COPY[lang].legal.privacySections);
      assert.ok(FACE_PHOTO_NOTICE[lang].includes('Google Gemini'));
      assert.ok(privacyJson.includes('Google Gemini'));
    }

    const koPrivacy = JSON.stringify(SITE_COPY.ko.legal.privacySections);
    for (const token of [
      '온보딩 추정',
      '실사 피팅',
      '신체 · 프로필 정보',
      '옷 등록 · 인식',
      '상품 링크',
      '상표 · 세탁 라벨',
      '화면 캡처',
      '오늘의 코디 제안',
      '옷장 목록',
      '장소 이름',
      '퍼스널 컬러',
      '옷장 질문 대화',
      '이전 대화',
      '실물 · 구매 확인',
      '라이브 촬영 사진',
      '구매 영수증 사진',
      '옷 직접 입력',
      '기기 내 배경 제거',
      '규칙 기반 코디 제안',
      '플랫레이 룩북',
      '철회',
    ]) {
      assert.ok(koPrivacy.includes(token), `Missing KO content.ts privacy token: ${token}`);
    }

    const enPrivacy = JSON.stringify(SITE_COPY.en.legal.privacySections);
    for (const token of [
      'onboarding estimation',
      'realistic try-on',
      'body and profile details',
      'garment recognition',
      'product links',
      'neck and care tags',
      'screenshots',
      'daily outfit advice',
      'closet list',
      'place name',
      'personal color',
      'closet chat',
      'conversation history',
      'item verification',
      'live capture photos',
      'receipt photos',
      'type in clothes by hand',
      'remove backgrounds on your device',
      'rule-based looks from weather and your closet',
      'flat-lay lookbook',
      'withdraw consent anytime in Account Settings',
    ]) {
      assert.ok(enPrivacy.includes(token), `Missing EN content.ts privacy token: ${token}`);
    }
  });

  it('docs/STORE_SUBMISSION_CHECKLIST.md reflects consent gating across all six Gemini paths', () => {
    const checklist = readText('docs/STORE_SUBMISSION_CHECKLIST.md');
    for (const token of [
      '온보딩 추정',
      '실사 피팅',
      '옷 등록·인식',
      '오늘의 코디 제안',
      '옷장 질문 대화',
      '실물·구매 확인',
      'All Google Gemini features send data only after the user agrees once in the app',
      'receipt photos are saved without being checked or marked verified',
      'Consent can be withdrawn anytime in Account Settings.',
    ]) {
      assert.ok(checklist.includes(token), `Missing checklist token: ${token}`);
    }
    assert.ok(!checklist.includes('Garment photo analysis and Closet AI chat also use Google Gemini.'));
  });
});
