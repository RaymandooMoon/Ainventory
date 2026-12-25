// API tests enforcing write-time shared-closet membership & role checks (CLOSET_ACCESS_REVOKED)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-closet-revoked-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-closet-revoked.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  closetServiceMod,
  lifeServiceMod,
  i18nMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/closetService.js'),
  import('../../server/garmentLifeEventService.js'),
  import('../../src/utils/i18n.ts'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface UserCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
}

interface DbStatement {
  get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
  all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
  run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
}

interface DbLike {
  exec: (sql: string) => Promise<void>;
  prepare: (sql: string) => DbStatement;
  transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
}

interface StorageLike {
  putUpload: (
    filename: string,
    buffer: Buffer,
    contentType?: string
  ) => Promise<{ url: string; storage: string; key: string }>;
  readUploadBuffer: (
    filename: string
  ) => Promise<{ buffer: Buffer; contentType: string } | null>;
  deleteUpload: (filename: string) => Promise<unknown>;
}

const db = dbMod.default as unknown as DbLike;
const storage = dbMod.storage as unknown as StorageLike;
const {
  CLOSET_ACCESS_REVOKED_CODE,
  CLOSET_ACCESS_REVOKED_MESSAGE_EN,
  CLOSET_ACCESS_REVOKED_MESSAGE_KO,
  getAuthorizedClosetsForUser,
  removeClosetMember,
  withClosetWrite,
} = closetServiceMod;
const { localizeApiMessage } = i18nMod;

