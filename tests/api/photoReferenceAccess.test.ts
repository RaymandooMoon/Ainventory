// API tests for upload photo reference access after shared-closet departure and wishlist error parity.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-photo-ref-access-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-photo-ref-access.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;
delete process.env.GCS_PRIVATE_BUCKET;

const [
  { default: express },
  { createApiRouter },
  { createGcsUploadHandler },
  { saveDataUrlImage },
  dbMod,
  uploadAccess,
  { signPossessionProofToken },
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/start.js'),
  import('../../server/garmentMediaHelpers.js'),
  import('../../server/db.js'),
  import('../../server/uploadAccess.js'),
  import('../../server/possessionProofService.js'),
]);

interface MemberCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

interface GarmentDto {
  id: number;
  closet_owner: string;
  image_url: string;
  back_image_url?: string | null;
  original_front_url?: string | null;
}

interface OutfitDto {
  id: number;
  items: Array<{ id: number; image_url?: string }>;
}

function makePngDataUrl(tag: number): string {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const payload = Buffer.alloc(32, tag & 0xff);
  return `data:image/png;base64,${Buffer.concat([header, payload]).toString('base64')}`;
}

describe('Photo reference access and wishlist error parity', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let memberA!: MemberCtx;
  let memberB!: MemberCtx;
  let sharedClosetKey = '';
  let memberBSharedGarmentId = 0;
  let departedGarmentId = 0;
  let departedPhotoUrl = '';
  let memberARegularId = 0;
  let memberAWishlistId = 0;
  const createdUploadFiles = new Set<string>();

  function trackUploadUrl(url: unknown): void {
    if (typeof url === 'string' && url.startsWith('/uploads/')) {
      createdUploadFiles.add(path.basename(url));
    }
  }

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ) {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  async function fetchUpload(uploadUrl: string, token: string): Promise<number> {
    const res = await fetch(`${baseUrl}${uploadUrl}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.status;
  }

  async function createMember(username: string): Promise<MemberCtx> {
    const password = 'PhotoRefUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as {
      id: number;
      defaultCloset: string;
      wishlistClosetKey: string;
    };
    return {
      id: Number(user.id),
      username,
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
      wishlistClosetKey: user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
      name,
      category: 'top',
      subcategory: 'shirt',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      fabric: 'cotton',
      ...extra,
    });
    if (res.status === 201) {
      const garment = res.json.garment as GarmentDto;
      trackUploadUrl(garment.image_url);
      trackUploadUrl(garment.back_image_url);
      trackUploadUrl(garment.original_front_url);
    }
    return res;
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    app.use(
      '/uploads',
      createGcsUploadHandler({ db: dbMod.default, storage: dbMod.storage })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const adminLogin = await api('POST', '/auth/login', undefined, {
      username: 'admin',
      password: 'admin',
    });
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    memberA = await createMember('photo_ref_member_a');
    memberB = await createMember('photo_ref_member_b');

    // Member B creates a shared closet and invites member A.
    const createShared = await api('POST', '/closets', memberB.token, { name: 'Shared Closet' });
    assert.equal(createShared.status, 201);
    const closet = createShared.json.closet as { closetKey: string };
    sharedClosetKey = closet.closetKey;

    const inviteRes = await api('POST', '/closets/invitations', memberB.token, {
      closetKey: sharedClosetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(inviteRes.status, 201);
    const rawToken = decodeURIComponent(String(inviteRes.json.invitePath || '').split('/').pop() || '');
    assert.ok(rawToken.length > 0);

    const acceptRes = await api('POST', `/closets/invitations/${encodeURIComponent(rawToken)}/accept`, memberA.token);
    assert.equal(acceptRes.status, 200);

    // Member B adds their own garment to the shared closet.
    const bSharedRes = await createGarment(memberB.token, sharedClosetKey, 'B Shared Shirt');
    assert.equal(bSharedRes.status, 201);
    memberBSharedGarmentId = Number((bSharedRes.json.garment as GarmentDto).id);

    // Member A adds a personal garment with a photo uploaded into the shared closet,
    // so the filename prefix matches sharedClosetKey.
    const aSharedRes = await createGarment(memberA.token, sharedClosetKey, 'A Departing Shirt', {
      ownership_scope: 'personal',
      image_data: makePngDataUrl(11),
    });
    assert.equal(aSharedRes.status, 201);
    const aSharedGarment = aSharedRes.json.garment as GarmentDto;
    departedGarmentId = Number(aSharedGarment.id);
    departedPhotoUrl = aSharedGarment.image_url;
    assert.ok(departedPhotoUrl.startsWith(`/uploads/${sharedClosetKey}-`));
    assert.equal(await fetchUpload(departedPhotoUrl, memberB.token), 200);

    // Member A leaves and reclaims their personal garment.
    const leaveRes = await api('POST', `/closets/${sharedClosetKey}/leave`, memberA.token, {
      reclaimOwnedItems: true,
    });
    assert.equal(leaveRes.status, 200);
    assert.equal(leaveRes.json.reclaimedCount, 1);

    // Member A also creates a regular personal garment and a wishlist garment for parity checks.
    const aRegularRes = await createGarment(memberA.token, memberA.defaultCloset, 'A Regular Shirt');
    assert.equal(aRegularRes.status, 201);
    memberARegularId = Number((aRegularRes.json.garment as GarmentDto).id);

    const aWishRes = await createGarment(memberA.token, memberA.wishlistClosetKey, 'A Wish Shirt');
    assert.equal(aWishRes.status, 201);
    memberAWishlistId = Number((aWishRes.json.garment as GarmentDto).id);
  });

  after(async () => {
    for (const filename of createdUploadFiles) {
      await dbMod.storage.deleteUpload(filename).catch(() => {});
    }
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects reusing a departed garment photo URL in garments, outfits, or shopping checks', async () => {
    // Upload handler no longer serves the departed photo to remaining member B.
    assert.equal(await fetchUpload(departedPhotoUrl, memberB.token), 404);
    assert.equal(await fetchUpload(departedPhotoUrl, memberA.token), 200);

    // The closet name inside a file name is no permission.
    const fakeUuidUrl = `/uploads/${sharedClosetKey}-12345678-1234-4234-8234-1234567890ab.png`;
    const helperPrefixCheck = (await saveDataUrlImage(fakeUuidUrl, sharedClosetKey, '')) as {
      ok: boolean;
      status?: number;
      url?: string;
      error?: string;
    };
    assert.equal(helperPrefixCheck.ok, false);
    assert.equal(helperPrefixCheck.status, 403);
    const departedCheck = (await saveDataUrlImage(departedPhotoUrl, sharedClosetKey, '')) as {
      ok: boolean;
      status?: number;
    };
    assert.equal(departedCheck.ok, false);
    assert.equal(departedCheck.status, 403);

    // Reusing the old address on a new garment (front, back, original) is refused.
    const frontReuse = await createGarment(memberB.token, sharedClosetKey, 'Reuse Front', {
      image_url: departedPhotoUrl,
    });
    assert.equal(frontReuse.status, 403);

    const backReuse = await createGarment(memberB.token, sharedClosetKey, 'Reuse Back', {
      back_image_url: departedPhotoUrl,
    });
    assert.equal(backReuse.status, 403);

    const origReuse = await createGarment(memberB.token, sharedClosetKey, 'Reuse Original', {
      original_front_url: departedPhotoUrl,
    });
    assert.equal(origReuse.status, 403);

    const personalReuse = await createGarment(memberB.token, memberB.defaultCloset, 'Reuse Personal', {
      image_url: departedPhotoUrl,
    });
    assert.equal(personalReuse.status, 403);

    // Reusing the old address when replacing an existing garment photo is refused.
    const patchReuse = await api('PATCH', `/garments/${memberBSharedGarmentId}`, memberB.token, {
      image_data: departedPhotoUrl,
    });
    assert.equal(patchReuse.status, 403);

    // Outfits ignore image_url and filter out departed garment IDs.
    const outfitOnlyDeparted = await api('POST', '/outfits', memberB.token, {
      closet_owner: sharedClosetKey,
      title: 'Departed Only',
      item_ids: [departedGarmentId],
      image_url: departedPhotoUrl,
    });
    assert.equal(outfitOnlyDeparted.status, 400);

    const outfitMixed = await api('POST', '/outfits', memberB.token, {
      closet_owner: sharedClosetKey,
      title: 'Mixed Outfit',
      item_ids: [memberBSharedGarmentId, departedGarmentId],
      image_url: departedPhotoUrl,
    });
    assert.equal(outfitMixed.status, 201);
    const outfitsRes = await api('GET', `/outfits?closet=${sharedClosetKey}`, memberB.token);
    assert.equal(outfitsRes.status, 200);
    const outfits = outfitsRes.json.outfits as OutfitDto[];
    const createdOutfit = outfits.find((o) => Number(o.id) === Number(outfitMixed.json.id));
    assert.ok(createdOutfit);
    assert.deepEqual(
      createdOutfit.items.map((item) => Number(item.id)),
      [memberBSharedGarmentId]
    );
    assert.equal(JSON.stringify(createdOutfit).includes(departedPhotoUrl), false);

    // Reusing the old address in a shopping check is refused with or without saving history.
    const checkUrlSaved = await api('POST', '/shopping/analyze', memberB.token, {
      closet_owner: sharedClosetKey,
      candidate_name: 'Reuse Check Saved',
      category: 'top',
      subcategory: 'shirt',
      image_url: departedPhotoUrl,
      save_history: true,
    });
    assert.equal(checkUrlSaved.status, 403);

    const checkDataUnsaved = await api('POST', '/shopping/analyze', memberB.token, {
      closet_owner: sharedClosetKey,
      candidate_name: 'Reuse Check Unsaved',
      category: 'top',
      subcategory: 'shirt',
      image_data: departedPhotoUrl,
      save_history: false,
    });
    assert.equal(checkDataUnsaved.status, 403);

    // An old shopping check that kept the address does not open it again either.
    await dbMod.default
      .prepare(
        `INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, verdict)
         VALUES (?, ?, 'Old check', 'top', 'shirt', '', '', 'buy')`
      )
      .run(sharedClosetKey, departedPhotoUrl);
    const viaOldCheck = (await saveDataUrlImage(departedPhotoUrl, sharedClosetKey, '')) as { ok: boolean };
    assert.equal(viaOldCheck.ok, false);
    await dbMod.default.prepare("DELETE FROM shopping_checks WHERE candidate_name = 'Old check'").run();

    // Member B still cannot read the departed photo file.
    assert.equal(await fetchUpload(departedPhotoUrl, memberB.token), 404);
  });

  it('keeps normal registration, picture replacement, and shopping checks working with new uploads', async () => {
    const regRes = await createGarment(memberB.token, sharedClosetKey, 'B Uploaded Shirt', {
      image_data: makePngDataUrl(21),
    });
    assert.equal(regRes.status, 201);
    const regGarment = regRes.json.garment as GarmentDto;
    assert.ok(regGarment.image_url.startsWith(`/uploads/${sharedClosetKey}-`));
    assert.equal(await fetchUpload(regGarment.image_url, memberB.token), 200);

    // Replacing with a fresh data URL works.
    const replaceRes = await api('PATCH', `/garments/${regGarment.id}`, memberB.token, {
      image_data: makePngDataUrl(22),
    });
    assert.equal(replaceRes.status, 200);
    const replacedGarment = replaceRes.json.garment as GarmentDto;
    trackUploadUrl(replacedGarment.image_url);
    trackUploadUrl(replacedGarment.original_front_url);
    assert.ok(replacedGarment.image_url.startsWith(`/uploads/${sharedClosetKey}-`));
    assert.notEqual(replacedGarment.image_url, regGarment.image_url);
    assert.equal(await fetchUpload(replacedGarment.image_url, memberB.token), 200);

    // Re-referencing the garment's own active upload URL still works.
    const keepSameRes = await api('PATCH', `/garments/${regGarment.id}`, memberB.token, {
      image_data: replacedGarment.image_url,
    });
    assert.equal(keepSameRes.status, 200);
    assert.equal((keepSameRes.json.garment as GarmentDto).image_url, replacedGarment.image_url);

    // Shopping check with a fresh photo works and persists an accessible upload URL.
    const checkRes = await api('POST', '/shopping/analyze', memberB.token, {
      closet_owner: sharedClosetKey,
      candidate_name: 'New Check Shirt',
      category: 'top',
      subcategory: 'shirt',
      image_data: makePngDataUrl(23),
      save_history: true,
    });
    assert.equal(checkRes.status, 200);
    const candidate = checkRes.json.candidate as { image_url: string };
    trackUploadUrl(candidate.image_url);
    assert.ok(candidate.image_url.startsWith(`/uploads/${sharedClosetKey}-`));
    assert.equal(await fetchUpload(candidate.image_url, memberB.token), 200);

    // Re-referencing the saved shopping check photo in the same closet still works.
    const checkReuseOwn = await api('POST', '/shopping/analyze', memberB.token, {
      closet_owner: sharedClosetKey,
      candidate_name: 'Check Own Url',
      category: 'top',
      subcategory: 'shirt',
      image_url: candidate.image_url,
      save_history: false,
    });
    assert.equal(checkReuseOwn.status, 200);
  });

  async function shareCloset(owner: MemberCtx, guest: MemberCtx, name: string): Promise<string> {
    const created = await api('POST', '/closets', owner.token, { name });
    assert.equal(created.status, 201);
    const key = (created.json.closet as { closetKey: string }).closetKey;
    const invite = await api('POST', '/closets/invitations', owner.token, {
      closetKey: key,
      mode: 'invite',
      channel: 'link',
    });
    const token = decodeURIComponent(String(invite.json.invitePath || '').split('/').pop() || '');
    const accept = await api('POST', `/closets/invitations/${encodeURIComponent(token)}/accept`, guest.token);
    assert.equal(accept.status, 200);
    return key;
  }

  for (const leaver of ['owner', 'guest'] as const) {
    it(`closes every way to an old photo when the ${leaver} leaves with the garment`, async () => {
      const key = await shareCloset(memberB, memberA, `Photo ${leaver}`);
      const [leaving, staying] = leaver === 'owner' ? [memberB, memberA] : [memberA, memberB];
      const created = await createGarment(leaving.token, key, `Leaves with ${leaver}`, {
        ownership_scope: 'personal',
        image_data: makePngDataUrl(leaver === 'owner' ? 41 : 42),
      });
      assert.equal(created.status, 201);
      const photo = (created.json.garment as GarmentDto).image_url;
      const signed = `/uploads/signed-url/${path.basename(photo)}`;
      // A shopping check in the shared closet kept the same address.
      const check = await api('POST', '/shopping/analyze', staying.token, {
        closet_owner: key,
        candidate_name: 'Same picture',
        category: 'top',
        subcategory: 'shirt',
        image_url: photo,
        save_history: true,
      });
      assert.equal(check.status, 200);
      assert.equal(await fetchUpload(photo, staying.token), 200);
      assert.equal((await api('GET', signed, staying.token)).status, 200);

      const leave = await api('POST', `/closets/${key}/leave`, leaving.token, { reclaimOwnedItems: true });
      assert.equal(leave.status, 200);

      assert.equal(await fetchUpload(photo, staying.token), 404);
      assert.equal((await api('GET', signed, staying.token)).status, 404);
      const reuse = await createGarment(staying.token, key, 'Reuse', { image_url: photo });
      assert.equal(reuse.status, 403);
      const historyPhoto = async () => {
        const res = await api('GET', `/shopping/history?closet=${key}`, staying.token);
        const rows = res.json.history as Array<{ id: number; image_url: string }>;
        return rows.find((row) => Number(row.id) === Number(check.json.checkId))?.image_url || '';
      };
      assert.match(await historyPhoto(), /^\/seed\//);

      // Buying from the old check registers the garment without the departed picture.
      const bought = await api('POST', '/shopping/decision', staying.token, {
        checkId: check.json.checkId,
        decision: 'bought',
        addToCloset: true,
      });
      assert.equal(bought.status, 200);
      const boughtImage = (bought.json.createdGarment as GarmentDto).image_url;
      assert.ok(boughtImage.startsWith('/seed/'), boughtImage);
      assert.equal(await fetchUpload(photo, staying.token), 404);
      assert.equal(await fetchUpload(photo, leaving.token), 200);
      assert.equal((await api('GET', signed, leaving.token)).status, 200);

      // Deleting the garment later doesn't bring the picture back for the people who stayed.
      const garmentId = Number((created.json.garment as GarmentDto).id);
      const storage = dbMod.storage as unknown as { deleteUpload: (name: string) => Promise<unknown> };
      const deleteUpload = storage.deleteUpload;
      storage.deleteUpload = async () => {
        throw new Error('storage is down');
      };
      try {
        assert.equal((await api('DELETE', `/garments/${garmentId}`, leaving.token)).status, 200);
      } finally {
        storage.deleteUpload = deleteUpload;
      }
      const reuseLater = await createGarment(staying.token, key, 'Reuse later', { image_url: photo });
      assert.equal(reuseLater.status, 403);
      assert.equal(await fetchUpload(photo, staying.token), 404);
      assert.equal((await api('GET', signed, staying.token)).status, 404);
      assert.match(await historyPhoto(), /^\/seed\//);
    });
  }

  it('keeps a receipt picture with its garment, and keeps a bought item\'s own picture', async () => {
    const key = await shareCloset(memberB, memberA, 'Receipts');
    const analyze = (name: string, tag: number) =>
      api('POST', '/shopping/analyze', memberB.token, {
        closet_owner: key,
        candidate_name: name,
        category: 'top',
        subcategory: 'shirt',
        image_data: makePngDataUrl(tag),
        save_history: true,
      });

    const receiptCheck = await analyze('Receipt picture', 61);
    const receipt = (receiptCheck.json.candidate as { image_url: string }).image_url;
    trackUploadUrl(receipt);
    const garment = await createGarment(memberA.token, key, 'With receipt', { ownership_scope: 'personal' });
    await dbMod.default
      .prepare('UPDATE garments SET receipt_image_url = ? WHERE id = ?')
      .run(receipt, Number((garment.json.garment as GarmentDto).id));
    assert.equal(await fetchUpload(receipt, memberB.token), 200);

    const normalCheck = await analyze('Bought picture', 62);
    const photo = (normalCheck.json.candidate as { image_url: string }).image_url;
    trackUploadUrl(photo);
    const bought = await api('POST', '/shopping/decision', memberB.token, {
      checkId: normalCheck.json.checkId,
      decision: 'bought',
      addToCloset: true,
    });
    assert.equal((bought.json.createdGarment as GarmentDto).image_url, photo);

    const leave = await api('POST', `/closets/${key}/leave`, memberA.token, { reclaimOwnedItems: true });
    assert.equal(leave.status, 200);
    assert.equal(await fetchUpload(receipt, memberB.token), 404);
    const signed = await api('GET', `/uploads/signed-url/${path.basename(receipt)}`, memberB.token);
    assert.equal(signed.status, 404);
    assert.equal(await fetchUpload(receipt, memberA.token), 200);
    assert.equal(await fetchUpload(photo, memberB.token), 200);
  });

  it('releases older checks, and leaves checks alone while the garment is still there', async () => {
    const key = await shareCloset(memberB, memberA, 'Older checks');
    const created = await createGarment(memberA.token, key, 'Older', {
      ownership_scope: 'personal',
      image_data: makePngDataUrl(71),
    });
    const garment = created.json.garment as GarmentDto;
    const check = await api('POST', '/shopping/analyze', memberB.token, {
      closet_owner: key,
      candidate_name: 'Older check',
      category: 'top',
      subcategory: 'shirt',
      image_url: garment.image_url,
      save_history: true,
    });
    const saved = async () =>
      (await dbMod.default
        .prepare('SELECT image_url, picture_released FROM shopping_checks WHERE id = ?')
        .get(check.json.checkId)) as { image_url: string; picture_released: number };
    // New checks of a stored picture never open it on their own. Older ones were saved without the mark.
    assert.equal(Number((await saved()).picture_released), 1);
    await dbMod.default
      .prepare('UPDATE shopping_checks SET picture_released = 0 WHERE id = ?')
      .run(check.json.checkId);
    await uploadAccess.releaseDepartedCheckPictures(dbMod.default);
    assert.equal(Number((await saved()).picture_released), 0);

    // The garment moved out before departures released the pictures.
    await dbMod.default
      .prepare('UPDATE garments SET closet_owner = ? WHERE id = ?')
      .run(memberA.defaultCloset, garment.id);
    const bought = await api('POST', '/shopping/decision', memberB.token, {
      checkId: check.json.checkId,
      decision: 'bought',
      addToCloset: true,
    });
    assert.match((bought.json.createdGarment as GarmentDto).image_url, /^\/seed\//);
    const history = await api('GET', `/shopping/history?closet=${key}`, memberB.token);
    assert.equal(JSON.stringify(history.json).includes(garment.image_url), false);
    assert.equal(await uploadAccess.releaseDepartedCheckPictures(dbMod.default), 1);
    // The record itself stays as it was saved.
    assert.equal((await saved()).image_url, garment.image_url);
    assert.equal(Number((await saved()).picture_released), 1);
    assert.equal(await uploadAccess.releaseDepartedCheckPictures(dbMod.default), 0);
  });

  it('refuses a picture that leaves between the first check and the save', async () => {
    const key = await shareCloset(memberB, memberA, 'Leaves meanwhile');
    const created = await createGarment(memberA.token, key, 'Meanwhile', {
      ownership_scope: 'personal',
      image_data: makePngDataUrl(81),
    });
    const garment = created.json.garment as GarmentDto;
    assert.equal(
      await uploadAccess.areUploadsUsableInCloset(dbMod.default, key, [garment.image_url, null, '/seed/a.jpg']),
      true
    );

    // The new back picture is stored after the front address was checked and before the insert.
    const storage = dbMod.storage as unknown as { putUpload: (...args: unknown[]) => Promise<unknown> };
    const original = storage.putUpload;
    storage.putUpload = async (...args: unknown[]) => {
      await dbMod.default
        .prepare('UPDATE garments SET closet_owner = ? WHERE id = ?')
        .run(memberA.defaultCloset, garment.id);
      return original.apply(storage, args);
    };
    try {
      const copy = await createGarment(memberB.token, key, 'Copy', {
        image_url: garment.image_url,
        back_image_data: makePngDataUrl(82),
      });
      assert.equal(copy.status, 403);
    } finally {
      storage.putUpload = original;
    }
    assert.equal(await fetchUpload(garment.image_url, memberB.token), 404);
  });

  it('refuses a wishlist purchase whose stored picture left the closet meanwhile', async () => {
    const key = await shareCloset(memberB, memberA, 'Wishlist meanwhile');
    const created = await createGarment(memberA.token, key, 'Leaves first', {
      ownership_scope: 'personal',
      image_data: makePngDataUrl(91),
    });
    const garment = created.json.garment as GarmentDto;
    const promote = async (challengeId: string, onGarmentRead: () => Promise<unknown>) => {
      const wish = await createGarment(memberB.token, memberB.wishlistClosetKey, `Wish ${challengeId}`);
      const wishId = Number((wish.json.garment as GarmentDto).id);
      await dbMod.default
        .prepare(
          `INSERT INTO capture_proof_challenges
             (challenge_id, user_id, purpose, garment_id, nonce, motion_prompt_code, status, image_sha256, expires_at)
           VALUES (?, ?, 'possession_verify', ?, 'n', 'm', 'verified', ?, '2099-01-01T00:00:00.000Z')`
        )
        .run(challengeId, memberB.id, wishId, 'a'.repeat(64));
      const token = signPossessionProofToken({
        challengeId,
        userId: memberB.id,
        purpose: 'possession_verify',
        garmentId: wishId,
        imageSha256: 'a'.repeat(64),
      });
      const db = dbMod.default as unknown as { prepare: (sql: string) => { all: (...a: unknown[]) => unknown } };
      const originalPrepare = db.prepare;
      db.prepare = (sql: string) => {
        const statement = originalPrepare.call(db, sql);
        if (sql !== 'SELECT * FROM garments WHERE closet_owner = ?') return statement;
        return {
          all: async (...params: unknown[]) => {
            db.prepare = originalPrepare;
            await onGarmentRead();
            return originalPrepare.call(db, sql).all(...params);
          },
        };
      };
      try {
        return await api('POST', `/garments/${wishId}/promote-to-closet`, memberB.token, {
          targetClosetKey: key,
          captureProofToken: token,
          original_front_data: garment.image_url,
        });
      } finally {
        db.prepare = originalPrepare;
      }
    };

    const stays = await promote('photo-ref-stays', async () => {});
    assert.equal(stays.status, 200);
    assert.equal((stays.json.garment as GarmentDto).original_front_url, garment.image_url);
    await dbMod.default
      .prepare('DELETE FROM garments WHERE id = ?')
      .run(Number((stays.json.garment as GarmentDto).id));

    const leaves = await promote('photo-ref-leaves', () =>
      dbMod.default
        .prepare('UPDATE garments SET closet_owner = ? WHERE id = ?')
        .run(memberA.defaultCloset, garment.id)
    );
    assert.equal(leaves.status, 403);
    assert.equal(await fetchUpload(garment.image_url, memberB.token), 404);
  });

  it('compares a wishlist garment with a photo, and shows the photo only to its owner', async () => {
    const key = await shareCloset(memberB, memberA, 'Wishlist check');
    const wish = await createGarment(memberB.token, memberB.wishlistClosetKey, 'Wished', {
      image_data: makePngDataUrl(101),
    });
    const garment = wish.json.garment as GarmentDto;
    const historyPhoto = async (token: string, checkId: unknown, closet: string) => {
      const res = await api('GET', `/shopping/history?closet=${closet}`, token);
      const rows = res.json.history as Array<{ id: number; image_url: string }>;
      return rows.find((row) => Number(row.id) === Number(checkId))?.image_url || '';
    };
    const check = async (closet: string, token = memberB.token) =>
      api('POST', '/shopping/analyze', token, {
        closet_owner: closet,
        candidate_name: 'Wished',
        category: 'top',
        subcategory: 'shirt',
        image_url: garment.image_url,
        save_history: true,
      });

    const own = await check(memberB.defaultCloset);
    const shared = await check(key);
    assert.equal(own.status, 200);
    assert.equal(shared.status, 200);
    assert.equal(await historyPhoto(memberB.token, own.json.checkId, memberB.defaultCloset), garment.image_url);
    assert.equal(await historyPhoto(memberB.token, shared.json.checkId, key), garment.image_url);

    // The other member sees the check without the wishlist photo and can't use its address.
    assert.match(await historyPhoto(memberA.token, shared.json.checkId, key), /^\/seed\//);
    assert.equal(await fetchUpload(garment.image_url, memberA.token), 404);
    assert.equal((await check(key, memberA.token)).status, 403);

    // The photo goes with the garment, also when it is deleted while the closet stays shared.
    assert.equal((await api('DELETE', `/garments/${garment.id}`, memberB.token)).status, 200);
    assert.match(await historyPhoto(memberB.token, shared.json.checkId, key), /^\/seed\//);
    assert.equal(await fetchUpload(garment.image_url, memberB.token), 404);
  });

  it('gives nothing from a shared closet to a member who is removed while the check runs', async () => {
    const key = await shareCloset(memberB, memberA, 'Removed meanwhile');
    const secret = 'Only for members jacket';
    const made = await createGarment(memberB.token, key, secret, { ownership_scope: 'shared' });
    assert.equal(made.status, 201);
    const analyze = (closetOwner: string, saveHistory = true) =>
      api('POST', '/shopping/analyze', memberA.token, {
        closet_owner: closetOwner,
        candidate_name: 'Candidate',
        category: 'top',
        subcategory: 'shirt',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        image_data: makePngDataUrl(51),
        save_history: saveHistory,
      });
    const setMember = (member: boolean) =>
      member
        ? dbMod.default
            .prepare(
              `INSERT INTO closet_members (closet_id, user_id, role)
               SELECT id, ?, 'editor' FROM closets WHERE closet_key = ?`
            )
            .run(memberA.id, key)
        : dbMod.default
            .prepare(
              'DELETE FROM closet_members WHERE user_id = ? AND closet_id = (SELECT id FROM closets WHERE closet_key = ?)'
            )
            .run(memberA.id, key);

    for (const closetOwner of [memberA.defaultCloset, key]) {
      const before = await analyze(closetOwner);
      assert.equal(before.status, 200);
      assert.ok(JSON.stringify(before.json).includes(secret), 'a member still gets the shared hint');

      const storage = dbMod.storage as unknown as {
        putUpload: (...args: unknown[]) => Promise<unknown>;
      };
      const original = storage.putUpload;
      storage.putUpload = async (...args: unknown[]) => {
        await setMember(false);
        return original.apply(storage, args);
      };
      try {
        const during = await analyze(closetOwner);
        assert.equal(JSON.stringify(during.json).includes(secret), false);
        assert.equal(during.status, closetOwner === key ? 403 : 200);
      } finally {
        storage.putUpload = original;
        await setMember(true);
      }

      // Removed even later: after the closets were read again, right before the garments are read.
      const db = dbMod.default as unknown as { prepare: (sql: string) => { all: (...a: unknown[]) => unknown } };
      const originalPrepare = db.prepare;
      let removed = false;
      db.prepare = (sql: string) => {
        const statement = originalPrepare.call(db, sql);
        if (removed || !sql.startsWith('SELECT * FROM garments WHERE')) return statement;
        return {
          all: async (...params: unknown[]) => {
            removed = true;
            db.prepare = originalPrepare;
            await setMember(false);
            return originalPrepare.call(db, sql).all(...params);
          },
        };
      };
      try {
        const late = await analyze(closetOwner, false);
        assert.equal(removed, true);
        assert.equal(late.status, 200);
        assert.equal(JSON.stringify(late.json).includes(secret), false);
      } finally {
        db.prepare = originalPrepare;
        await setMember(true);
      }
    }
  });

  it('checks access before wishlist validation in possession verification and authenticity routes', async () => {
    // Phase 1: verify-possession answers another member's wishlist and regular garments like a missing one.
    const p1Regular = await api('POST', `/garments/${memberARegularId}/verify-possession`, memberB.token, {});
    const p1Wishlist = await api('POST', `/garments/${memberAWishlistId}/verify-possession`, memberB.token, {});
    const p1Missing = await api('POST', '/garments/99999999/verify-possession', memberB.token, {});
    assert.equal(p1Missing.status, 404);
    assert.deepEqual(p1Regular, p1Missing);
    assert.deepEqual(p1Wishlist, p1Missing);

    // Owner still receives the wishlist validation error for their own wishlist garment.
    const p1OwnWishlist = await api('POST', `/garments/${memberAWishlistId}/verify-possession`, memberA.token, {});
    assert.equal(p1OwnWishlist.status, 400);
    assert.equal(p1OwnWishlist.json.code, 'WISHLIST_NOT_VERIFIABLE');

    // Phase 3: authenticity checkout returns identical 403 GARMENT_FORBIDDEN for another member's garments.
    const checkoutRegular = await api('POST', '/authenticity/checkout', memberB.token, {
      garmentId: memberARegularId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
    });
    const checkoutWishlist = await api('POST', '/authenticity/checkout', memberB.token, {
      garmentId: memberAWishlistId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
    });
    assert.equal(checkoutRegular.status, 403);
    assert.deepEqual(checkoutWishlist, checkoutRegular);

    const checkoutOwnWishlist = await api('POST', '/authenticity/checkout', memberA.token, {
      garmentId: memberAWishlistId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
    });
    assert.equal(checkoutOwnWishlist.status, 400);
    assert.equal(checkoutOwnWishlist.json.code, 'WISHLIST_NOT_VERIFIABLE');

    // Phase 3: authenticity submission returns identical 403 GARMENT_FORBIDDEN for another member's garments.
    const submitRegular = await api('POST', '/authenticity/submissions', memberB.token, {
      garmentId: memberARegularId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      capturedAngles: [],
    });
    const submitWishlist = await api('POST', '/authenticity/submissions', memberB.token, {
      garmentId: memberAWishlistId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      capturedAngles: [],
    });
    assert.equal(submitRegular.status, 403);
    assert.deepEqual(submitWishlist, submitRegular);

    const submitOwnWishlist = await api('POST', '/authenticity/submissions', memberA.token, {
      garmentId: memberAWishlistId,
      partnerId: 'legitgrails',
      turnaroundTier: 'standard',
      capturedAngles: [],
    });
    assert.equal(submitOwnWishlist.status, 400);
    assert.equal(submitOwnWishlist.json.code, 'WISHLIST_NOT_VERIFIABLE');

    // Phase 3: authenticity inscription returns identical 403 GARMENT_FORBIDDEN for another member's garments.
    const inscribeRegular = await api(
      'PATCH',
      `/authenticity/garments/${memberARegularId}/inscription`,
      memberB.token,
      { inscription: 'note' }
    );
    const inscribeWishlist = await api(
      'PATCH',
      `/authenticity/garments/${memberAWishlistId}/inscription`,
      memberB.token,
      { inscription: 'note' }
    );
    assert.equal(inscribeRegular.status, 403);
    assert.deepEqual(inscribeWishlist, inscribeRegular);

    const inscribeOwnWishlist = await api(
      'PATCH',
      `/authenticity/garments/${memberAWishlistId}/inscription`,
      memberA.token,
      { inscription: 'note' }
    );
    assert.equal(inscribeOwnWishlist.status, 400);
    assert.equal(inscribeOwnWishlist.json.code, 'WISHLIST_NOT_VERIFIABLE');
  });
});
