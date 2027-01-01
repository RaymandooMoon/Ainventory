import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginAsLiveMember } from './helpers/liveAuth.ts';

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
] as const;

const RESULTS_DIR = path.resolve('test-results');
const NOTICE_KO = 'AI가 만든 그림입니다. 실제 모습과 다를 수 있습니다.';

async function assertNoHorizontalScroll(page: Page, scrollSelector?: string) {
  const overflow = await page.evaluate((sel) => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    if (!sel) return { docOverflow, boxOverflow: 0 };
    const el = document.querySelector(sel);
    const boxOverflow = el ? el.scrollWidth - el.clientWidth : 0;
    return { docOverflow, boxOverflow };
  }, scrollSelector);
  expect(overflow.docOverflow, 'document horizontal overflow').toBeLessThanOrEqual(1);
  expect(overflow.boxOverflow, `${scrollSelector || 'box'} horizontal overflow`).toBeLessThanOrEqual(1);
}

async function assertNoOverlappingButtons(container: Locator) {
  const overlaps = await container.evaluate((root) => {
    const excludedClasses = ['look-memory-card-open-hit', 'look-album-hero-open-hit'];
    const buttons = Array.from(root.querySelectorAll('button')).filter((btn) => {
      if (excludedClasses.some((cls) => btn.classList.contains(cls))) return false;
      const style = window.getComputedStyle(btn);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = btn.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    });
    const hits: string[] = [];
    for (let i = 0; i < buttons.length; i += 1) {
      for (let j = i + 1; j < buttons.length; j += 1) {
        const aBtn = buttons[i];
        const bBtn = buttons[j];
        if (aBtn.contains(bBtn) || bBtn.contains(aBtn)) continue;
        const a = aBtn.getBoundingClientRect();
        const b = bBtn.getBoundingClientRect();
        const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapW > 1 && overlapH > 1) {
          const aLabel = (aBtn.getAttribute('aria-label') || aBtn.textContent || '').trim().slice(0, 24);
          const bLabel = (bBtn.getAttribute('aria-label') || bBtn.textContent || '').trim().slice(0, 24);
          hits.push(`${aLabel} <-> ${bLabel}`);
        }
      }
    }
    return hits;
  });
  expect(overlaps, `overlapping buttons: ${overlaps.join(', ')}`).toEqual([]);
}

