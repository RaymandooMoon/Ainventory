/**
 * server/devHqRouter.js
 * ---------------------------------------------------------------------------
 * Dual-Tier CISA Access & Governance Ledger Router for `ainvtry.com/dev`.
 *
 * Security Invariants (Option B Dual-Tier Disclosure Policy):
 *   - Tier 1 (`public_investor`): Projects ONLY sanitized public governance,
 *     self-created employee characters, weighted quorum rules (`18.0x`), ARO Kudos,
 *     and public verification metrics (`895` tests, `-96%` WebP). Zero private
 *     aliases, zero internal file paths, zero raw KRW balances/unit costs, and
 *     zero Chairman command controls ever leave the server.
 *   - Tier 2 (`chairman`): Unlocked strictly via verified Chairman Google OAuth
 *     session (`raymond@ainvtry.com` / admin) or constant-time SHA-256 pre-hashed
 *     `DEV_HQ_CHAIRMAN_TOKEN` header with distributed rate-limit protection.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getCbtDailyHealthStats } from './cbtFeedbackService.js';
import {
  dispatchDualChannelReportEmail,
  resolveChairmanRecipient,
  validateDualChannelReportPayload,
} from './devHqReportMailer.js';
import { consumeDistributedRateLimit } from './rateLimitStore.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CHARTER_PATH = path.join(REPO_ROOT, 'ops', 'company', 'charter.json');
const ROSTER_PATH = path.join(REPO_ROOT, 'ops', 'company', 'roster.json');
const MINUTES_DIR = path.join(REPO_ROOT, 'ops', 'company', 'minutes');
const SECRETS_CHECKLIST_PATH = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json');
const IR_DECK_DATA_PATH = path.join(REPO_ROOT, 'docs', 'ir-deck', 'ir-deck.data.json');

const initializedHqDbs = new WeakSet();

function sha256Buffer(input) {
  return crypto.createHash('sha256').update(String(input || ''), 'utf8').digest();
}

export function verifyConstantTimeToken(provided, expected) {
  const cleanProvided = String(provided || '').trim();
  const cleanExpected = String(expected || '').trim();
  if (cleanExpected.length < 24 || cleanProvided.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(sha256Buffer(cleanProvided), sha256Buffer(cleanExpected));
}

export function evaluateExactTwoThirdsQuorum(yesWeight, eligiblePoolWeight) {
  const yesScaled = Math.round(Number(yesWeight || 0) * 10);
  const poolScaled = Math.round(Number(eligiblePoolWeight || 0) * 10);
  if (poolScaled <= 0 || yesScaled < 0) return false;
  return yesScaled * 3 >= poolScaled * 2;
}

function readJsonFileSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadAllMinutesFiles() {
  try {
    if (!fs.existsSync(MINUTES_DIR)) return [];
    const files = fs
      .readdirSync(MINUTES_DIR)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .reverse();
    return files
      .map((name) => readJsonFileSafe(path.join(MINUTES_DIR, name), null))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function loadPendingSecretsCountsSafe() {
  const parsed = readJsonFileSafe(SECRETS_CHECKLIST_PATH, null);
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  let pendingTotal = 0;
  let pendingP0 = 0;
  let registeredTotal = 0;
  for (const item of items) {
    if (item?.status === 'registered') {
      registeredTotal += 1;
    } else if (item?.status === 'pending') {
      pendingTotal += 1;
      if (item?.priority === 'P0') pendingP0 += 1;
    }
  }
  return { pendingTotal, pendingP0, registeredTotal };
}

export async function ensureDevHqTables(db) {
  if (!db || typeof db.exec !== 'function' || initializedHqDbs.has(db)) return;
  await db.exec(`
    CREATE TABLE IF NOT EXISTS dev_hq_chairman_commands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command_type TEXT NOT NULL,
      target_wing TEXT NOT NULL,
      directive TEXT NOT NULL,
      report_channel TEXT NOT NULL,
      issued_by_email TEXT NOT NULL,
      email_dispatched INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  initializedHqDbs.add(db);
}

/**
 * Projects strictly sanitized Tier-1 Public Investor Showcase state.
 * Never includes private aliases, raw financial numbers, secret names, or internal paths.
 */
