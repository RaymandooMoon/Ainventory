/**
 * server/routes/shoppingRoutes.js
 * ---------------------------------------------------------------------------
 * Offline shopping duplicate-check analysis, history, and decision endpoints.
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: EDITABLE domain router (scripts/cbt-approved-dev-runner.mjs).
 */

import { filterActiveClosetGarments } from '../../src/shared/garmentStatus.js';
import {
  getStudioSeedImageForGarment,
  resolveManifestSlotAndGlb,
} from '../../src/shared/garmentTaxonomy.js';
import {
  CLOSET_ACCESS_REVOKED_CODE,
  CLOSET_ACCESS_REVOKED_MESSAGE_EN,
  CLOSET_ACCESS_REVOKED_MESSAGE_KO,
  buildClosetWriteOptions,
  createClosetAccessRevokedError,
  getAuthorizedClosetsForUser,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
  withClosetWrite,
} from '../closetService.js';
import { buildShoppingDecisionA2uiSurface } from '../a2uiDecisionBuilder.js';
import db from '../db.js';
import { analyzeShoppingCandidate } from '../engine.js';
import { enqueuePendingUploadUrls } from '../pendingStorageDeletionService.js';
import { awardProgressionXp } from '../progressionService.js';
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';
import { findReadableUploadRow } from '../uploadAccess.js';

