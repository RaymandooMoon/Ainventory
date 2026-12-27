/**
 * server/routes/adminCoreRoutes.js
 * ---------------------------------------------------------------------------
 * Core admin overview, user provisioning, RBAC role/override management,
 * demo reset, and newsletter subscriber administration routes.
 *
 * Autonomous runner policy: BLOCKED (^server/routes/(?:auth|admin|maps|newsletter)[A-Za-z0-9_-]*\.js$).
 */
import fs from 'node:fs';
import { listAuthenticityReview } from '../authenticity/authenticityService.js';
import db, {
  DB_DIALECT,
  DB_PATH,
  SQLITE_DRIVER,
  computeVerificationHash,
  hashPassword,
  seedIfEmpty,
  storage,
} from '../db.js';
import { isClosetKeyTaken } from '../closetService.js';
import {
  assignUserRole,
  getAdminContactEmail,
  hasPermission,
  listRbacOverview,
  resetUserPermissionOverrides,
  setUserPermissionOverrides,
  updateRolePermissions,
} from '../rbac.js';
import { normalizeGateEmail } from '../cbtGateService.js';
import { resolveSafeWebhookUrl } from '../newsletterNotifications.js';

function parsePositiveSubscriberId(rawId) {
  const id = Number(rawId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function handleAdminOverview(_req, res) {
  const users = await db
    .prepare(
      'SELECT id, username, email, display_name, role, default_closet, closet_name, verified_at, personal_color, body_shape, created_at FROM users ORDER BY id ASC'
    )
    .all();
  const [husbandRow, wifeRow, outfitsRow, wearLogsRow, checksRow] = await Promise.all([
    db.prepare("SELECT COUNT(*) as c FROM garments WHERE closet_owner = 'husband'").get(),
    db.prepare("SELECT COUNT(*) as c FROM garments WHERE closet_owner = 'wife'").get(),
    db.prepare('SELECT COUNT(*) as c FROM outfits').get(),
    db.prepare('SELECT COUNT(*) as c FROM wear_logs').get(),
    db.prepare('SELECT COUNT(*) as c FROM shopping_checks').get(),
  ]);
  const counts = {
    husbandGarments: Number(husbandRow?.c || 0),
    wifeGarments: Number(wifeRow?.c || 0),
    outfits: Number(outfitsRow?.c || 0),
    wearLogs: Number(wearLogsRow?.c || 0),
    shoppingChecks: Number(checksRow?.c || 0),
  };

  let dbSizeBytes = 0;
  try {
    if (DB_DIALECT !== 'postgres') dbSizeBytes = fs.statSync(DB_PATH).size;
  } catch {
    dbSizeBytes = 0;
  }

  return res.json({
    users,
    counts,
    system: {
      nodeVersion: process.version,
      platform: `${process.platform} (${process.arch})`,
      sqliteDriver: SQLITE_DRIVER,
      dbDialect: DB_DIALECT,
      storageMode: storage.mode,
      dbSizeKb: Math.round(dbSizeBytes / 1024),
      uptimeSec: Math.round(process.uptime()),
    },
  });
}

function validateAdminUserCredentials(body, deps) {
  const { username, password, display_name, displayName } = body || {};
  const resolvedDisplayName = String(display_name || displayName || '').trim();
  if (!username || !password || !resolvedDisplayName) {
    return { ok: false, status: 400, body: { error: '아이디, 비밀번호, 이름을 모두 입력해 주세요.' } };
  }
  const cleanU = deps.sanitizeSafeSlug(username, '');
  const pwStr = typeof password === 'string' ? password : String(password ?? '');
  if (!cleanU || cleanU.length < 2) {
    return { ok: false, status: 400, body: { error: '유효한 아이디를 입력해 주세요.' } };
  }
  if (pwStr.length < deps.limits.MIN_PASSWORD_LEN || pwStr.length > deps.limits.MAX_PASSWORD_LEN) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `비밀번호는 ${deps.limits.MIN_PASSWORD_LEN}자 이상 ${deps.limits.MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
      },
    };
  }
  return { ok: true, cleanU, pwStr, cleanDisplayName: resolvedDisplayName.slice(0, 60) };
}

async function validateAdminCreateUserInput(req, deps) {
  const body = req.body || {};
  const creds = validateAdminUserCredentials(body, deps);
  if (!creds.ok) return creds;

  const assignedRole = body.role === 'admin' ? 'admin' : body.role === 'site_demo' ? 'site_demo' : 'member';
  if (assignedRole === 'admin' && !hasPermission(req.user, 'admin:manage_roles')) {
    return {
      ok: false,
      status: 403,
      body: {
        error: '관리자 역할을 부여하려면 역할·권한 관리(admin:manage_roles) 권한이 필요합니다.',
        code: 'PERMISSION_DENIED',
        requiredPermission: 'admin:manage_roles',
        role: req.user?.role || 'guest',
        adminContactEmail: getAdminContactEmail(),
      },
    };
  }
  const rawCloset = body.default_closet || body.defaultCloset;
  const assignedCloset =
    assignedRole === 'site_demo'
      ? 'sample'
      : rawCloset && String(rawCloset).trim()
        ? String(rawCloset).trim()
        : `closet_${creds.cleanU}`;
  if (assignedRole !== 'site_demo' && (await isClosetKeyTaken(db, assignedCloset))) {
    return {
      ok: false,
      status: 409,
      body: { error: '이미 사용 중이거나 시스템 예약된 옷장 키입니다.', code: 'CLOSET_KEY_CONFLICT' },
    };
  }
  return {
    ok: true,
    ...creds,
    assignedRole,
    assignedCloset,
    userEmail: normalizeGateEmail(body.email) || `${creds.cleanU}@ainventory.kr`,
  };
}

async function handleAdminCreateUser(req, res, deps) {
  const input = await validateAdminCreateUserInput(req, deps);
  if (!input.ok) return res.status(input.status).json(input.body);

  const nowIso = new Date().toISOString();
  const vHash = computeVerificationHash(input.cleanU, input.userEmail, nowIso);
  try {
    const inserted = await db
      .prepare(`
        INSERT INTO users (
          username, email, password_hash, display_name, role, default_closet,
          closet_name, verified_at, verification_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.cleanU, input.userEmail, hashPassword(input.pwStr), input.cleanDisplayName,
        input.assignedRole, input.assignedCloset, `${input.cleanDisplayName}의 옷장`, nowIso, vHash
      );
    const insertedId = Number(inserted?.lastInsertRowid || 0);
    if (insertedId > 0) await assignUserRole(db, insertedId, input.assignedRole);
    return res.status(201).json({
      ok: true,
      id: insertedId,
      role: input.assignedRole,
      user: {
        id: insertedId,
        username: input.cleanU,
        email: input.userEmail,
        display_name: input.cleanDisplayName,
        displayName: input.cleanDisplayName,
        role: input.assignedRole,
        default_closet: input.assignedCloset,
      },
    });
  } catch (err) {
    const msg = String(err?.message || '');
    if (err?.code === '23505' || /UNIQUE constraint failed|duplicate key value/i.test(msg)) {
      return res.status(409).json({ error: '이미 존재하는 아이디입니다.' });
    }
    console.error('[Admin] Failed to create user:', msg);
    return res.status(500).json({ error: '사용자 생성 중 서버 오류가 발생했습니다.' });
  }
}

async function handleListRoles(_req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json(await listRbacOverview(db));
}

async function handleUpdateRolePermissions(req, res) {
  const result = await updateRolePermissions(db, req.params.roleCode, req.body?.permissions);
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json({ ok: true, roleCode: result.roleCode, permissions: result.permissions });
}

async function handleAssignUserRole(req, res) {
  const targetRole = req.body?.roleCode ?? req.body?.role;
  const result = await assignUserRole(db, req.params.userId, targetRole);
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json({
    ok: true,
    userId: result.userId,
    username: result.username,
    role: result.roleCode,
    permissions: result.permissions,
  });
}

async function handleSetUserPermissions(req, res) {
  const result = await setUserPermissionOverrides(db, req.params.userId, req.body?.overrides);
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json({
    ok: true,
    userId: result.userId,
    username: result.username,
    role: result.role,
    rolePermissions: result.rolePermissions,
    overrides: result.overrides,
    permissions: result.permissions,
  });
}

async function handleResetUserPermissions(req, res) {
  const result = await resetUserPermissionOverrides(db, req.params.userId);
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json({
    ok: true,
    userId: result.userId,
    username: result.username,
    role: result.role,
    rolePermissions: result.rolePermissions,
    overrides: result.overrides,
    permissions: result.permissions,
  });
}

async function handleResetDemo(_req, res) {
  await seedIfEmpty(true);
  return res.json({ ok: true });
}

async function handleListNewsletterSubscribers(_req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const [rows, countRows] = await Promise.all([
    db
      .prepare(
        `SELECT id, email, lang, source, status, consent_at, verified_at, created_at, updated_at, unsubscribed_at, reconfirm_requested_at
         FROM newsletter_subscribers
         ORDER BY created_at DESC, id DESC
         LIMIT 500`
      )
      .all(),
    db.prepare('SELECT status, COUNT(*) AS c FROM newsletter_subscribers GROUP BY status').all(),
  ]);

  let total = 0;
  let activeCount = 0;
  let pendingCount = 0;
  let unsubscribedCount = 0;
  for (const row of countRows) {
    const count = Number(row?.c || 0);
    total += count;
    if (row.status === 'subscribed') activeCount = count;
    else if (row.status === 'pending') pendingCount = count;
    else if (row.status === 'unsubscribed') unsubscribedCount = count;
  }

  return res.json({
    total,
    activeCount,
    pendingCount,
    unsubscribedCount,
    emailConfigured: Boolean(String(process.env.RESEND_API_KEY || '').trim()),
    webhookConfigured: Boolean(resolveSafeWebhookUrl(process.env.NEWSLETTER_WEBHOOK_URL)),
    subscribers: rows,
  });
}

const NEWSLETTER_UNSUBSCRIBE_SQL = `UPDATE newsletter_subscribers
  SET status = 'unsubscribed', unsubscribed_at = datetime('now'), reconfirm_requested_at = NULL,
      verification_code_hash = NULL, verification_token_hash = NULL, verification_expires_at = NULL,
      updated_at = datetime('now')
  WHERE id = ?`;

async function handlePatchNewsletterSubscriber(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const id = parsePositiveSubscriberId(req.params.id);
  if (!id) return res.status(400).json({ error: '유효하지 않은 구독자 ID입니다.', code: 'INVALID_ID' });

  if (req.body?.status === 'subscribed') {
    return res.status(409).json({
      error: '관리자가 직접 구독을 승인할 수 없어요. 확인 메일을 보내 본인이 눌러야 구독이 시작돼요.',
      code: 'NEWSLETTER_CONFIRMATION_REQUIRED',
    });
  }
  if (req.body?.status !== 'unsubscribed') {
    return res.status(400).json({
      error: '관리자는 수신 거부(unsubscribed) 상태로만 바꿀 수 있어요.',
      code: 'INVALID_STATUS',
    });
  }
  const existing = await db.prepare('SELECT id, email, status FROM newsletter_subscribers WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: '구독자를 찾을 수 없습니다.', code: 'NOT_FOUND' });

  await db.prepare(NEWSLETTER_UNSUBSCRIBE_SQL).run(id);
  const updated = await db
    .prepare(
      `SELECT id, email, lang, source, status, consent_at, verified_at, created_at, updated_at, unsubscribed_at, reconfirm_requested_at
       FROM newsletter_subscribers WHERE id = ?`
    )
    .get(id);
  return res.json({ ok: true, subscriber: updated });
}

async function handleSendNewsletterConfirmation(req, res, deps) {
  res.setHeader('Cache-Control', 'private, no-store');
  const id = parsePositiveSubscriberId(req.params.id);
  if (!id) {
    return res.status(400).json({
      ok: false,
      error: '유효하지 않은 구독자 ID입니다.',
      code: 'INVALID_ID',
    });
  }
  try {
    return await deps.newsletterSupport.sendAdminNewsletterConfirmation(req, res, {
      subscriberId: id,
      requestedByPerson: req.body?.requestedByPerson,
    });
  } catch (err) {
    console.error('[Admin Newsletter] Confirmation mail failed:', err?.code || err?.name || 'error');
    return res.status(500).json({
      ok: false,
      error: '확인 메일 발송 중 오류가 발생했습니다.',
      code: 'NEWSLETTER_CONFIRMATION_SEND_FAILED',
    });
  }
}

async function handleDeleteNewsletterSubscriber(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const id = parsePositiveSubscriberId(req.params.id);
  if (!id) return res.status(400).json({ error: '유효하지 않은 구독자 ID입니다.', code: 'INVALID_ID' });
  const info = await db.prepare('DELETE FROM newsletter_subscribers WHERE id = ?').run(id);
  if (Number(info?.changes || 0) === 0) {
    return res.status(404).json({ error: '구독자를 찾을 수 없습니다.', code: 'NOT_FOUND' });
  }
  return res.json({ ok: true, deletedId: id });
}

export function registerAdminCoreRoutes(router, deps) {
  const adminOnly = [deps.requireStrictUserAuth, deps.requireAdmin];
  const rbacManage = [
    deps.requireStrictUserAuth,
    deps.requirePermission('admin:manage_roles', '권한 관리 접근 권한이 필요합니다.'),
  ];

  router.get('/admin/overview', ...adminOnly, handleAdminOverview);
  router.get('/admin/authenticity/review', ...adminOnly, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ items: await listAuthenticityReview(db) });
  });
  router.post('/admin/users', ...adminOnly, (req, res) => handleAdminCreateUser(req, res, deps));

  router.get('/admin/roles', ...rbacManage, handleListRoles);
  router.put('/admin/roles/:roleCode/permissions', ...rbacManage, handleUpdateRolePermissions);
  router.put('/admin/users/:userId/role', ...rbacManage, handleAssignUserRole);
  router.put('/admin/users/:userId/permissions', ...rbacManage, handleSetUserPermissions);
  router.delete('/admin/users/:userId/permissions', ...rbacManage, handleResetUserPermissions);

  router.post('/admin/reset-demo', ...adminOnly, handleResetDemo);
  router.get('/admin/newsletter/subscribers', ...adminOnly, handleListNewsletterSubscribers);
  router.patch('/admin/newsletter/subscribers/:id', ...adminOnly, handlePatchNewsletterSubscriber);
  router.post(
    '/admin/newsletter/subscribers/:id/send-confirmation',
    ...adminOnly,
    (req, res) => handleSendNewsletterConfirmation(req, res, deps)
  );
  router.delete('/admin/newsletter/subscribers/:id', ...adminOnly, handleDeleteNewsletterSubscriber);
}