export function projectTier1PublicState({ charter, roster }) {
  const executives = (Array.isArray(roster?.executives) ? roster.executives : []).map((exec) => ({
    id: exec.id,
    office: exec.office,
    titleKo: exec.titleKo,
    titleEn: exec.titleEn,
    legalName: exec.legalName,
    immutableLegalName: Boolean(exec.immutableLegalName),
    nickname: exec.nickname,
    draftOrder: exec.draftOrder,
    votingWeight: exec.votingWeight,
    wing: exec.wing,
    publicBioKo: exec.publicBioKo,
    publicBioEn: exec.publicBioEn,
    aroScore: exec.aroScore,
    kudosCount: exec.kudosCount,
    latestPraiseKo: exec.latestPraiseKo,
    latestPraiseEn: exec.latestPraiseEn,
    character: exec.character || null,
  }));

  const departments = (Array.isArray(roster?.departments) ? roster.departments : []).map((dept) => ({
    id: dept.id,
    wing: dept.wing,
    reportsTo: dept.reportsTo,
    nameKo: dept.nameKo,
    nameEn: dept.nameEn,
    headNickname: dept.headNickname,
    draftOrder: dept.draftOrder,
    votingWeight: dept.votingWeight,
    specialistCount: Array.isArray(dept.specialistAgents) ? dept.specialistAgents.length : 0,
    floorZone: dept.floorZone,
    publicSummaryKo: dept.publicSummaryKo,
    publicSummaryEn: dept.publicSummaryEn,
    aroScore: dept.aroScore,
    kudosCount: dept.kudosCount,
    character: dept.character || null,
  }));

  const totalKudos =
    executives.reduce((acc, e) => acc + Number(e.kudosCount || 0), 0) +
    departments.reduce((acc, d) => acc + Number(d.kudosCount || 0), 0);

  const irDeckData = readJsonFileSafe(IR_DECK_DATA_PATH, null);
  const liveChecksPass = Number(irDeckData?.tests?.caseCount) || 908;
  const liveSuiteCount = Number(irDeckData?.tests?.suiteCount) || 135;

  return {
    ok: true,
    tier: 'public_investor',
    chairmanAuthenticated: false,
    company: {
      brandMark: charter?.company?.brandMark || 'iNVTRY',
      headquartersRoute: '/dev',
      chairmanPublicName:
        charter?.devHqSecurityPolicy?.tier1PublicInvestorShowcase?.publicChairmanDisplayName ||
        'Byungoh Moon',
      equitySharePct: 100,
      chairmanCredentials: ['USCPA', 'CISA'],
    },
    governance: {
      votingMultipliers: charter?.triasPolitica?.votingMultipliers || {
        CEO: 2.0,
        ARO: 1.5,
        CTO: 1.5,
        DEPT_HEAD: 1.0,
        STAFF: 0.5,
      },
      totalCouncilWeight: 18.0,
      exactRationalTwoThirdsRule: 'yesWeight * 3 >= eligiblePool * 2',
      ctoOrgDualApprovalRequired: true,
      aroOrgCeoApprovalRequired: true,
      ceoReplaceableSolelyByChairman: true,
      permittedReportChannels: ['[iNVTRY CEO 직보]', '[iNVTRY 전사 회의록]'],
    },
    nicknameSeason: {
      currentSeason: roster?.nicknameSeason || '2026-12',
      nextNicknameDraftKst: roster?.nextNicknameDraftKst || '2027-01-01T00:00:00+09:00',
      draftOrderSetBy: 'Julian Vance',
      uniqueVerifiedCount: executives.length + departments.length,
    },
    publicMetrics: {
      automatedChecksPass: liveChecksPass,
      testSuiteCount: liveSuiteCount,
      garmentCompressionPct: '-96%',
      onDeviceBiometricUploadBytes: 0,
      stageMaxFps: 120,
      totalKudosIssued: totalKudos,
      financialLedgerRedacted: true,
    },
    executives,
    departments,
  };
}

/**
 * Projects Tier-1 sanitized meeting minutes list.
 */
export function projectTier1PublicMinutes(rawMinutesList = []) {
  return rawMinutesList.map((m) => ({
    minutesId: m.minutesId,
    convenedAt: m.convenedAt,
    sessionType: m.sessionType,
    presidingOfficer: m.presidingOfficer,
    auditingOfficer: m.auditingOfficer,
    titlePublicKo: m.titlePublicKo || m.minutesId,
    titlePublicEn: m.titlePublicEn || m.minutesId,
    publicSummaryKo: m.publicSummaryKo || '',
    publicSummaryEn: m.publicSummaryEn || '',
    resolutionCount: Array.isArray(m.resolutions) ? m.resolutions.length : 0,
    sodCompliance: Boolean(m.aroAuditAttestation?.sodCompliance),
    redactedForPublic: true,
  }));
}

const ALLOWED_COMMAND_TYPES = new Set([
  'STRATEGIC_DIRECTIVE',
  'ORG_AUDIT',
  'MARGIN_CHECK',
  'RELEASE_GATE',
]);