async function seedTwoLookAlbumEntries(page: Page, ownerId: string) {
  await page.evaluate(async (uid) => {
    window.localStorage.setItem('ainventory_device_owner_v1', uid);

    const pad = (n: number) => String(n).padStart(2, '0');
    const formatLocal = (dt: Date) =>
      `${String(dt.getFullYear()).padStart(4, '0')}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

    const now = new Date();
    const year = now.getFullYear() - 1;
    const month = now.getMonth() + 1;
    const maxDay = new Date(year, month, 0).getDate();
    const yearAgoDate = new Date(year, month - 1, Math.min(now.getDate(), maxDay));
    const yearAgoDay = formatLocal(yearAgoDate);

    const lastWeekDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
    const lastWeekDay = formatLocal(lastWeekDate);

    const makeSolidBlob = async (hex: string): Promise<Blob> => {
      const canvas = document.createElement('canvas');
      canvas.width = 360;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return new Blob([new Uint8Array(64).fill(1)], { type: 'image/png' });
      }
      ctx.fillStyle = hex;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((res) => resolve(res), 'image/png')
      );
      return blob || new Blob([new Uint8Array(64).fill(1)], { type: 'image/png' });
    };

    const [yearAgoBlob, lastWeekBlob] = await Promise.all([
      makeSolidBlob('#2F3A4A'),
      makeSolidBlob('#6B7280'),
    ]);

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      // No version: the page may have opened the album first, with its own newer version.
      const req = indexedDB.open('ainventory_look_album_v1');
      req.onupgradeneeded = () => {
        const database = req.result;
        const store = database.objectStoreNames.contains('looks')
          ? req.transaction!.objectStore('looks')
          : database.createObjectStore('looks', { keyPath: 'key' });
        if (!store.indexNames.contains('ownerId_dayKey')) {
          store.createIndex('ownerId_dayKey', ['ownerId', 'dayKey'], { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open look album DB'));
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('looks', 'readwrite');
        const store = tx.objectStore('looks');
        store.clear();
        const yearAgoEntry = {
          key: `${uid}:${yearAgoDay}:e2e_year_ago`,
          ownerId: uid,
          dayKey: yearAgoDay,
          createdAt: yearAgoDate.getTime(),
          picture: yearAgoBlob,
          bytes: yearAgoBlob.size,
          garments: [
            { id: 9101, name: '차콜 울 코트', category: 'outer', brand: 'Studio' },
            { id: 9102, name: '아이보리 니트', category: 'top', brand: 'Studio' },
          ],
          weather: { conditionKey: 'clear', tempC: 3, city: 'Seoul' },
          styleMode: 'photorealistic',
          avatarConfigHash: 'e2e-hash',
          outfitComboId: 'e2e_year_ago',
          outfitLabel: '차콜 울 코트 · 아이보리 니트',
          bodyEstimated: false,
          worn: true,
        };
        const lastWeekEntry = {
          key: `${uid}:${lastWeekDay}:e2e_last_week`,
          ownerId: uid,
          dayKey: lastWeekDay,
          createdAt: lastWeekDate.getTime(),
          picture: lastWeekBlob,
          bytes: lastWeekBlob.size,
          garments: [{ id: 9103, name: '네이비 자켓', category: 'outer', brand: 'Studio' }],
          weather: { conditionKey: 'cloudy', tempC: 6, city: 'Seoul' },
          styleMode: 'photorealistic',
          avatarConfigHash: 'e2e-hash',
          outfitComboId: 'e2e_last_week',
          outfitLabel: '네이비 자켓',
          bodyEstimated: false,
          worn: false,
        };
        store.put(yearAgoEntry);
        store.put(lastWeekEntry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to seed look album entries'));
        tx.onabort = () => reject(tx.error || new Error('Look album seed aborted'));
      });
    } finally {
      db.close();
    }
  }, ownerId);
}

function buildMockTurnaround2x2PngDataUrl(variantSeed = 11): string {
  const width = 192;
  const height = 288;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  const quadW = width / 2;
  const quadH = height / 2;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (width * 4 + 1);
    raw[rowOffset] = 0;
    const localY = y % quadH;
    for (let x = 0; x < width; x += 1) {
      const localX = x % quadW;
      const px = rowOffset + 1 + x * 4;
      let r = 148;
      let g = 163;
      let b = 184;
      const inHead = localY >= 14 && localY <= 30 && localX >= 43 && localX <= 53;
      const inTorsoAndLegs = localY >= 31 && localY <= 128 && localX >= 33 && localX <= 63;
      if (inHead) {
        r = 204;
        g = 162;
        b = 134;
      } else if (inTorsoAndLegs) {
        r = 36 + ((variantSeed * 37) % 160);
        g = 48 + ((variantSeed * 23) % 140);
        b = 62 + ((variantSeed * 19) % 130);
      }
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function prepareLookAlbumAskState(page: Page, ownerId: string) {
  await page.evaluate(async (uid) => {
    window.localStorage.setItem('ainventory_device_owner_v1', uid);
    window.localStorage.setItem(
      `ainventory_look_album_settings_v1:${uid}`,
      JSON.stringify({ keep: 'ask', keepAfterSignOut: false })
    );
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('ainventory_look_album_v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open look album DB'));
    });
    try {
      if (db.objectStoreNames.contains('looks')) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('looks', 'readwrite');
          tx.objectStore('looks').clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('Failed to clear looks'));
        });
      }
    } finally {
      db.close();
    }
  }, ownerId);
}

async function countSavedLooksForOwner(page: Page, ownerId: string): Promise<number> {
  return page.evaluate(async (uid) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('ainventory_look_album_v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open look album DB'));
    });
    try {
      if (!db.objectStoreNames.contains('looks')) return 0;
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction('looks', 'readonly');
        const req = tx.objectStore('looks').getAll();
        req.onsuccess = () => {
          const rows = (Array.isArray(req.result) ? req.result : []) as Array<{ ownerId?: string }>;
          resolve(rows.filter((r) => r && r.ownerId === uid).length);
        };
        req.onerror = () => reject(req.error || new Error('Failed to read looks'));
      });
    } finally {
      db.close();
    }
  }, ownerId);
}

test.describe('Look album ("1년 전 오늘") screens', () => {
  test('shows remembered card, album grid, and single look detail at 390x844 and 320x640', async ({
    page,
  }) => {
    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const token = await loginAsLiveMember(page, { account: 'husband', lang: 'ko' });
    const meRes = await page.request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(meRes.ok()).toBeTruthy();
    const meJson = (await meRes.json()) as { user?: { id?: number | string } };
    const ownerId = String(meJson.user?.id ?? '').trim();
    expect(ownerId.length).toBeGreaterThan(0);

    await page.goto('/calendar');
    await seedTwoLookAlbumEntries(page, ownerId);

    for (const vp of VIEWPORTS) {
      const sizeTag = `${vp.width}x${vp.height}`;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/calendar');

      const rememberedCard = page.locator('[data-testid="look-remembered-card"]');
      await expect(rememberedCard).toBeVisible();
      await expect(rememberedCard).toContainText('1년 전 오늘');
      await expect(rememberedCard.locator('img')).toBeVisible();
      await assertNoHorizontalScroll(page);
      await assertNoOverlappingButtons(page.locator('section.hig-screen-container'));
      await page.screenshot({
        path: path.join(RESULTS_DIR, `look-album-calendar-${sizeTag}.png`),
        fullPage: false,
      });

      // Tap the remembered card (away from the rewear button) to open the album at that look.
      await rememberedCard.locator('.look-memory-card-open-hit').click({ position: { x: 24, y: 24 } });

      const album = page.locator('[data-testid="look-album"]');
      await expect(album).toBeVisible();

      const viewerSheet = album.locator('.look-album-viewer-sheet');
      await expect(viewerSheet).toBeVisible();
      const viewerNotice = viewerSheet.locator('[data-ai-picture-notice="true"]');
      await expect(viewerNotice).toBeVisible();
      await expect(viewerNotice).toHaveText(NOTICE_KO);

      const viewerLayout = await viewerSheet.evaluate((sheet) => {
        const photo = sheet.querySelector('.look-album-viewer-photo')?.getBoundingClientRect();
        const notice = sheet.querySelector('[data-ai-picture-notice="true"]')?.getBoundingClientRect();
        return {
          photoBottom: photo?.bottom ?? 0,
          noticeTop: notice?.top ?? 0,
        };
      });
      expect(viewerLayout.noticeTop).toBeGreaterThanOrEqual(viewerLayout.photoBottom - 1);
      await assertNoHorizontalScroll(page, '.look-album-viewer-sheet');
      await assertNoOverlappingButtons(viewerSheet);
      await page.screenshot({
        path: path.join(RESULTS_DIR, `look-album-detail-${sizeTag}.png`),
        fullPage: false,
      });

      // Close detail viewer to inspect the album grid screen.
      await viewerSheet.locator('.look-album-viewer-head button').click();
      await expect(viewerSheet).toBeHidden();
      await expect(album.locator('.look-album-tile')).toHaveCount(2);
      const gridNotice = album.locator('.look-album-grid-notice[data-ai-picture-notice="true"]');
      await expect(gridNotice).toBeVisible();
      await expect(gridNotice).toHaveText(NOTICE_KO);
      await assertNoHorizontalScroll(page, '.look-album-scroll');
      await assertNoOverlappingButtons(album);
      await page.screenshot({
        path: path.join(RESULTS_DIR, `look-album-grid-${sizeTag}.png`),
        fullPage: false,
      });

      // Open one look from the grid and close it again.
      await album.locator('.look-album-tile').first().click();
      await expect(viewerSheet).toBeVisible();
      await viewerSheet.locator('.look-album-viewer-head button').click();
      await expect(viewerSheet).toBeHidden();
    }

    expect(pageErrors).toEqual([]);
  });

  test('renders keep offer card below the stage without blocking tap or swipe, and saves on Keep', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const token = await loginAsLiveMember(page, { account: 'husband', lang: 'ko' });
    const meRes = await page.request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(meRes.ok()).toBeTruthy();
    const meJson = (await meRes.json()) as { user?: { id?: number | string } };
    const ownerId = String(meJson.user?.id ?? '').trim();
    expect(ownerId.length).toBeGreaterThan(0);

    await page.goto('/calendar');
    await prepareLookAlbumAskState(page, ownerId);

    await page.route('**/api/vton/synthesize', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          cached: false,
          mode: '2d-vton',
          provider: 'gemini-vton',
          model: 'gemini-3.1-flash-image',
          layout: 'turnaround_2x2',
          styleMode: 'stylized_isometric',
          geminiUsed: true,
          compositeImageUrl: buildMockTurnaround2x2PngDataUrl(11),
        }),
      });
    });

    await page.goto('/outfits');

    const studioCanvas = page.locator('#studio-25d-canvas');
    const aiImg = studioCanvas.locator('[data-ai-vton-img="true"]');
    await expect(aiImg).toBeVisible({ timeout: 20000 });

    const firstGuideBar = page.locator('[data-testid="first-guide-bar"]');
    const offerSlot = page.locator('[data-look-album-offer-slot="true"]');
    await expect(offerSlot).toHaveAttribute('aria-live', 'polite');
    const keepCard = offerSlot.locator('[data-look-album-keep-card="true"]');

    await expect(keepCard.or(firstGuideBar)).toBeVisible({ timeout: 20000 });
    if (await firstGuideBar.isVisible()) {
      await expect(keepCard).toHaveCount(0);
      await firstGuideBar.locator('[data-testid="first-guide-skip-btn"]').click();
      await expect(firstGuideBar).toBeHidden();
    }

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await keepCard.scrollIntoViewIfNeeded();
      await expect(keepCard).toBeVisible();
      await expect(keepCard).toHaveAttribute('role', 'region');
      await expect(keepCard).toHaveAttribute(
        'aria-label',
        /완성된 피팅 사진을 이 (기기|컴퓨터)에 보관할까요\?/
      );

      const cardStyle = await keepCard.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return {
          position: cs.position,
          marginTop: cs.marginTop,
          boxShadow: cs.boxShadow,
          buttonHeights: Array.from(el.querySelectorAll('button')).map(
            (btn) => btn.getBoundingClientRect().height
          ),
        };
      });
      expect(cardStyle.position).toBe('static');
      expect(cardStyle.marginTop).toBe('10px');
      expect(cardStyle.boxShadow).toBe('none');
      expect(cardStyle.buttonHeights).toHaveLength(3);
      for (const h of cardStyle.buttonHeights) {
        expect(h).toBeGreaterThanOrEqual(44);
      }

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const [cardBox, stageBox, tabBarBox] = await Promise.all([
        keepCard.boundingBox(),
        studioCanvas.boundingBox(),
        page.locator('#floating-glass-tabbar').boundingBox(),
      ]);
      expect(cardBox).not.toBeNull();
      expect(stageBox).not.toBeNull();
      expect(tabBarBox).not.toBeNull();
      expect(cardBox!.y).toBeGreaterThanOrEqual(stageBox!.y + stageBox!.height - 1);
      expect(Math.abs(cardBox!.width - stageBox!.width)).toBeLessThanOrEqual(2);
      expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(tabBarBox!.y + 1);

      await assertNoHorizontalScroll(page);
      await assertNoOverlappingButtons(keepCard);
    }

    await aiImg.scrollIntoViewIfNeeded();
    await aiImg.click();
    await expect(studioCanvas).toHaveAttribute('data-lookbook-overlay', 'true');
    await studioCanvas.locator('[data-flatlay-close-btn="true"]').click();
    await expect(studioCanvas).not.toHaveAttribute('data-lookbook-overlay', 'true');
    await expect(aiImg).toBeVisible();

    await keepCard.scrollIntoViewIfNeeded();
    await expect(keepCard).toBeVisible();
    await keepCard.locator('[data-look-album-keep-btn="keep"]').click();
    await expect(keepCard).toBeHidden();

    const storedKeep = await page.evaluate((uid) => {
      const raw = window.localStorage.getItem(`ainventory_look_album_settings_v1:${uid}`);
      if (!raw) return null;
      return (JSON.parse(raw) as { keep?: string }).keep ?? null;
    }, ownerId);
    expect(storedKeep).toBe('on');
    await expect.poll(() => countSavedLooksForOwner(page, ownerId)).toBe(1);

    expect(pageErrors).toEqual([]);
  });
});
