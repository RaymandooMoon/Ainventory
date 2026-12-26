import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  fetchInvestorBrief,
  getInvestorBriefLoadError,
  getInvestorLockError,
  lockInvestorSession,
  type InvestorBriefData,
} from '../../src/site/hud/investorRoomClient.ts';

const MOCK_BRIEF: InvestorBriefData = {
  revenueNote: 'Confidential note',
  revenuePillars: [],
  businessModel: {
    eyebrow: 'EYEBROW',
    headline: 'HEADLINE',
    funnelTitle: 'FUNNEL',
    funnelSteps: [],
    costTitle: 'COST',
    marginValue: 'VALUE',
    marginLabel: 'LABEL',
    costDefenses: [],
    footnote: 'FOOTNOTE',
  },
};

describe('Investor Data Room brief fetch & lock helpers', () => {
  it('returns the investor brief on 200 { ok: true, brief } with same-origin credentials', async () => {
    let seenUrl = '';
    let seenCreds: RequestCredentials | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenCreds = init?.credentials;
      return new Response(JSON.stringify({ ok: true, brief: MOCK_BRIEF }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const brief = await fetchInvestorBrief('ko', mockFetch);
    assert.deepEqual(brief, MOCK_BRIEF);
    assert.equal(seenUrl, '/api/investor/brief?lang=ko');
    assert.equal(seenCreds, 'same-origin');
  });

  it('returns null when /api/investor/brief fails with non-2xx, missing brief, ok:false, bad JSON, or network error', async () => {
    const cases: Array<typeof fetch> = [
      async () => new Response('Unauthorized', { status: 401 }),
      async () => new Response('Server Error', { status: 500 }),
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async () =>
        new Response(JSON.stringify({ ok: false, brief: MOCK_BRIEF }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async () =>
        new Response('not-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ];

    for (const mockFetch of cases) {
      assert.equal(await fetchInvestorBrief('en', mockFetch), null);
    }
  });

  it('returns bilingual investor brief load errors (Korean in 해요 style)', () => {
    const koAfterUnlock = getInvestorBriefLoadError('ko', true);
    const koReopen = getInvestorBriefLoadError('ko', false);
    const enAfterUnlock = getInvestorBriefLoadError('en', true);
    const enReopen = getInvestorBriefLoadError('en', false);

    assert.ok(koAfterUnlock.includes('인증은 됐지만'));
    assert.ok(koAfterUnlock.includes('주세요.'));
    assert.ok(koReopen.includes('불러오지 못했어요'));
    assert.ok(enAfterUnlock.includes('Verified'));
    assert.ok(enReopen.includes('Could not load'));
  });

  it('locks the session only when POST /api/investor/logout answers { ok: true }', async () => {
    let seenUrl = '';
    let seenMethod = '';
    let seenCreds: RequestCredentials | undefined;
    const okFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenMethod = String(init?.method ?? '');
      seenCreds = init?.credentials;
      return new Response(JSON.stringify({ ok: true, unlocked: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    assert.equal(await lockInvestorSession(okFetch), true);
    assert.equal(seenUrl, '/api/investor/logout');
    assert.equal(seenMethod, 'POST');
    assert.equal(seenCreds, 'same-origin');

    for (const body of [null, '<!doctype html>', '{}', '{"ok":false}', '{"ok":"true"}']) {
      assert.equal(await lockInvestorSession(async () => new Response(body, { status: 200 })), false, String(body));
    }
    assert.equal(
      await lockInvestorSession(async () => new Response('fail', { status: 500 })),
      false
    );
    assert.equal(
      await lockInvestorSession(async () => new Response('forbidden', { status: 403 })),
      false
    );
    assert.equal(
      await lockInvestorSession(async () => {
        throw new TypeError('Network down');
      }),
      false
    );
  });

  it('returns bilingual investor lock errors (Korean in 해요 style)', () => {
    assert.ok(getInvestorLockError('ko').includes('잠그지 못했어요'));
    assert.ok(getInvestorLockError('ko').includes('주세요.'));
    assert.ok(getInvestorLockError('en').includes('Could not lock'));
  });

  it('drops every answer that was asked for before the lock, and clears what could not be loaded', () => {
    const hud = readFileSync(new URL('../../src/site/hud/SpecsAboutHud.tsx', import.meta.url), 'utf8');
    const lock = hud.split('const handleInvestorLock')[1].split('};')[0];
    assert.ok(lock.indexOf('investorAccessRef.current += 1') < lock.indexOf('lockInvestorSession()'));
    const load = hud.split("fetch('/api/investor/status'")[1].split('}, [interaction.aboutSubtab, lang]')[0];
    assert.equal(load.split('if (isStale()) return;').length, 3);
    assert.ok(load.indexOf('setInvestorBrief(brief);') < load.indexOf('if (brief)'));
    const unlock = hud.split('const handleInvestorUnlockSubmit')[1].split('const handleInvestorLock')[0];
    assert.ok(unlock.indexOf('const access = investorAccessRef.current;') < unlock.indexOf("fetch('/api/investor/unlock'"));
    assert.match(unlock, /if \(!res \|\| access !== investorAccessRef\.current\) return;/);
    assert.equal(lock.split('investorAccessRef.current += 1').length, 3, 'before the call and once it is locked');
    // One at a time: a session opened late would outlive the lock.
    assert.match(unlock, /investorCallRef\.current\.then\(/);
    assert.match(lock, /investorCallRef\.current\.then\(\(\) => lockInvestorSession\(\)\)/);
    assert.match(unlock, /await fetchInvestorBrief\(lang\);\s*if \(access !== investorAccessRef\.current\) return;/);
  });
});