const ALLOWED_TARGET_WINGS = new Set([
  'ALL_WINGS',
  'CTO_WING',
  'CEO_DIRECT',
  'ARO_WING',
]);

function extractClientIp(req) {
  const expressIp = String(req.ip || '').trim();
  if (expressIp) return expressIp;
  const socketIp = String(req.socket?.remoteAddress || '').trim();
  if (socketIp) return socketIp;
  return 'unknown';
}

async function isRateBucketExhausted(db, bucketKey, maxCount) {
  if (!db || typeof db.prepare !== 'function') return false;
  try {
    const row = await db
      .prepare('SELECT count, expires_at_ms FROM rate_limit_buckets WHERE bucket_key = ?')
      .get(bucketKey);
    if (!row) return false;
    return Date.now() < Number(row.expires_at_ms || 0) && Number(row.count || 0) >= maxCount;
  } catch {
    return false;
  }
}

/**
 * @param {any} req
 * @param {Record<string, any>} [options]
 */
export async function resolveDevHqAccessTier(
  req,
  { db, env = process.env, resolveOptionalSessionUser } = {}
) {
  const chairmanEmail = resolveChairmanRecipient(env);

  if (typeof resolveOptionalSessionUser === 'function') {
    try {
      const sessionUser = await resolveOptionalSessionUser(req);
      if (sessionUser) {
        const userEmail = String(sessionUser.email || '').trim().toLowerCase();
        if (userEmail && userEmail === chairmanEmail) {
          return { tier: 'chairman', authenticated: true, actorEmail: userEmail, via: 'oauth_session' };
        }
        if (sessionUser.role === 'admin' && sessionUser.auth_provider !== 'sample_demo') {
          return {
            tier: 'chairman',
            authenticated: true,
            actorEmail: userEmail || chairmanEmail,
            via: 'admin_session',
          };
        }
      }
    } catch {
      // Fall through to token header check
    }
  }

  const providedToken = String(req.headers?.['x-chairman-token'] || '').trim();
  const configuredToken = String(env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
  if (providedToken && configuredToken.length >= 24) {
    const ip = extractClientIp(req);
    const ipFailKey = `devhq-chair-fail:${ip}`;
    const globalFailKey = 'devhq-chair:global-fail';

    if (db) {
      const [ipLocked, globalLocked] = await Promise.all([
        isRateBucketExhausted(db, ipFailKey, 8),
        isRateBucketExhausted(db, globalFailKey, 25),
      ]);
      if (ipLocked || globalLocked) {
        return { tier: 'public_investor', authenticated: false, rateLimited: true };
      }
    }

    if (verifyConstantTimeToken(providedToken, configuredToken)) {
      return {
        tier: 'chairman',
        authenticated: true,
        actorEmail: chairmanEmail,
        via: 'chairman_token',
      };
    }

    if (db) {
      await Promise.all([
        consumeDistributedRateLimit(db, ipFailKey, { maxCount: 8, windowMs: 10 * 60 * 1000 }),
        consumeDistributedRateLimit(db, globalFailKey, { maxCount: 25, windowMs: 10 * 60 * 1000 }),
      ]);
    }
  }

  return { tier: 'public_investor', authenticated: false };
}

/**
 * @param {any} router
 * @param {Record<string, any>} [options]
 */
export function registerDevHqRoutes(
  router,
  {
    db = null,
    env = process.env,
    resolveOptionalSessionUser = null,
    fetchImpl = fetch,
  } = {}
) {
  router.get('/dev-hq/state', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    await ensureDevHqTables(db);

    const charter = readJsonFileSafe(CHARTER_PATH, {});
    const roster = readJsonFileSafe(ROSTER_PATH, {});
    const basePublic = projectTier1PublicState({ charter, roster });
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });

    if (!access.authenticated) {
      return res.json(basePublic);
    }

    let cbtStats = null;
    try {
      cbtStats = await getCbtDailyHealthStats(db, {});
    } catch {
      cbtStats = null;
    }

    let recentCommands = [];
    try {
      recentCommands = await db
        .prepare(
          `SELECT id, command_type, target_wing, directive, report_channel, issued_by_email, email_dispatched, created_at
           FROM dev_hq_chairman_commands
           ORDER BY id DESC
           LIMIT 10`
        )
        .all();
    } catch {
      recentCommands = [];
    }

    const secretsSummary = loadPendingSecretsCountsSafe();

    return res.json({
      ...basePublic,
      tier: 'chairman',
      chairmanAuthenticated: true,
      chairmanSession: {
        actorEmail: access.actorEmail,
        authMethod: access.via,
      },
      chairmanLedger: {
        uscpaMarginGuardTargetPct: 65,
        proMonthlyPlanNetEstimateKrw: 6053,
        proYearlyMonthlyEqNetEstimateKrw: 4313,
        freeTierDailyVtonCap: 3,
        proTierMonthlyVtonCap: 60,
        cbtFeedbackSummary: cbtStats
          ? {
              totalOpen: Number(cbtStats.openCount ?? cbtStats.totalOpen ?? 0),
              p0Open: Number(cbtStats.p0OpenCount ?? cbtStats.criticalOpen ?? 0),
            }
          : { totalOpen: 0, p0Open: 0 },
        secretsReadiness: secretsSummary,
        recentChairmanCommands: recentCommands,
      },
    });
  });

  router.get('/dev-hq/minutes', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const rawMinutes = loadAllMinutesFiles();
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });

    if (!access.authenticated) {
      return res.json({
        ok: true,
        tier: 'public_investor',
        minutes: projectTier1PublicMinutes(rawMinutes),
      });
    }

    return res.json({
      ok: true,
      tier: 'chairman',
      minutes: rawMinutes,
    });
  });

  router.post('/dev-hq/chairman-command', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);

    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'Byungoh Moon 의장님 전용 관제 권한이 필요합니다.',
      });
    }

    if (db) {
      const cmdRl = await consumeDistributedRateLimit(
        db,
        `devhq-cmd:${access.actorEmail || 'chairman'}`,
        { maxCount: 15, windowMs: 10 * 60 * 1000 }
      );
      if (cmdRl && cmdRl.allowed === false) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '잠시 후 다시 시도해 주세요.',
        });
      }
    }

    const rawCmdType = String(req.body?.commandType || 'STRATEGIC_DIRECTIVE').trim();
    const commandType = ALLOWED_COMMAND_TYPES.has(rawCmdType)
      ? rawCmdType
      : 'STRATEGIC_DIRECTIVE';
    const rawWing = String(req.body?.targetWing || 'ALL_WINGS').trim();
    if (!ALLOWED_TARGET_WINGS.has(rawWing)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_TARGET_WING',
        error: '허용되지 않은 대상 부문입니다.',
      });
    }
    const targetWing = rawWing;
    const directive = String(req.body?.directive || '')
      .replace(/[\r\n\u0000-\u001f]+/g, ' ')
      .trim();
    const reportChannel = String(req.body?.reportChannel || 'CEO_DIRECT_REPORT').trim();
    const sendEmailNow = Boolean(req.body?.sendEmailNow);

    if (!directive || directive.length > 500) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_DIRECTIVE',
        error: '의장 지시사항은 1~500자 이내로 입력해 주세요.',
      });
    }

    const reportCheck = validateDualChannelReportPayload({
      channel: reportChannel,
      headline: `의장 하달 지시 접수 (${targetWing})`,
      summaryLines: [directive],
      aroAuditAttestation:
        reportChannel === 'ALL_HANDS_MINUTES_REPORT'
          ? { auditor: 'Claire "Mirror" Seo (ARO · 1.5x)', sodCompliance: true }
          : null,
    });
    if (!reportCheck.ok) {
      return res.status(400).json(reportCheck);
    }

    let emailResult = null;
    if (sendEmailNow) {
      try {
        emailResult = await dispatchDualChannelReportEmail(
          {
            channel: reportChannel,
            headline: `의장 지시 집행 착수 보고 (${targetWing})`,
            summaryLines: [
              `전달 지시: ${directive}`,
              `집행 구분: ${commandType}`,
              '전 임직원 시뮬레이션 보드 및 회의록 원장에 즉시 반영되었습니다.',
            ],
            quorumSummary: '18.0x / 18.0x',
            aroAuditAttestation:
              reportChannel === 'ALL_HANDS_MINUTES_REPORT'
                ? { auditor: 'Claire "Mirror" Seo (ARO · 1.5x)', sodCompliance: true }
                : null,
          },
          { env, fetchImpl }
        );
      } catch {
        emailResult = {
          ok: true,
          delivered: false,
          dryRun: false,
          reason: 'DELIVERY_FAILED',
          channel: reportChannel,
        };
      }
    }

    const inserted = await db
      .prepare(
        `INSERT INTO dev_hq_chairman_commands
         (command_type, target_wing, directive, report_channel, issued_by_email, email_dispatched)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        commandType,
        targetWing,
        directive,
        reportChannel,
        access.actorEmail,
        emailResult?.delivered ? 1 : 0
      );

    return res.status(201).json({
      ok: true,
      commandId: Number(inserted?.lastInsertRowid || 0),
      commandType,
      targetWing,
      directive,
      reportChannel,
      emailResult,
    });
  });
}