describe('Shared closet write-time revocation guard (CLOSET_ACCESS_REVOKED)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let owner!: UserCtx;
  let member!: UserCtx;
  let ownerRow!: Record<string, unknown>;
  let memberRow!: Record<string, unknown>;
  let sharedClosetKey = '';
  let sharedClosetId = 0;
  let sharedGarmentId = 0;
  let sharedOutfitId = 0;

  const origTransaction = db.transaction.bind(db);
  const origPrepare = db.prepare.bind(db);
  const origPutUpload = storage.putUpload.bind(storage);
  const origDeleteUpload = storage.deleteUpload.bind(storage);

  let beforeNextTx: (() => Promise<void>) | null = null;
  let afterNextUpload: ((storedUrl: string) => Promise<void>) | null = null;
  const uploadedFilesToClean = new Set<string>();

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ): Promise<{ status: number; json: Record<string, unknown> }> {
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

  async function createUser(username: string): Promise<UserCtx> {
    const password = 'ClosetUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { id: number; defaultCloset: string };
    return {
      id: Number(user.id),
      username,
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
    };
  }

  async function ensureMemberAsEditor(): Promise<void> {
    await db
      .prepare(
        `INSERT INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', ?)
         ON CONFLICT(closet_id, user_id) DO UPDATE SET role = 'editor'`
      )
      .run(sharedClosetId, member.id, member.username);
  }

  async function removeMemberNow(): Promise<void> {
    const res = await removeClosetMember(db, ownerRow, sharedClosetKey, member.id);
    assert.equal(res.ok, true);
  }

  async function demoteMemberToViewer(): Promise<void> {
    await db
      .prepare("UPDATE closet_members SET role = 'viewer' WHERE closet_id = ? AND user_id = ?")
      .run(sharedClosetId, member.id);
  }

  async function countRows(table: string, closetOwner: string): Promise<number> {
    const row = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE closet_owner = ?`)
      .get(closetOwner);
    return Number(row?.cnt ?? 0);
  }

  function assertRevoked(res: { status: number; json: Record<string, unknown> }): void {
    assert.equal(res.status, 403);
    assert.equal(res.json.code, CLOSET_ACCESS_REVOKED_CODE);
    assert.equal(res.json.error, CLOSET_ACCESS_REVOKED_MESSAGE_KO);
  }

  async function assertUploadDeletedImmediately(uploadUrl: string): Promise<void> {
    assert.ok(uploadUrl.startsWith('/uploads/'), `Expected /uploads/ URL, got ${uploadUrl}`);
    const filename = path.basename(uploadUrl);
    const expectedKey = `uploads/${filename}`;
    assert.equal(await storage.readUploadBuffer(filename), null, `Expected ${filename} to be deleted`);
    const row = await db
      .prepare('SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ?')
      .get(expectedKey);
    assert.equal(row, undefined, `Did not expect ${expectedKey} to be queued when delete succeeded`);
  }

  async function assertPendingDeletionFor(uploadUrl: string): Promise<void> {
    assert.ok(uploadUrl.startsWith('/uploads/'), `Expected /uploads/ URL, got ${uploadUrl}`);
    const expectedKey = `uploads/${path.basename(uploadUrl)}`;
    const row = await db
      .prepare('SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ?')
      .get(expectedKey);
    assert.equal(row?.storage_key, expectedKey);
  }

  before(async () => {
    db.transaction = (async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      if (beforeNextTx) {
        const hook = beforeNextTx;
        beforeNextTx = null;
        await hook();
      }
      return origTransaction(fn);
    }) as DbLike['transaction'];

    storage.putUpload = async (filename, buffer, contentType) => {
      const stored = await origPutUpload(filename, buffer, contentType);
      if (stored?.url) uploadedFilesToClean.add(stored.url);
      if (afterNextUpload) {
        const hook = afterNextUpload;
        afterNextUpload = null;
        await hook(stored.url);
      }
      return stored;
    };

    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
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

    owner = await createUser('revoked_owner_u');
    member = await createUser('revoked_member_u');

    const loadedOwner = await db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id);
    const loadedMember = await db.prepare('SELECT * FROM users WHERE id = ?').get(member.id);
    assert.ok(loadedOwner);
    assert.ok(loadedMember);
    ownerRow = loadedOwner;
    memberRow = loadedMember;

    const createdCloset = await api('POST', '/closets', owner.token, { name: 'Revocation Shared' });
    assert.equal(createdCloset.status, 201);
    sharedClosetKey = String((createdCloset.json.closet as { closetKey: string }).closetKey);
    sharedClosetId = Number((createdCloset.json.closet as { id: number }).id);

    const invite = await api('POST', '/closets/invitations', owner.token, {
      closetKey: sharedClosetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(invite.status, 201);
    const invitePath = String(invite.json.invitePath || '');
    const rawToken = decodeURIComponent(invitePath.split('/invite/')[1] || '');
    assert.ok(rawToken.length >= 16);

    const accept = await api('POST', `/closets/invitations/${rawToken}/accept`, member.token);
    assert.equal(accept.status, 200);

    const garmentRes = await api('POST', '/garments', owner.token, {
      closet_owner: sharedClosetKey,
      name: '공유 기준 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      fabric: 'cotton',
    });
    assert.equal(garmentRes.status, 201);
    sharedGarmentId = Number((garmentRes.json.garment as { id: number }).id);

    const outfitRes = await api('POST', '/outfits', owner.token, {
      closet_owner: sharedClosetKey,
      title: '공유 기준 코디',
      item_ids: [sharedGarmentId],
    });
    assert.equal(outfitRes.status, 201);
    sharedOutfitId = Number(outfitRes.json.id);
  });

  after(async () => {
    beforeNextTx = null;
    afterNextUpload = null;
    db.transaction = origTransaction;
    db.prepare = origPrepare;
    storage.putUpload = origPutUpload;
    storage.deleteUpload = origDeleteUpload;

    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    for (const url of uploadedFilesToClean) {
      await storage.deleteUpload(path.basename(url)).catch(() => {});
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('localizes the Korean revoked message into the exact English message', () => {
    assert.equal(
      localizeApiMessage(CLOSET_ACCESS_REVOKED_MESSAGE_KO, 'en'),
      CLOSET_ACCESS_REVOKED_MESSAGE_EN
    );
    assert.equal(
      localizeApiMessage(CLOSET_ACCESS_REVOKED_MESSAGE_KO, 'en'),
      'Not saved: you are no longer in this shared closet, or your role changed.'
    );
  });

  it('rejects POST /garments after upload when member is removed and deletes the file (or queues when delete fails)', async () => {
    await ensureMemberAsEditor();
    const beforeCount = await countRows('garments', sharedClosetKey);
    let savedUploadUrl = '';

    afterNextUpload = async (url) => {
      savedUploadUrl = url;
      await removeMemberNow();
    };

    const res = await api('POST', '/garments', member.token, {
      closet_owner: sharedClosetKey,
      name: '늦게 도착한 니트',
      category: 'top',
      subcategory: 'knit',
      color_name: '네이비',
      color_hex: '#1E293B',
      image_data: TINY_PNG_DATA_URL,
    });

    assertRevoked(res);
    assert.equal(await countRows('garments', sharedClosetKey), beforeCount);
    await assertUploadDeletedImmediately(savedUploadUrl);

    // When storage deletion fails, the refused save queues the key in pending_storage_deletions.
    await ensureMemberAsEditor();
    let queuedUploadUrl = '';
    let deleteAttempted = false;
    afterNextUpload = async (url) => {
      queuedUploadUrl = url;
      await removeMemberNow();
    };
    storage.deleteUpload = async (filename: string) => {
      if (queuedUploadUrl && filename === path.basename(queuedUploadUrl)) {
        deleteAttempted = true;
        throw new Error('simulated storage delete failure');
      }
      return origDeleteUpload(filename);
    };
    try {
      const queuedRes = await api('POST', '/garments', member.token, {
        closet_owner: sharedClosetKey,
        name: '삭제 실패 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E293B',
        image_data: TINY_PNG_DATA_URL,
      });

      assertRevoked(queuedRes);
      assert.equal(await countRows('garments', sharedClosetKey), beforeCount);
      assert.equal(deleteAttempted, true);
      assert.ok(await storage.readUploadBuffer(path.basename(queuedUploadUrl)));
      await assertPendingDeletionFor(queuedUploadUrl);
    } finally {
      storage.deleteUpload = origDeleteUpload;
    }
  });

  it('rejects PATCH /garments/:id after upload when member is removed and queues the uploaded file', async () => {
    await ensureMemberAsEditor();
    const beforeRow = await db.prepare('SELECT name, image_url FROM garments WHERE id = ?').get(sharedGarmentId);
    let savedUploadUrl = '';

    afterNextUpload = async (url) => {
      savedUploadUrl = url;
      await removeMemberNow();
    };

    const res = await api('PATCH', `/garments/${sharedGarmentId}`, member.token, {
      name: '바뀌면 안 되는 이름',
      image_data: TINY_PNG_DATA_URL,
    });

    assertRevoked(res);
    const afterRow = await db.prepare('SELECT name, image_url FROM garments WHERE id = ?').get(sharedGarmentId);
    assert.equal(afterRow?.name, beforeRow?.name);
    assert.equal(afterRow?.image_url, beforeRow?.image_url);
    await assertPendingDeletionFor(savedUploadUrl);
  });

  it('rejects garment wear, delete, life event, and sample import when member is removed mid-request', async () => {
    await ensureMemberAsEditor();
    const beforeGarments = await countRows('garments', sharedClosetKey);
    const beforeWear = await db.prepare('SELECT wear_count FROM garments WHERE id = ?').get(sharedGarmentId);

    beforeNextTx = removeMemberNow;
    assertRevoked(await api('POST', `/garments/${sharedGarmentId}/wear`, member.token));
    const afterWear = await db.prepare('SELECT wear_count FROM garments WHERE id = ?').get(sharedGarmentId);
    assert.equal(afterWear?.wear_count, beforeWear?.wear_count);

    await ensureMemberAsEditor();
    beforeNextTx = removeMemberNow;
    assertRevoked(await api('DELETE', `/garments/${sharedGarmentId}`, member.token));
    assert.ok(await db.prepare('SELECT id FROM garments WHERE id = ?').get(sharedGarmentId));

    await ensureMemberAsEditor();
    const seoulToday = lifeServiceMod.getSeoulTodayIso();
    const beforeLifeRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?')
      .get(sharedGarmentId);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', `/garments/${sharedGarmentId}/life`, member.token, {
        kind: 'wash',
        eventDate: seoulToday,
        method: 'home',
      })
    );
    const afterLifeRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?')
      .get(sharedGarmentId);
    assert.equal(Number(afterLifeRow?.cnt ?? 0), Number(beforeLifeRow?.cnt ?? 0));

    await ensureMemberAsEditor();
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', '/garments/import-samples', member.token, {
        closet_owner: sharedClosetKey,
        sample_keys: [],
      })
    );
    assert.equal(await countRows('garments', sharedClosetKey), beforeGarments);
  });

  it('rejects outfits, calendar, packing list, shopping analyze/decision, and laundry basket when removed mid-request', async () => {
    // 1) Outfits
    await ensureMemberAsEditor();
    const beforeOutfits = await countRows('outfits', sharedClosetKey);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', '/outfits', member.token, {
        closet_owner: sharedClosetKey,
        title: '차단될 코디',
        item_ids: [sharedGarmentId],
      })
    );
    assert.equal(await countRows('outfits', sharedClosetKey), beforeOutfits);

    // 2) Calendar (direct shared-closet write)
    await ensureMemberAsEditor();
    const todayIso = new Date().toISOString().slice(0, 10);
    const beforeLogs = await countRows('wear_logs', sharedClosetKey);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', '/calendar', member.token, {
        closet_owner: sharedClosetKey,
        worn_date: todayIso,
        item_ids: [sharedGarmentId],
        status: 'worn',
      })
    );
    assert.equal(await countRows('wear_logs', sharedClosetKey), beforeLogs);

    // 2b) Calendar writing to personal closet while linking a shared outfit whose membership is revoked
    await ensureMemberAsEditor();
    const beforePersonalLogs = await countRows('wear_logs', member.defaultCloset);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', '/calendar', member.token, {
        closet_owner: member.defaultCloset,
        worn_date: todayIso,
        outfit_id: sharedOutfitId,
        status: 'worn',
      })
    );
    assert.equal(await countRows('wear_logs', member.defaultCloset), beforePersonalLogs);

    // 3) Packing list
    await ensureMemberAsEditor();
    const beforeLists = await countRows('packing_lists', sharedClosetKey);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', '/packing-lists', member.token, {
        closet_owner: sharedClosetKey,
        title: '차단될 여행',
        destination: '도쿄',
        climate: 'mild',
      })
    );
    assert.equal(await countRows('packing_lists', sharedClosetKey), beforeLists);

    // 4) Shopping analyze (with upload -> queued in pending_storage_deletions)
    await ensureMemberAsEditor();
    const beforeChecks = await countRows('shopping_checks', sharedClosetKey);
    let shoppingUploadUrl = '';
    afterNextUpload = async (url) => {
      shoppingUploadUrl = url;
      await removeMemberNow();
    };
    assertRevoked(
      await api('POST', '/shopping/analyze', member.token, {
        closet_owner: sharedClosetKey,
        candidate_name: '차단될 쇼핑 스웨터',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E293B',
        price: 89000,
        image_data: TINY_PNG_DATA_URL,
        save_history: true,
      })
    );
    assert.equal(await countRows('shopping_checks', sharedClosetKey), beforeChecks);
    await assertPendingDeletionFor(shoppingUploadUrl);

    // 5) Shopping decision
    await ensureMemberAsEditor();
    const seededCheck = await api('POST', '/shopping/analyze', owner.token, {
      closet_owner: sharedClosetKey,
      candidate_name: '판독 기준 스웨터',
      category: 'top',
      subcategory: 'knit',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      price: 99000,
      save_history: true,
    });
    assert.equal(seededCheck.status, 200);
    const checkId = Number(seededCheck.json.checkId);
    const beforeDecisionGarments = await countRows('garments', sharedClosetKey);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('POST', '/shopping/decision', member.token, {
        checkId,
        decision: 'purchased',
        addToCloset: true,
      })
    );
    const checkAfter = await db
      .prepare('SELECT decision FROM shopping_checks WHERE id = ?')
      .get(checkId);
    assert.equal(checkAfter?.decision, 'undecided');
    assert.equal(await countRows('garments', sharedClosetKey), beforeDecisionGarments);

    // 6) Laundry basket
    await ensureMemberAsEditor();
    const beforeMeta = await db
      .prepare('SELECT version FROM closet_laundry_meta WHERE closet_owner = ?')
      .get(sharedClosetKey);
    const beforeBasket = await db
      .prepare('SELECT COUNT(*) AS cnt FROM laundry_basket_items WHERE closet_owner = ?')
      .get(sharedClosetKey);
    beforeNextTx = removeMemberNow;
    assertRevoked(
      await api('PUT', '/laundry-basket', member.token, {
        closet_owner: sharedClosetKey,
        garmentIds: [sharedGarmentId],
      })
    );
    const afterMeta = await db
      .prepare('SELECT version FROM closet_laundry_meta WHERE closet_owner = ?')
      .get(sharedClosetKey);
    const afterBasket = await db
      .prepare('SELECT COUNT(*) AS cnt FROM laundry_basket_items WHERE closet_owner = ?')
      .get(sharedClosetKey);
    assert.equal(afterMeta?.version, beforeMeta?.version);
    assert.equal(Number(afterBasket?.cnt ?? 0), Number(beforeBasket?.cnt ?? 0));
  });

  it('rejects writes when an editor is demoted to viewer mid-request and excludes viewers from allWritable', async () => {
    await ensureMemberAsEditor();
    const beforeGarments = await countRows('garments', sharedClosetKey);
    let demotedUploadUrl = '';

    afterNextUpload = async (url) => {
      demotedUploadUrl = url;
      await demoteMemberToViewer();
    };
    assertRevoked(
      await api('POST', '/garments', member.token, {
        closet_owner: sharedClosetKey,
        name: '뷰어 전환 후 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '그레이',
        color_hex: '#808080',
        image_data: TINY_PNG_DATA_URL,
      })
    );
    assert.equal(await countRows('garments', sharedClosetKey), beforeGarments);
    await assertUploadDeletedImmediately(demotedUploadUrl);

    // When storage deletion fails after demotion, queue the key in pending_storage_deletions.
    await ensureMemberAsEditor();
    let queuedDemotedUrl = '';
    let demotedDeleteAttempted = false;
    afterNextUpload = async (url) => {
      queuedDemotedUrl = url;
      await demoteMemberToViewer();
    };
    storage.deleteUpload = async (filename: string) => {
      if (queuedDemotedUrl && filename === path.basename(queuedDemotedUrl)) {
        demotedDeleteAttempted = true;
        throw new Error('simulated storage delete failure');
      }
      return origDeleteUpload(filename);
    };
    try {
      assertRevoked(
        await api('POST', '/garments', member.token, {
          closet_owner: sharedClosetKey,
          name: '뷰어 전환 삭제 실패 니트',
          category: 'top',
          subcategory: 'knit',
          color_name: '그레이',
          color_hex: '#808080',
          image_data: TINY_PNG_DATA_URL,
        })
      );
      assert.equal(await countRows('garments', sharedClosetKey), beforeGarments);
      assert.equal(demotedDeleteAttempted, true);
      assert.ok(await storage.readUploadBuffer(path.basename(queuedDemotedUrl)));
      await assertPendingDeletionFor(queuedDemotedUrl);
    } finally {
      storage.deleteUpload = origDeleteUpload;
    }

    // Pre-existing viewer is readable but excluded from writable closets.
    const viewerAuth = await getAuthorizedClosetsForUser(db, memberRow, memberRow.role);
    assert.ok(viewerAuth.allReadable.includes(sharedClosetKey));
    assert.ok(!viewerAuth.allWritable.includes(sharedClosetKey));

    // Re-test outfit demotion mid-request.
    await ensureMemberAsEditor();
    const beforeOutfits = await countRows('outfits', sharedClosetKey);
    beforeNextTx = demoteMemberToViewer;
    assertRevoked(
      await api('POST', '/outfits', member.token, {
        closet_owner: sharedClosetKey,
        title: '뷰어 전환 후 코디',
        item_ids: [sharedGarmentId],
      })
    );
    assert.equal(await countRows('outfits', sharedClosetKey), beforeOutfits);
  });

  it('keeps personal closet writes working with zero extra closet_members queries on fast paths', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);

    const garmentRes = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name: '내 개인 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#FFFFFF',
    });
    assert.equal(garmentRes.status, 201);
    const personalGarmentId = Number((garmentRes.json.garment as { id: number }).id);

    const outfitRes = await api('POST', '/outfits', member.token, {
      closet_owner: member.defaultCloset,
      title: '내 개인 코디',
      item_ids: [personalGarmentId],
    });
    assert.equal(outfitRes.status, 201);

    const calRes = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: todayIso,
      item_ids: [personalGarmentId],
      status: 'worn',
    });
    assert.equal(calRes.status, 201);

    const packRes = await api('POST', '/packing-lists', member.token, {
      closet_owner: member.defaultCloset,
      title: '내 개인 여행',
      destination: '서울',
      climate: 'mild',
    });
    assert.equal(packRes.status, 201);

    const shopRes = await api('POST', '/shopping/analyze', member.token, {
      closet_owner: member.defaultCloset,
      candidate_name: '개인 쇼핑 확인',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#FFFFFF',
      price: 55000,
      save_history: true,
    });
    assert.equal(shopRes.status, 200);

    let membershipQueries = 0;
    db.prepare = (sql: string): DbStatement => {
      if (sql.toLowerCase().includes('closet_members')) membershipQueries += 1;
      return origPrepare(sql);
    };
    try {
      const personalResult = await withClosetWrite(
        db,
        {
          userId: member.id,
          closetKey: member.defaultCloset,
          need: 'editor',
          defaultCloset: member.defaultCloset,
          skipMembershipCheck: true,
        },
        async () => 'ok'
      );
      assert.equal(personalResult, 'ok');

      const ownWishlistResult = await withClosetWrite(
        db,
        { userId: member.id, closetKey: `wishlist_u${member.id}`, need: 'editor' },
        async () => 'wishlist-ok'
      );
      assert.equal(ownWishlistResult, 'wishlist-ok');

      await assert.rejects(
        () =>
          withClosetWrite(
            db,
            { userId: member.id, closetKey: `wishlist_u${owner.id}`, need: 'editor' },
            async () => 'nope'
          ),
        (err: unknown) => {
          const e = err as { status?: number; code?: string };
          return e.status === 403 && e.code === CLOSET_ACCESS_REVOKED_CODE;
        }
      );
      assert.equal(membershipQueries, 0);
    } finally {
      db.prepare = origPrepare;
    }
  });

  it('reuses active transactions without nesting and enforces elevated role requirements', async () => {
    await ensureMemberAsEditor();
    let txCalls = 0;
    const prevTx = db.transaction;
    db.transaction = (async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      txCalls += 1;
      return origTransaction(fn);
    }) as DbLike['transaction'];

    try {
      const value = await withClosetWrite(
        db,
        { userId: member.id, closetKey: sharedClosetKey, need: 'editor' },
        async () =>
          withClosetWrite(
            db,
            { userId: member.id, closetKey: sharedClosetKey, need: 'editor' },
            async () => 'nested-ok'
          )
      );
      assert.equal(value, 'nested-ok');
      assert.equal(txCalls, 1);

      txCalls = 0;
      await assert.rejects(
        () =>
          withClosetWrite(
            db,
            { userId: member.id, closetKey: sharedClosetKey, need: 'editor' },
            async () =>
              withClosetWrite(
                db,
                { userId: member.id, closetKey: sharedClosetKey, need: 'owner' },
                async () => 'should-fail'
              )
          ),
        (err: unknown) => {
          const e = err as { status?: number; code?: string };
          return e.status === 403 && e.code === CLOSET_ACCESS_REVOKED_CODE;
        }
      );
      assert.equal(txCalls, 1);
    } finally {
      db.transaction = prevTx;
    }

    // Owner removes member through HTTP API; subsequent direct write is rejected with 403.
    const removed = await api('DELETE', `/closets/${sharedClosetKey}/members/${member.id}`, owner.token);
    assert.equal(removed.status, 200);
    await assert.rejects(
      () =>
        withClosetWrite(
          db,
          { userId: member.id, closetKey: sharedClosetKey, need: 'editor' },
          async () => 'after-remove'
        ),
      (err: unknown) => {
        const e = err as { status?: number; code?: string };
        return e.status === 403 && e.code === CLOSET_ACCESS_REVOKED_CODE;
      }
    );
  });
});
