import fs from 'node:fs';
import path from 'node:path';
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
      const req = indexedDB.open('ainventory_look_album_v1', 1);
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
});
