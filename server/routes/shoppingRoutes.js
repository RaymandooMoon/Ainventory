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
import { isWishlistClosetKey } from '../closetService.js';
import { buildShoppingDecisionA2uiSurface } from '../a2uiDecisionBuilder.js';
import db from '../db.js';
import { analyzeShoppingCandidate } from '../engine.js';
import { awardProgressionXp } from '../progressionService.js';
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';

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
    const authz = resolveAuthorizedClosets(req, rawCloset, {
      mode: shouldPersistHistory ? 'write' : 'read',
    });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const closetOwner = isSampleGuestMode ? 'sample' : authz.primaryCloset;
    if (isSampleGuestMode && rawCloset && String(rawCloset) !== 'sample') {
      return res.status(403).json({ error: '샘플 체험 모드에서는 샘플 옷장만 비교할 수 있습니다.' });
    }

    const {
      candidate_name = '매장 촬영 새 옷',
      category = 'top',
      subcategory = 'knit',
      color_name = '네이비',
      color_hex = '#1E273B',
      price = 0,
      image_data,
      image_url,
    } = req.body || {};

    const uploadRes = await saveDataUrlImage(
      image_data || image_url,
      closetOwner,
      '/seed/store-navy-sweater.jpg',
      { persistToDisk: shouldPersistHistory }
    );
    if (!uploadRes.ok) {
      return res.status(uploadRes.status).json({ error: uploadRes.error });
    }
    const savedUrl = uploadRes.url;

    /** @type {any[]} */
    const closetItems = filterActiveClosetGarments(
      (
        await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(closetOwner)
      ).map(parseGarmentRow)
    );

    // Compare partner closet: demo husband/wife fallback OR real shared-closet co-members
    let partnerItems = [];
    if (!isSampleGuestMode && (closetOwner === 'husband' || closetOwner === 'wife')) {
      const partnerClosetKey = closetOwner === 'husband' ? 'wife' : 'husband';
      partnerItems = filterActiveClosetGarments(
        (
          await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(partnerClosetKey)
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

      // 2) Also check co-members' personal/shared closets linked via shared closet_members
      try {
        const partnerUserRows = await db
          .prepare(`
            SELECT DISTINCT cm2.user_id, u.default_closet
            FROM closet_members cm1
            JOIN closets c ON c.id = cm1.closet_id AND c.closet_type = 'shared'
            JOIN closet_members cm2 ON cm2.closet_id = cm1.closet_id AND cm2.user_id != cm1.user_id
            JOIN users u ON u.id = cm2.user_id
            WHERE cm1.user_id = ?
          `)
          .all(callerUid);

        const partnerClosetKeys = Array.from(
          new Set(
            partnerUserRows
              .map((r) => String(r.default_closet || '').trim())
              .filter((k) => k && k !== closetOwner && !isWishlistClosetKey(k))
          )
        );
        if (partnerClosetKeys.length > 0) {
          const pIn = buildClosetInClause(partnerClosetKeys, 'closet_owner');
          const pRows = await db
            .prepare(`SELECT * FROM garments WHERE ${pIn.clause}`)
            .all(...pIn.params);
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
    const cleanName = stripCtrl(candidate_name).slice(0, 120) || '매장 촬영 새 옷';
    const cleanCategory = stripCtrl(category).slice(0, 40) || 'top';
    const cleanSubcategory = stripCtrl(subcategory).slice(0, 40) || 'knit';
    const cleanColorName = stripCtrl(color_name).slice(0, 40) || '네이비';
    const rawHex = String(color_hex || '').trim();
    const cleanColorHex = /^#[0-9a-fA-F]{3,8}$/.test(rawHex) ? rawHex : '#1E273B';
    const rawPriceNum = Number(price);
    const cleanPrice = Number.isFinite(rawPriceNum)
      ? Math.min(100_000_000, Math.max(0, Math.round(rawPriceNum)))
      : 0;

    const analysis = analyzeShoppingCandidate(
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

    let checkId = null;
    if (shouldPersistHistory) {
      const insert = await db
        .prepare(`
          INSERT INTO shopping_checks (
            closet_owner, image_url, candidate_name, category, subcategory,
            color_name, color_hex, price, verdict, similar_count, max_similarity, decision
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'undecided')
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
          analysis.maxSimilarity
        );
      checkId = insert.lastInsertRowid;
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
    res.json({ history: rows });
  });

  router.post(
    '/shopping/decision',
    requireStrictUserAuth,
    requirePermission('shopping:write'),
    async (req, res) => {
    const { checkId, decision, addToCloset = false, brand = '' } = req.body || {};
    const check = await db.prepare('SELECT * FROM shopping_checks WHERE id = ?').get(Number(checkId));
    if (!check) return res.status(404).json({ error: '판독 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, check.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 쇼핑 판독 기록은 변경할 수 없습니다.' });
    }

    const safeDecision = String(decision || 'undecided').trim().slice(0, 32);

    const createdGarment = await db.transaction(async () => {
      await db.prepare('UPDATE shopping_checks SET decision = ? WHERE id = ?').run(
        safeDecision,
        check.id
      );

      if (!addToCloset) return null;

      const closetImageUrl =
        check.image_url === '/seed/store-terracotta-cardigan.jpg' ||
        check.image_url === '/seed/store-navy-sweater.jpg'
          ? getStudioSeedImageForGarment(check.category, check.subcategory)
          : check.image_url;

      const spec = resolveManifestSlotAndGlb(check.category, check.subcategory);
      const insert = await db
        .prepare(`
          INSERT INTO garments (
            closet_owner, name, category, subcategory, color_name, color_hex,
            seasons, min_temp, max_temp, water_resistant, formality,
            brand, price, wear_count, status, image_url, notes,
            fabric, slot_key, base_glb, physics_preset, custom_texture
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'smart', ?, ?, 0, 'active', ?, '오프라인 쇼핑 판독 후 구매 등록', 'cotton', ?, ?, ?, ?)
        `)
        .run(
          check.closet_owner,
          check.candidate_name,
          check.category,
          check.subcategory,
          check.color_name,
          check.color_hex,
          JSON.stringify(['봄', '가을']),
          8,
          20,
          String(brand || '').trim().slice(0, 80),
          check.price,
          closetImageUrl,
          spec.slotKey,
          spec.baseGlb,
          spec.physicsPreset,
          closetImageUrl.startsWith('/uploads/') ? 1 : 0
        );
      return parseGarmentRow(
        await db.prepare('SELECT * FROM garments WHERE id = ?').get(insert.lastInsertRowid)
      );
    });

    let xpAward = null;
    const normalizedDecision = safeDecision.toLowerCase();
    if (
      (normalizedDecision === 'passed' || normalizedDecision === 'skip') &&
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