const CURRENT_MEMBER_SQL = `EXISTS (
  SELECT 1 FROM closet_members cm
  JOIN closets c ON c.id = cm.closet_id
  WHERE c.closet_key = garments.closet_owner AND cm.user_id = ?
)`;

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerShoppingRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    MAX_SHOPPING_ANALYSES_PER_WINDOW,
    resolveAuthorizedClosets,
    saveDataUrlImage,
    parseGarmentRow,
    buildClosetInClause,
    canWriteClosetOwner,
  } = deps;

  /**
   * @param {unknown} raw
   * @returns {number | null}
   */
  function parsePositiveSafeIntId(raw) {
    if (typeof raw === 'number') {
      return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!/^\d+$/.test(trimmed)) return null;
      const num = Number(trimmed);
      return Number.isSafeInteger(num) && num > 0 ? num : null;
    }
    return null;
  }

  // Offline Shopping Assistant (Supports both authenticated users AND read-only X-Demo-Mode: sample!)
  router.post('/shopping/analyze', async (req, res) => {
    const shopRate = checkRateLimit(
      `shopanalyze:${req.user?.id || req.ip || 'local'}`,
      MAX_SHOPPING_ANALYSES_PER_WINDOW
    );
    if (!shopRate.allowed) {
      return res.status(429).json({
        error: `중복 판독 요청이 너무 많습니다. ${shopRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: shopRate.retryAfterSec,
      });
    }
    const isSampleGuestMode = Boolean(
      req.isSampleGuest || req.isSampleDemo || req.headers['x-demo-mode'] === 'sample'
    );

    const requestedClosetRaw = isSampleGuestMode
      ? req.body?.closet_owner || 'sample'
      : req.body?.closet_owner || req.user?.defaultCloset;
    const rawCloset =
      !isSampleGuestMode && isWishlistClosetKey(requestedClosetRaw)
        ? req.user?.defaultCloset
        : requestedClosetRaw;

    const shouldPersistHistory = !isSampleGuestMode && req.body?.save_history !== false;
    const authz = resolveAuthorizedClosets(req, rawCloset, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    if (shouldPersistHistory) {
      const write = resolveAuthorizedClosets(req, rawCloset, { mode: 'write' });
      if (!write.ok) return res.status(write.status).json({ error: write.error });
    }

    const closetOwner = isSampleGuestMode ? 'sample' : authz.primaryCloset;
    if (isSampleGuestMode && rawCloset && String(rawCloset) !== 'sample') {
      return res.status(403).json({ error: '샘플 체험 모드에서는 샘플 옷장만 비교할 수 있습니다.' });
    }

    const {
      candidate_name = '매장 촬영 새 옷',
      category = 'top',
      subcategory = '',
      color_name = '',
      color_hex = '',
      price = 0,
      image_data,
      image_url,
    } = req.body || {};

    const imageSource = image_data || image_url;
    // A garment the member can see now, such as one on their own wishlist, can be compared with
    // another of their closets.
    const storedPictureUrl =
      !isSampleGuestMode &&
      Number(req.user?.id) > 0 &&
      typeof imageSource === 'string' &&
      imageSource.trim().startsWith('/uploads/') &&
      (await findReadableUploadRow(
        db,
        [closetOwner, ...(req.userClosetAuth?.allReadable || [])],
        imageSource.trim()
      ))
        ? imageSource.trim()
        : null;
    const uploadRes = storedPictureUrl
      ? { ok: true, url: storedPictureUrl }
      : await saveDataUrlImage(imageSource, closetOwner, '/seed/store-navy-sweater.jpg', {
          persistToDisk: shouldPersistHistory,
        });
    if (!uploadRes.ok) {
      return res.status(uploadRes.status).json({ error: uploadRes.error });
    }
    const savedUrl = uploadRes.url;
    const newlyUploadedUrl =
      shouldPersistHistory &&
      typeof imageSource === 'string' &&
      imageSource.trim().startsWith('data:') &&
      savedUrl.startsWith('/uploads/')
        ? savedUrl
        : null;

    let cleanName = '매장 촬영 새 옷';
    let cleanCategory = 'top';
    let cleanSubcategory = '';
    let cleanColorName = '';
    let cleanColorHex = '';
    let cleanPrice = 0;
    let analysis;
    let checkId = null;

    try {
      // The picture work above can take a while. Read the member's closets again, so someone who was
      // removed in the meantime gets nothing from the shared closet.
      const closetAuth =
        !isSampleGuestMode && closetOwner !== 'sample' && Number(req.user?.id) > 0
          ? await getAuthorizedClosetsForUser(
              db,
              /** @type {any} */ (req).userRow || req.user,
              req.user.role
            )
          : null;
      if (
        closetAuth &&
        (req.userClosetAuth?.sharedClosets || []).includes(closetOwner) &&
        !closetAuth.sharedClosets.includes(closetOwner)
      ) {
        await enqueuePendingUploadUrls(db, [newlyUploadedUrl]);
        return res.status(403).json({
          error: CLOSET_ACCESS_REVOKED_MESSAGE_KO,
          errorEn: CLOSET_ACCESS_REVOKED_MESSAGE_EN,
          code: CLOSET_ACCESS_REVOKED_CODE,
        });
      }

      // Shared closets are read together with the membership itself, in one statement.
      const isSharedCloset = (key) => Boolean(closetAuth?.sharedClosets.includes(key));
      const stillMemberSql = (key) => (isSharedCloset(key) ? ` AND ${CURRENT_MEMBER_SQL}` : '');
      const stillMemberParams = (key) => (isSharedCloset(key) ? [Number(req.user.id)] : []);

      /** @type {any[]} */
      const closetItems = filterActiveClosetGarments(
        (
          await db
            .prepare(`SELECT * FROM garments WHERE closet_owner = ?${stillMemberSql(closetOwner)}`)
            .all(closetOwner, ...stillMemberParams(closetOwner))
        ).map(parseGarmentRow)
      );

      // Compare partner closet: demo husband/wife fallback OR real shared-closet co-members
      let partnerItems = [];
      const demoPartnerClosetKey =
        !isSampleGuestMode && (closetOwner === 'husband' || closetOwner === 'wife')
          ? closetOwner === 'husband'
            ? 'wife'
            : 'husband'
          : null;
      if (
        demoPartnerClosetKey &&
        resolveAuthorizedClosets(req, demoPartnerClosetKey, { mode: 'read' }).ok
      ) {
        partnerItems = filterActiveClosetGarments(
          (
            await db
              .prepare('SELECT * FROM garments WHERE closet_owner = ?')
              .all(demoPartnerClosetKey)
          ).map(parseGarmentRow)
        );
      } else if (!isSampleGuestMode && req.user?.id) {
        const callerUid = Number(req.user.id);
        const partnerGarmentMap = new Map();

        // 1) Inside a shared closet, items owned by co-members count as partner items
        for (const item of closetItems) {
          if (
            item.owner_user_id !== null &&
            item.owner_user_id !== undefined &&
            Number(item.owner_user_id) > 0 &&
            Number(item.owner_user_id) !== callerUid
          ) {
            partnerGarmentMap.set(Number(item.id), item);
          }
        }

        // 2) Also check other shared closets the caller is a member of (never a co-member's private default_closet)
        try {
          const partnerClosetKeys = Array.from(
            new Set(
              (Array.isArray(closetAuth?.sharedClosets) ? closetAuth.sharedClosets : [])
                .map((k) => String(k || '').trim())
                .filter((k) => k && k !== closetOwner && k !== 'sample' && !isWishlistClosetKey(k))
            )
          );
          if (partnerClosetKeys.length > 0) {
            const pIn = buildClosetInClause(partnerClosetKeys, 'closet_owner');
            const pRows = await db
              .prepare(
                `SELECT * FROM garments WHERE ${pIn.clause} AND owner_user_id IS NOT NULL AND owner_user_id > 0 AND owner_user_id != ? AND ${CURRENT_MEMBER_SQL}`
              )
              .all(...pIn.params, callerUid, callerUid);
            for (const row of pRows) {
              const parsed = parseGarmentRow(row);
              if (!partnerGarmentMap.has(Number(parsed.id))) {
                partnerGarmentMap.set(Number(parsed.id), parsed);
              }
            }
          }
        } catch {
          // Non-fatal if shared closet tables are unavailable in minimal DB setups
        }

        partnerItems = filterActiveClosetGarments(Array.from(partnerGarmentMap.values()));
      }

      const stripCtrl = (raw) => {
        const s = String(raw || '');
        let out = '';
        for (let i = 0; i < s.length; i += 1) {
          const c = s.charCodeAt(i);
          if (c > 0x1f && c !== 0x7f) out += s[i];
        }
        return out.trim();
      };
      cleanName = stripCtrl(candidate_name).slice(0, 120) || '매장 촬영 새 옷';
      cleanCategory = stripCtrl(category).slice(0, 40) || 'top';
      cleanSubcategory = stripCtrl(subcategory).slice(0, 40);
      cleanColorName = stripCtrl(color_name).slice(0, 40);
      const rawHex = String(color_hex || '').trim();
      cleanColorHex = /^#[0-9a-fA-F]{3,8}$/.test(rawHex) ? rawHex : '';
      const rawPriceNum = Number(price);
      cleanPrice = Number.isFinite(rawPriceNum)
        ? Math.min(100_000_000, Math.max(0, Math.round(rawPriceNum)))
        : 0;

      analysis = analyzeShoppingCandidate(
        {
          name: cleanName,
          category: cleanCategory,
          subcategory: cleanSubcategory,
          color_name: cleanColorName,
          color_hex: cleanColorHex,
          price: cleanPrice,
        },
        closetItems,
        partnerItems
      );

      if (shouldPersistHistory) {
        checkId = await withClosetWrite(
          db,
          buildClosetWriteOptions(req, closetOwner, 'editor'),
          async (conn) => {
            const readableNow = [closetOwner, ...(closetAuth?.allReadable || [])];
            if (storedPictureUrl && !(await findReadableUploadRow(conn, readableNow, storedPictureUrl))) {
              throw createClosetAccessRevokedError('다른 사용자의 업로드 이미지를 참조할 수 없습니다.');
            }
            const insert = await conn
              .prepare(`
                INSERT INTO shopping_checks (
                  closet_owner, image_url, candidate_name, category, subcategory,
                  color_name, color_hex, price, verdict, similar_count, max_similarity, decision,
                  picture_released
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'undecided', ?)
              `)
              .run(
                closetOwner,
                savedUrl,
                cleanName,
                cleanCategory,
                cleanSubcategory,
                cleanColorName,
                cleanColorHex,
                cleanPrice,
                analysis.verdict,
                analysis.similarCount,
                analysis.maxSimilarity,
                // Another record owns a stored picture. The check shows it as long as that record does.
                storedPictureUrl ? 1 : 0
              );
            return insert.lastInsertRowid;
          }
        );
      }
    } catch (err) {
      await enqueuePendingUploadUrls(db, [newlyUploadedUrl]);
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    const candidatePayload = {
      closet_owner: closetOwner,
      candidate_name: cleanName,
      category: cleanCategory,
      subcategory: cleanSubcategory,
      color_name: cleanColorName,
      color_hex: cleanColorHex,
      price: cleanPrice,
      image_url: savedUrl,
    };

    const reqLang = String(req.body?.lang || req.query?.lang || 'ko').toLowerCase() === 'en' ? 'en' : 'ko';
    const a2uiMessages = buildShoppingDecisionA2uiSurface({
      checkId,
      candidate: candidatePayload,
      analysis,
      lang: reqLang,
    });

    res.json({
      checkId,
      isSampleDemo: isSampleGuestMode,
      candidate: candidatePayload,
      analysis,
      a2uiMessages,
    });
  });

  router.get('/shopping/history', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM shopping_checks WHERE ${inSpec.clause} ORDER BY id DESC LIMIT 20`)
      .all(...inSpec.params);
    // A picture that left the closet with its garment is shown as the studio image.
    const readableClosets = [...authz.closets, ...(req.userClosetAuth?.allReadable || [])];
    const history = [];
    for (const {
      picture_released: _released,
      was_bought: _wasBought,
      added_garment_id: _addedGarmentId,
      ...row
    } of rows) {
      const imageUrl = String(row.image_url || '');
      const hidden =
        imageUrl.startsWith('/uploads/') &&
        !(await findReadableUploadRow(db, readableClosets, imageUrl));
      history.push(
        hidden
          ? { ...row, image_url: getStudioSeedImageForGarment(row.category, row.subcategory) }
          : row
      );
    }
    res.json({ history });
  });

  router.post(
    '/shopping/decision',
    requireStrictUserAuth,
    requirePermission('shopping:write'),
    async (req, res) => {
    const { checkId, decision, addToCloset = false, brand = '' } = req.body || {};
    const parsedCheckId = parsePositiveSafeIntId(checkId);
    if (parsedCheckId === null) {
      return res.status(400).json({
        error: '판독 기록 번호를 올바른 양의 정수로 입력해 주세요.',
        errorEn: 'Please provide a valid positive integer checkId.',
        code: 'INVALID_CHECK_ID',
      });
    }
    const check = await db.prepare('SELECT * FROM shopping_checks WHERE id = ?').get(parsedCheckId);
    if (!check) return res.status(404).json({ error: '판독 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, check.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 쇼핑 판독 기록은 변경할 수 없습니다.' });
    }

    const safeDecision = String(decision || 'undecided').trim().slice(0, 32);
    const normalizedDecision = safeDecision.toLowerCase();
    const isSkipDecision = normalizedDecision === 'passed' || normalizedDecision === 'skip';
    const shouldAddToCloset = Boolean(addToCloset);
    if (isSkipDecision && shouldAddToCloset) {
      return res.status(409).json({
        error: '안 산 옷으로 기록하면서 옷장에 추가할 수 없어요.',
        errorEn: 'Cannot mark a check as skipped while adding it to your closet.',
        code: 'SHOPPING_DECISION_CONFLICT',
      });
    }
    const persistedDecision =
      shouldAddToCloset && normalizedDecision !== 'buy' ? 'bought' : safeDecision;

    let decisionOutcome;
    try {
      decisionOutcome = await withClosetWrite(
        db,
        buildClosetWriteOptions(req, check.closet_owner, 'editor'),
        async (conn) => {
          const checkLockClause = conn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
          const freshCheck = await conn
            .prepare(`SELECT * FROM shopping_checks WHERE id = ?${checkLockClause}`)
            .get(check.id);
          if (!freshCheck) return { notFound: true, createdGarment: null };
          if (freshCheck.closet_owner !== check.closet_owner) {
            await withClosetWrite(
              db,
              buildClosetWriteOptions(req, freshCheck.closet_owner, 'editor', { tx: conn }),
              () => {}
            );
          }

          // Kept on the check itself, so a later "skipped" can't turn it into a new one.
          const isBought = (value) =>
            ['buy', 'bought'].includes(String(value || '').trim().toLowerCase());
          const wasBought = Number(freshCheck.was_bought) === 1 || isBought(freshCheck.decision);
          if (shouldAddToCloset && wasBought) return { alreadyAdded: true, createdGarment: null };

          await conn.prepare('UPDATE shopping_checks SET decision = ?, was_bought = ? WHERE id = ?').run(
            persistedDecision,
            wasBought || isBought(persistedDecision) ? 1 : 0,
            freshCheck.id
          );

          if (!shouldAddToCloset) {
            return { notFound: false, wasBought, verdict: freshCheck.verdict, createdGarment: null };
          }

          // The picture may have left with a garment since the check was saved.
          const checkImageUrl = String(freshCheck.image_url || '');
          const usesStudioImage =
            checkImageUrl === '/seed/store-terracotta-cardigan.jpg' ||
            checkImageUrl === '/seed/store-navy-sweater.jpg' ||
            (checkImageUrl.startsWith('/uploads/') &&
              !(await findReadableUploadRow(conn, [freshCheck.closet_owner], checkImageUrl)));
          const closetImageUrl = usesStudioImage
            ? getStudioSeedImageForGarment(freshCheck.category, freshCheck.subcategory)
            : freshCheck.image_url;

          const spec = resolveManifestSlotAndGlb(freshCheck.category, freshCheck.subcategory);
          const insert = await conn
            .prepare(`
              INSERT INTO garments (
                closet_owner, name, category, subcategory, color_name, color_hex,
                seasons, min_temp, max_temp, water_resistant, formality,
                brand, price, wear_count, status, image_url, notes,
                fabric, slot_key, base_glb, physics_preset, custom_texture
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'smart', ?, ?, 0, 'active', ?, '오프라인 쇼핑 판독 후 구매 등록', 'cotton', ?, ?, ?, ?)
            `)
            .run(
              freshCheck.closet_owner,
              freshCheck.candidate_name,
              freshCheck.category,
              freshCheck.subcategory,
              freshCheck.color_name,
              freshCheck.color_hex,
              JSON.stringify(['봄', '가을']),
              8,
              20,
              String(brand || '').trim().slice(0, 80),
              freshCheck.price,
              closetImageUrl,
              spec.slotKey,
              spec.baseGlb,
              spec.physicsPreset,
              closetImageUrl.startsWith('/uploads/') ? 1 : 0
            );
          const addedGarmentId = Number(insert.lastInsertRowid);
          await conn
            .prepare('UPDATE shopping_checks SET added_garment_id = ? WHERE id = ?')
            .run(addedGarmentId, freshCheck.id);
          const createdGarment = parseGarmentRow(
            await conn.prepare('SELECT * FROM garments WHERE id = ?').get(addedGarmentId)
          );
          return { notFound: false, verdict: freshCheck.verdict, createdGarment };
        }
      );
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }
    if (decisionOutcome.notFound) {
      return res.status(404).json({ error: '판독 기록을 찾을 수 없습니다.' });
    }
    if (decisionOutcome.alreadyAdded) {
      return res.status(409).json({
        error: '이미 산 옷으로 기록했어요.',
        errorEn: 'This check is already marked as bought.',
        code: 'SHOPPING_ALREADY_BOUGHT',
      });
    }
    const createdGarment = decisionOutcome.createdGarment;

    let xpAward = null;
    // Skipping an uncompared check earns no impulse_defend XP.
    const isUnknownVerdict = String(decisionOutcome.verdict || '').trim().toLowerCase() === 'unknown';
    if (
      isSkipDecision &&
      // Correcting "bought" to "skipped" is fine, but it earns nothing.
      !decisionOutcome.wasBought &&
      !isUnknownVerdict &&
      Number(req.user?.id) > 0 &&
      req.user?.role !== SITE_DEMO_ROLE_CODE
    ) {
      try {
        xpAward = await awardProgressionXp(db, {
          userId: req.user.id,
          actionType: 'impulse_defend',
          eventKey: `impulse_defend:${req.user.id}:${check.id}`,
          meta: { checkId: check.id, decision: normalizedDecision },
        });
      } catch {
        xpAward = null;
      }
    }

    res.json({ ok: true, createdGarment, xpAward });
  });
}
