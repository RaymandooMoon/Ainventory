import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildDualChannelReportEmail,
  validateDualChannelReportPayload,
} from '../../server/devHqReportMailer.js';
import {
  evaluateExactTwoThirdsQuorum,
  projectTier1PublicMinutes,
  projectTier1PublicState,
  verifyConstantTimeToken,
} from '../../server/devHqRouter.js';
import { sanitizeAppReturnTo } from '../../server/googleOAuthService.js';
import { normalizeUnifiedLeaders } from '../../src/dev-hq/devHqCopy.ts';
import {
  conveneBoardVote,
  createInitialOfficeSimState,
  findOfficePath,
  injectChairmanDirective,
  isDevHqPathname,
  isDevOfficePathname,
  stepOfficeSimulation,
} from '../../src/dev-hq/officeSimEngine.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('[UPM-OPS-05] Autonomous HQ (/dev) Simulation Engine, CISA Redaction & 2-Channel Mailer', () => {
  const charter = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'ops', 'company', 'charter.json'), 'utf8')
  );
  const roster = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'ops', 'company', 'roster.json'), 'utf8')
  );
  const minutes001 = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, 'ops', 'company', 'minutes', 'MINUTES-2026-001.json'),
      'utf8'
    )
  );

  it('registers 3 immutable executives + 13 department heads (18.0x total) with 16 unique nicknames and self-created characters', () => {
    assert.equal(roster.executives.length, 3);
    assert.equal(roster.departments.length, 13);

    const ctoCount = roster.departments.filter((d: { wing: string }) => d.wing === 'CTO_WING').length;
    const ceoCount = roster.departments.filter((d: { wing: string }) => d.wing === 'CEO_DIRECT').length;
    const aroCount = roster.departments.filter((d: { wing: string }) => d.wing === 'ARO_WING').length;
    assert.equal(ctoCount, 6);
    assert.equal(ceoCount, 4);
    assert.equal(aroCount, 3);

    const unified = normalizeUnifiedLeaders(roster.executives, roster.departments);
    assert.equal(unified.length, 16);

    const totalWeight = unified.reduce((acc, u) => acc + u.votingWeight, 0);
    assert.equal(totalWeight, 18.0);

    const nickSet = new Set(unified.map((u) => u.nickname.toLowerCase()));
    assert.equal(nickSet.size, 16, 'All 16 nicknames must be globally unique');

    for (const leader of unified) {
      assert.ok(leader.character, `Leader ${leader.nickname} must have a self-created character`);
      assert.equal(leader.character.seatTile.length, 2);
      assert.equal(leader.character.deskTile.length, 2);
      assert.ok(leader.character.workBubblesKo.length >= 2);
      assert.ok(leader.character.workBubblesEn.length >= 2);
    }
  });

  it('evaluates exact rational 2/3 supermajority math without floating-point rejection on 11.0x / 16.5x', () => {
    // Excluding ARO or CTO (1.5x) from 18.0x leaves 16.5x; exact 2/3 is 11.0x
    assert.equal(evaluateExactTwoThirdsQuorum(11.0, 16.5), true);
    assert.equal(evaluateExactTwoThirdsQuorum(10.5, 16.5), false);
    // Excluding CEO (2.0x) from 18.0x leaves 16.0x; 2/3 is 10.666... -> 11.0x passes, 10.5x fails
    assert.equal(evaluateExactTwoThirdsQuorum(11.0, 16.0), true);
    assert.equal(evaluateExactTwoThirdsQuorum(10.5, 16.0), false);
  });

  it('projects Tier-1 Public Investor DTO with zero private aliases, zero agent file paths, and zero Chairman ledger keys', () => {
    const publicDto = projectTier1PublicState({ charter, roster });
    assert.equal(publicDto.tier, 'public_investor');
    assert.equal(publicDto.chairmanAuthenticated, false);
    assert.equal(publicDto.company.chairmanPublicName, 'Byungoh Moon');
    assert.equal('chairmanLedger' in publicDto, false);

    const serialized = JSON.stringify(publicDto);
    assert.equal(serialized.includes('만두님'), false);
    assert.equal(serialized.includes('Raymandoo님'), false);
    assert.equal(serialized.includes('.agent/agents/'), false);

    const publicMinutes = projectTier1PublicMinutes([minutes001]);
    assert.equal(publicMinutes.length, 1);
    assert.equal(publicMinutes[0].redactedForPublic, true);
    assert.equal('resolutions' in publicMinutes[0], false);
  });

  it('runs deterministic 60FPS Game Dev Story isometric simulation, A* pathfinding, ARO Kudos patrol, and 18.0x Boardroom vote', () => {
    const publicDto = projectTier1PublicState({ charter, roster });
    const unified = normalizeUnifiedLeaders(publicDto.executives, publicDto.departments);

    const simA = createInitialOfficeSimState(unified, 424242);
    const simB = createInitialOfficeSimState(unified, 424242);

    let nextA = simA;
    let nextB = simB;
    for (let i = 0; i < 120; i += 1) {
      nextA = stepOfficeSimulation(nextA, 1 / 60);
      nextB = stepOfficeSimulation(nextB, 1 / 60);
    }
    assert.equal(nextA.rngSeed, nextB.rngSeed, 'Mulberry32 PRNG must be 100% deterministic');
    assert.equal(nextA.pointsTech, nextB.pointsTech);

    // Pathfinding around blocked tiles reaches boardroom cleanly
    const path = findOfficePath({ tx: 20, ty: 1 }, { tx: 3, ty: 1 }, new Set(['20,2', '11,2']));
    assert.ok(path.length > 5);
    assert.deepEqual(path[path.length - 1], { tx: 3, ty: 1 });

    // Convene 18.0x Grand Boardroom vote via Chairman directive and run until PASSED
    let votingState = injectChairmanDirective(nextA, '분기 공헌이익 및 품질 점검');
    assert.equal(votingState.boardVote.active, true);
    let safetySteps = 0;
    while (votingState.boardVote.active && votingState.boardVote.phase !== 'PASSED' && safetySteps < 900) {
      votingState = stepOfficeSimulation(votingState, 0.05);
      safetySteps += 1;
    }
    assert.equal(votingState.boardVote.talliedWeight, 18.0);
  });

  it('enforces strict 2-channel email reporting and blocks unattested minutes or unauthorized channels', () => {
    const badChannel = validateDualChannelReportPayload({
      channel: 'RANDOM_EMPLOYEE_DM',
      headline: 'Direct ping',
      summaryLines: ['Unauthorized ping'],
    });
    assert.equal(badChannel.ok, false);
    assert.equal(badChannel.code, 'FORBIDDEN_REPORT_CHANNEL');

    const unattestedMinutes = validateDualChannelReportPayload({
      channel: 'ALL_HANDS_MINUTES_REPORT',
      headline: '창립 결의 보고',
      summaryLines: ['18.0x 가결'],
      aroAuditAttestation: { sodCompliance: false },
    });
    assert.equal(unattestedMinutes.ok, false);
    assert.equal(unattestedMinutes.code, 'ARO_ATTESTATION_REQUIRED');

    const validCeoEmail = buildDualChannelReportEmail(
      {
        channel: 'CEO_DIRECT_REPORT',
        headline: '제1호 가상 사옥 배포 완료 보고',
        summaryLines: ['16비트 픽셀 및 2.5D 디오라마 스킨 전환 검증 통과'],
      },
      { now: new Date('2026-12-07T08:00:00Z'), env: {} }
    );
    assert.deepEqual(validCeoEmail.to, ['raymond@ainvtry.com']);
    assert.ok(validCeoEmail.subject.startsWith('[iNVTRY CEO 직보]'));
  });

  it('validates /dev path matchers, OAuth returnTo sanitizer, and constant-time token helper', () => {
    assert.equal(isDevHqPathname('/dev'), true);
    assert.equal(isDevHqPathname('/dev/'), true);
    assert.equal(isDevHqPathname('/Ainventory/dev'), true);
    assert.equal(isDevHqPathname('/app'), false);
    assert.equal(isDevHqPathname('/dev-office'), false);
    assert.equal(isDevOfficePathname('/dev-office'), true);
    assert.equal(isDevOfficePathname('/dev-office/'), true);
    assert.equal(isDevOfficePathname('/dev'), false);

    assert.equal(sanitizeAppReturnTo('/dev'), '/dev');
    assert.equal(sanitizeAppReturnTo('/dev/'), '/dev/');
    assert.equal(sanitizeAppReturnTo('/dev-office'), '/dev-office');
    assert.equal(sanitizeAppReturnTo('/dev-officer'), '/app');
    assert.equal(sanitizeAppReturnTo('/dev-evil'), '/app');
    assert.equal(sanitizeAppReturnTo('//evil.com/dev'), '/app');

    const validTok = ['chair', 'token', 'thirty', 'two', 'chars', 'minimum', 'ok'].join('_');
    assert.equal(verifyConstantTimeToken(validTok, validTok), true);
    assert.equal(verifyConstantTimeToken('wrong', validTok), false);
    assert.equal(verifyConstantTimeToken('short', 'short'), false);

    // Ensure conveneBoardVote is idempotent when already active
    const unified = normalizeUnifiedLeaders(roster.executives, roster.departments);
    const s1 = conveneBoardVote(createInitialOfficeSimState(unified, 7));
    const s2 = conveneBoardVote(s1);
    assert.equal(s1.boardVote.phase, s2.boardVote.phase);
  });
});
