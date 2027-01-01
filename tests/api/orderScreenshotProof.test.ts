import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildGarmentLifeView } from '../../src/services/garmentLife.ts';
import { whitelistPurchaseProof } from '../../src/shared/resaleListingProof.js';
import { generateResaleListingCopy, isResaleGarmentAuthenticated } from '../../src/utils/resaleListingKit.ts';
import {
  baseGarment, makeOfficialSnapshot, startCoreApiServer, TINY_PNG_DATA_URL,
  type CoreApiContext, type TestUser,
} from '../helpers/coreApi.ts';

const method = 'order_screenshot';
const price = { amount: 39000, currency: 'KRW', basis: 'paid' };
const purchase_date = '2025-03-05';
const shop = 'Clothing';
const forged = {
  receiptVerified: true, verified: true, receiptCheck: 'checked', totalAmountKrw: 85000,
  order_number: '987654321123', email: 'test@example.invalid', image: TINY_PNG_DATA_URL,
};

describe('[UPM-CLOSET-10] order capture as an unverified purchase record', () => {
  let ctx: CoreApiContext;
  let member: TestUser;

  const switchBefore = process.env.MULTI_ADD_ENABLED;
  before(async () => {
    process.env.MULTI_ADD_ENABLED = '1';
    ctx = await startCoreApiServer();
    member = await ctx.registerUser('capture@example.com', 'member');
  });
  after(async () => {
    if (switchBefore === undefined) delete process.env.MULTI_ADD_ENABLED;
    else process.env.MULTI_ADD_ENABLED = switchBefore;
    await ctx.close();
  });

  function save(fields: Record<string, unknown>) {
    return ctx.request('POST', '/api/garments', {
      token: member.token,
      body: baseGarment(member.defaultCloset, { ownership_proof_method: method, ...fields }),
    });
  }

  it('saves only the selected line, without a receipt, possession or authenticity award', async () => {
    const expected = { kind: method, shop, price, purchase_date };
    const result = await save({
      receipt_meta_json: JSON.stringify({ ...expected, ...forged, price: { ...price, ...forged } }),
      receipt_verified_at: purchase_date, receipt_image_url: '/uploads/untrusted.png',
      possession_verified: 1, authenticity_status: 'authentic',
    });
    assert.equal(result.status, 201);
    const { garment, rarity, xpAwards } = result.body;
    assert.equal(garment.ownership_proof_method, method);
    assert.equal(garment.receipt_verified_at, null);
    assert.equal(garment.receipt_image_url, null);
    assert.equal(garment.possession_verified, false);
    assert.equal(garment.possession_verified_at, null);
    assert.equal(garment.authenticity_status, 'unverified');
    assert.deepEqual(garment.receipt_meta, expected);
    assert.equal(rarity.isPossessionVerified, false);
    assert.equal(rarity.isAuthenticated, false);
    assert.equal(rarity.tier, 'normal');
    assert.equal(xpAwards.some((award: { actionType: string }) => award.actionType === 'possession_verify'), false);
    const row = await ctx.db.prepare('SELECT * FROM garments WHERE id = ?').get(garment.id);
    assert.ok(row);
    assert.deepEqual(JSON.parse(String(row.receipt_meta_json)), expected);
    assert.equal(row.receipt_verified_at, null);
    assert.equal(row.receipt_image_url, null);
    assert.equal(row.possession_verified, 0);
    assert.doesNotMatch(JSON.stringify(row), /987654321123|@example.invalid|base64,|totalAmountKrw/);

    const { isGarmentEligibleForAuthenticityCheck } = await import('../../server/authenticity/authenticityService.js');
    assert.deepEqual(isGarmentEligibleForAuthenticityCheck(row), { eligible: true, isRecheck: false });
    const { buildClosetContextDigest } = await import('../../server/closetAiChatService.js');
    assert.equal(buildClosetContextDigest([garment]).items[0].verified, false);
    const { resolveMcpGarmentListWithThumbnails } = await import('../../server/mcpA2uiBuilder.js');
    const [item] = await resolveMcpGarmentListWithThumbnails([garment], { includeThumbnails: false });
    assert.equal(item.possessionVerified, false);
    const { handleMcpJsonRpcRequest } = await import('../../server/mcpRemoteServer.js');
    const rpc = await handleMcpJsonRpcRequest(ctx.db, { user: member, scopes: ['closet:read'] }, {
      id: 1, method: 'tools/call', params: { name: 'get_closet_stats', arguments: {} },
    });
    const stats = JSON.parse((rpc.result as { content: { text: string }[] }).content[0].text);
    assert.ok(stats.totalGarments >= 1);
    assert.equal(stats.verifiedPhysicalCount, 0);
  });

  it('stores nothing of an order screenshot while the switch is off', async () => {
    delete process.env.MULTI_ADD_ENABLED;
    try {
      const { status, body } = await save({ receipt_meta: { kind: method, shop, price, purchase_date } });
      assert.equal(status, 201);
      assert.equal(body.garment.ownership_proof_method, 'none');
      assert.doesNotMatch(JSON.stringify(body.garment), /order_screenshot/);
    } finally {
      process.env.MULTI_ADD_ENABLED = '1';
    }
  });

  it('accepts flat corrected purchase fields and excludes totals, private text and impossible dates', async () => {
    const result = await save({ purchase_store: shop, purchase_date, price: price.amount });
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.garment.receipt_meta, {
      kind: method, shop, price: { ...price, basis: 'unknown' }, purchase_date,
    });
    const dirty = await save({
      name: 'Knit 010.1234.5678',
      receipt_meta: {
        shop: 'test@example.invalid', purchase_date: '2025-02-30', price: { ...price, is_order_total: true }, ...forged,
      },
    });
    assert.equal(dirty.status, 201);
    assert.equal(dirty.body.garment.name, 'Knit');
    assert.deepEqual(dirty.body.garment.receipt_meta, {
      kind: method, shop: null, price: null, purchase_date: null,
    });
  });

  it('keeps foreign line amounts out of won-based statistics', async () => {
    const foreign = { amount: 51.99, currency: 'USD', basis: 'listed' };
    const result = await save({ shop, purchase_date, price: foreign });
    assert.equal(result.status, 201);
    assert.equal(result.body.garment.price, 0);
    assert.deepEqual(result.body.garment.receipt_meta, { kind: method, shop, price: foreign, purchase_date });
  });

  it('does not allow mixed proof or satisfy the official acquisition proof requirement', async () => {
    for (const fields of [
      { receipt_image_data: TINY_PNG_DATA_URL }, { receiptImageData: TINY_PNG_DATA_URL },
      { captureProofToken: 'proof' }, { uploadSource: 'live_camera' },
    ]) {
      const result = await save(fields);
      assert.equal(result.status, 400);
      assert.equal(result.body.code, 'CONFLICTING_OWNERSHIP_PROOF');
    }
    const official_lookup_token = ctx.official.issueOfficialSnapshotToken(member.id, makeOfficialSnapshot());
    const result = await save({ official_lookup_token, size: 'M', save_target: 'closet' });
    assert.equal(result.status, 403);
    assert.equal(result.body.code, 'OWNERSHIP_PROOF_REQUIRED');

    const wish = await save({ closet_owner: member.wishlistClosetKey });
    assert.equal(wish.status, 201);
    const promotion = await ctx.request('POST', `/api/garments/${wish.body.garment.id}/promote-to-closet`, {
      token: member.token, body: { ownership_proof_method: method, receipt_meta: forged },
    });
    assert.equal(promotion.status, 403);
    assert.equal(promotion.body.code, 'OWNERSHIP_PROOF_REQUIRED');
  });

  it('keeps the passport and resale copy unverified even with stale flags and an override', () => {
    const garment = {
      name: 'Jacket', purchase_date, ownership_proof_method: method, receipt_verified_at: purchase_date,
      receipt_meta: forged, receipt: forged, receipt_meta_json: JSON.stringify(forged),
    };
    const passport = buildGarmentLifeView({ garment, life: null, todayKey: '2026-03-05', lang: 'en' });
    assert.equal(passport.purchase.hasReceipt, false);
    assert.equal(isResaleGarmentAuthenticated(garment), false);
    for (const proof of [
      whitelistPurchaseProof(garment, forged),
      whitelistPurchaseProof({ receipt_meta: { ...forged, kind: method }, receipt_verified_at: purchase_date }),
      whitelistPurchaseProof({ receipt_meta_json: JSON.stringify({ ...forged, kind: method }) }),
    ]) {
      assert.equal(proof.hasReceipt, false);
      assert.equal(proof.receiptTotalKrw, null);
      assert.equal(proof.receiptMonth, null);
    }
    const copy = generateResaleListingCopy(garment, undefined, 'en', { receipt: forged });
    assert.doesNotMatch(copy.body, /receipt|85,000/i);
  });
});
