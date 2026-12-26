// [UPM-HQ-01] HQ signup risk scoring and the signup pause switch (masterplan H)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { hqClientIpKey, resolveHqClientIp } from '../../server/hq/hqHttp.js';
import { HQ_COPY } from '../../src/hq/hqCopy.ts';
import { asksForAge, signupNoticeFor } from '../../src/hq/connect/signupNotice.ts';
import { decideHqSignup, isDisposableEmail, resolveHqSignupPolicy, scoreHqSignup } from '../../server/hq/hqAbuseGuard.js';

const NOW = new Date('2026-12-12T00:00:00.000Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

describe('scoreHqSignup', () => {
  it('gives an old GitHub account with a verified work email full marks', () => {
    assert.deepEqual(scoreHqSignup({ provider: 'github', email: 'dev@example.com', accountCreatedAt: daysAgo(900) }, NOW), { score: 100, reasons: [] });
  });

  it('marks down missing email, throwaway domains and brand-new accounts', () => {
    const noEmail = scoreHqSignup({ provider: 'github', email: null, accountCreatedAt: daysAgo(900) }, NOW);
    assert.equal(noEmail.score, 60);
    assert.deepEqual(noEmail.reasons, ['NO_VERIFIED_EMAIL']);
    const throwaway = scoreHqSignup({ provider: 'google', email: 'x@Mailinator.com' }, NOW);
    assert.deepEqual(throwaway, { score: 40, reasons: ['DISPOSABLE_EMAIL'] });
    const fresh = scoreHqSignup({ provider: 'github', email: 'a@b.dev', accountCreatedAt: daysAgo(2) }, NOW);
    assert.deepEqual(fresh, { score: 60, reasons: ['NEW_ACCOUNT'] });
    const young = scoreHqSignup({ provider: 'github', email: 'a@b.dev', accountCreatedAt: daysAgo(20) }, NOW);
    assert.deepEqual(young, { score: 80, reasons: ['YOUNG_ACCOUNT'] });
  });

  it('never goes below zero and ignores an unreadable account date', () => {
    assert.equal(scoreHqSignup({ provider: 'github', email: 'x@yopmail.com', accountCreatedAt: daysAgo(1) }, NOW).score, 0);
    assert.equal(scoreHqSignup({ provider: 'github', email: null, accountCreatedAt: daysAgo(0) }, NOW).score >= 0, true);
    assert.deepEqual(scoreHqSignup({ provider: 'github', email: 'a@b.dev', accountCreatedAt: 'not a date' }, NOW), { score: 100, reasons: [] });
  });

  it('matches throwaway domains exactly, including subdomains, but not lookalikes', () => {
    assert.equal(isDisposableEmail('a@mailinator.com'), true);
    assert.equal(isDisposableEmail('a@eu.mailinator.com'), true);
    assert.equal(isDisposableEmail('a@notmailinator.com'), false);
    assert.equal(isDisposableEmail('no-at-sign'), false);
    assert.equal(isDisposableEmail(null), false);
  });
});

describe('decideHqSignup', () => {
  it('always lets existing users back in, even while signups are paused', () => {
    const policy = resolveHqSignupPolicy({ HQ_SIGNUPS_PAUSED: '1', HQ_SIGNUP_RISK_BLOCK: '1' });
    assert.equal(decideHqSignup({ isNewUser: false, score: 0 }, policy), 'allow');
  });

  it('pauses new signups only with HQ_SIGNUPS_PAUSED=1', () => {
    assert.equal(decideHqSignup({ isNewUser: true, score: 100 }, resolveHqSignupPolicy({ HQ_SIGNUPS_PAUSED: '1' })), 'paused');
    assert.equal(decideHqSignup({ isNewUser: true, score: 100 }, resolveHqSignupPolicy({ HQ_SIGNUPS_PAUSED: 'true' })), 'allow');
  });

  it('only records risky signups unless HQ_SIGNUP_RISK_BLOCK=1', () => {
    assert.equal(decideHqSignup({ isNewUser: true, score: 10 }, resolveHqSignupPolicy({})), 'allow');
    assert.equal(decideHqSignup({ isNewUser: true, score: 10 }, resolveHqSignupPolicy({ HQ_SIGNUP_RISK_BLOCK: '1' })), 'review');
    assert.equal(decideHqSignup({ isNewUser: true, score: 50 }, resolveHqSignupPolicy({ HQ_SIGNUP_RISK_BLOCK: '1' })), 'allow');
  });
});

describe('hqClientIpKey', () => {
  it('keeps IPv4, unwraps IPv4-mapped IPv6 and buckets IPv6 by /64', () => {
    assert.equal(hqClientIpKey('203.0.113.7'), '203.0.113.7');
    assert.equal(hqClientIpKey('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(hqClientIpKey('2001:db8:abcd:12:1:2:3:4'), '2001:db8:abcd:12::/64');
    assert.equal(hqClientIpKey('2001:db8:abcd:12::99'), '2001:db8:abcd:12::/64');
    assert.equal(hqClientIpKey('2001:DB8::1'), '2001:db8:0:0::/64');
    assert.equal(hqClientIpKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
    assert.equal(hqClientIpKey('::1'), '0:0:0:0::/64');
    assert.equal(hqClientIpKey(undefined), 'unknown');
  });
});

describe('resolveHqClientIp', () => {
  const req = (xff: string | undefined, ip = '198.51.100.9') => ({ ip, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });

  it('uses req.ip when HQ_CLIENT_IP_HOPS is unset or invalid', () => {
    assert.equal(resolveHqClientIp(req('203.0.113.7, 104.16.0.1'), {}), '198.51.100.9');
    assert.equal(resolveHqClientIp(req('203.0.113.7, 104.16.0.1'), { HQ_CLIENT_IP_HOPS: 'abc' }), '198.51.100.9');
    assert.equal(resolveHqClientIp(req('203.0.113.7, 104.16.0.1'), { HQ_CLIENT_IP_HOPS: '0' }), '198.51.100.9');
  });

  it('reads the client the edge worker forwarded, counting hops from the right', () => {
    assert.equal(resolveHqClientIp(req('203.0.113.7, 104.16.0.1'), { HQ_CLIENT_IP_HOPS: '2' }), '203.0.113.7');
    assert.equal(resolveHqClientIp(req('spoof, 203.0.113.7, 104.16.0.1'), { HQ_CLIENT_IP_HOPS: '2' }), '203.0.113.7');
  });

  it('falls back to req.ip when the header has fewer entries than hops', () => {
    assert.equal(resolveHqClientIp(req('104.16.0.1'), { HQ_CLIENT_IP_HOPS: '2' }), '198.51.100.9');
    assert.equal(resolveHqClientIp(req(undefined), { HQ_CLIENT_IP_HOPS: '2' }), '198.51.100.9');
    assert.equal(resolveHqClientIp(req(' , 104.16.0.1'), { HQ_CLIENT_IP_HOPS: '2' }), '198.51.100.9');
  });
});

describe('signupNoticeFor', () => {
  it('explains a paused or refused signup on the connect page in both languages', () => {
    assert.equal(signupNoticeFor('?signup=paused', 'en'), HQ_COPY.en.signupPaused);
    assert.equal(signupNoticeFor('?signup=review', 'ko'), HQ_COPY.ko.signupReview);
    assert.equal(signupNoticeFor('?signup=age', 'ko'), HQ_COPY.ko.signupAge);
    assert.deepEqual(['?signup=age', '?signup=paused', ''].map(asksForAge), [true, false, false]);
    assert.equal(signupNoticeFor('?signup=other', 'en'), null);
    assert.equal(signupNoticeFor('', 'ko'), null);
  });

  it('explains cancelled or failed OAuth sign-in in both languages', () => {
    assert.equal(signupNoticeFor('?auth_error=cancelled', 'en'), HQ_COPY.en.authCancelled);
    assert.equal(signupNoticeFor('?auth_error=cancelled', 'ko'), HQ_COPY.ko.authCancelled);
    assert.equal(signupNoticeFor('?auth_error=failed', 'en'), HQ_COPY.en.authFailed);
    assert.equal(signupNoticeFor('?auth_error=failed', 'ko'), HQ_COPY.ko.authFailed);
    assert.equal(signupNoticeFor('?auth_error=unknown', 'en'), null);
  });
});
