import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import workerHandler from '../../worker/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Wave 5 Async VTON Wiring, Live PG SDKs, E-Commerce Disclosure & .well-known App Links', () => {
  it('serves /.well-known/apple-app-site-association and assetlinks.json with strict application/json from Cloudflare Worker', async () => {
    const env = {
      APPLE_TEAM_ID: 'TEAM998877',
      ANDROID_SHA256_CERT_FINGERPRINT: 'AA:BB:CC:DD:EE:FF',
    };

    const aasaRes = await workerHandler.fetch(
      new Request('https://ainvtry.com/.well-known/apple-app-site-association'),
      env,
      { waitUntil() {} }
    );
    assert.equal(aasaRes.status, 200);
    assert.match(String(aasaRes.headers.get('content-type')), /application\/json/);
    const aasaJson = (await aasaRes.json()) as {
      applinks: { details: Array<{ appIDs: string[] }> };
    };
    assert.deepEqual(aasaJson.applinks.details[0].appIDs, ['TEAM998877.com.ainventory.app']);

    const assetRes = await workerHandler.fetch(
      new Request('https://ainvtry.com/.well-known/assetlinks.json'),
      env,
      { waitUntil() {} }
    );
    assert.equal(assetRes.status, 200);
    assert.match(String(assetRes.headers.get('content-type')), /application\/json/);
    const assetJson = (await assetRes.json()) as Array<{
      target: { package_name: string; sha256_cert_fingerprints: string[] };
    }>;
    assert.equal(assetJson[0].target.package_name, 'com.ainventory.app');
    assert.deepEqual(assetJson[0].target.sha256_cert_fingerprints, ['AA:BB:CC:DD:EE:FF']);

    // Static fallback manifests exist under both public/ and site/public/
    for (const rel of [
      'public/.well-known/apple-app-site-association',
      'public/.well-known/assetlinks.json',
      'site/public/.well-known/apple-app-site-association',
      'site/public/.well-known/assetlinks.json',
    ]) {
      assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), true, `Missing ${rel}`);
      JSON.parse(readRepoFile(rel));
    }
  });

  it('wires requestVtonViaAsyncQueue and resumeActiveVtonJobIfAny across vton2DService.ts and App.jsx', () => {
    // vton2DService.ts is a barrel; the implementation lives in src/services/vton2d/*.ts
    const vtonModuleDir = 'src/services/vton2d';
    const vtonSrc = [
      readRepoFile('src/services/vton2DService.ts'),
      ...fs
        .readdirSync(path.join(REPO_ROOT, vtonModuleDir))
        .filter((name) => name.endsWith('.ts'))
        .sort()
        .map((name) => readRepoFile(`${vtonModuleDir}/${name}`)),
    ].join('\n');
    assert.match(vtonSrc, /export async function requestVtonViaAsyncQueue/);
    assert.match(vtonSrc, /export async function resumeActiveVtonJobIfAny/);
    assert.match(vtonSrc, /await requestVtonViaAsyncQueue\(/);

    const appSrc = readRepoFile('src/App.jsx');
    assert.match(appSrc, /resumeActiveVtonJobIfAny/);
    assert.match(appSrc, /billingResult !== 'success' && billingResult !== 'fail'/);
    assert.match(appSrc, /\/billing\/confirm/);
  });

  it('wires Toss Payments v2 & PortOne v2 live checkout SDKs and E-Commerce Act refund disclosure in ProSubscriptionModal.tsx', () => {
    const src = readRepoFile('src/components/ProSubscriptionModal.tsx');
    assert.match(src, /https:\/\/js\.tosspayments\.com\/v2\/standard/);
    assert.match(src, /https:\/\/cdn\.portone\.io\/v2\/browser-sdk\.js/);
    assert.match(src, /data-pro-legal-disclosure="true"/);
    for (const removed of [
      '자동 갱신되며',
      '7일 이내 청약철회',
      '전액 환불',
      '언제든 1탭 해지',
      'Renews automatically',
      'Full refund within 7 days',
      'Cancel anytime in 1 tap',
    ]) {
      assert.equal(src.includes(removed), false, `Removed promise still present: ${removed}`);
    }
    assert.match(src, /자동 갱신되지 않고/);
    assert.match(src, /한 번 결제돼요/);
    assert.match(src, /관련 법령에 따라/);
    assert.match(src, /does not renew automatically/);
    assert.match(src, /pay once for one period/);
    assert.match(src, /applicable law/);
    assert.match(src, /raymond@ainvtry\.com/);

    // Humanizer UI check on disclosure section
    const startIdx = src.indexOf('data-pro-legal-disclosure="true"');
    const legalChunk = src.slice(startIdx, startIdx + 500);
    for (const forbidden of ['누끼', '모달', '원천 차단', '파편화된', '혁신적', 'effortlessly', 'seamless', 'leverage']) {
      assert.equal(legalChunk.includes(forbidden), false, `Forbidden copy found: ${forbidden}`);
    }
  });
});
