import zlib from 'node:zlib';
import { expect } from '@playwright/test';
import { CARBON_DOM_CONTRACT } from '../../src/contracts/carbonDesignContract.ts';
import { installWeatherMocks } from './helpers/firstScreenChecks.ts';
import { loginAsLiveMember } from './helpers/liveAuth.ts';
import { test } from './helpers/sceneClock.ts';

const EXPECTED_NOTICE = {
  ko: 'AI가 만든 그림입니다. 실제 모습과 다를 수 있습니다.',
  en: 'This picture was made by AI. The real look may differ.',
} as const;

function buildPortraitTurnaround2x2PngDataUrl(variantSeed = 0): string {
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

for (const lang of ['ko', 'en'] as const) {
  test(`shows the AI picture notice outside the finished fitting image and buttons at 320x640 (${lang})`, async ({
    page,
  }, testInfo) => {
    await loginAsLiveMember(page, { lang });
    await page.addInitScript((next) => window.localStorage.setItem('ainventory_lang', next), lang);
    await page.setViewportSize({ width: 320, height: 640 });

    await page.route('**/api/vton/synthesize', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          cached: false,
          mode: '2d-vton',
          provider: 'gemini-vton',
          layout: 'turnaround_2x2',
          styleMode: 'stylized_isometric',
          geminiUsed: true,
          compositeImageUrl: buildPortraitTurnaround2x2PngDataUrl(11),
        }),
      });
    });

    await page.goto('/outfits');

    const studioCanvas = page.locator(`#${CARBON_DOM_CONTRACT.studio25dCanvasId}`);
    const aiImg = studioCanvas.locator('[data-ai-vton-img="true"]');
    const notice = studioCanvas.locator('[data-ai-picture-notice="true"]');

    await expect(aiImg).toBeVisible({ timeout: 20000 });
    await expect(notice).toBeVisible();
    await expect(notice).toHaveText(EXPECTED_NOTICE[lang]);

    const layoutCheck = await page.evaluate(() => {
      const noticeEl = document.querySelector(
        '[data-ai-picture-notice="true"]',
      ) as HTMLElement | null;
      const imgEl = document.querySelector('[data-ai-vton-img="true"]') as HTMLElement | null;
      if (!noticeEl || !imgEl) {
        return {
          ok: false,
          reason: 'missing_element',
          overlaps: [] as string[],
          scrollWidth: 0,
          innerWidth: 0,
          position: '',
        };
      }

      const noticeStyle = window.getComputedStyle(noticeEl);
      const noticeRect = noticeEl.getBoundingClientRect();
      const imgRect = imgEl.getBoundingClientRect();
      const eps = 0.5;
      const rectsOverlap = (
        a: { left: number; right: number; top: number; bottom: number },
        b: { left: number; right: number; top: number; bottom: number },
      ) =>
        a.left < b.right - eps &&
        a.right > b.left + eps &&
        a.top < b.bottom - eps &&
        a.bottom > b.top + eps;

      const getVisibleRect = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        let left = r.left;
        let right = r.right;
        let top = r.top;
        let bottom = r.bottom;
        let cur: HTMLElement | null = el;
        while (cur) {
          const cs = window.getComputedStyle(cur);
          if (
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            Number.parseFloat(cs.opacity || '1') <= 0.02
          ) {
            return null;
          }
          if (cur !== el && /(hidden|clip|auto|scroll)/.test(`${cs.overflowX} ${cs.overflowY}`)) {
            const cr = cur.getBoundingClientRect();
            left = Math.max(left, cr.left);
            right = Math.min(right, cr.right);
            top = Math.max(top, cr.top);
            bottom = Math.min(bottom, cr.bottom);
          }
          cur = cur.parentElement;
        }
        if (right - left <= 0.5 || bottom - top <= 0.5) return null;
        return { left, right, top, bottom };
      };

      const overlaps: string[] = [];
      const visImg = getVisibleRect(imgEl);
      if (visImg && rectsOverlap(noticeRect, visImg)) {
        overlaps.push(`img:${Math.round(imgRect.bottom)}>${Math.round(noticeRect.top)}`);
      }

      const buttons = Array.from(document.querySelectorAll('button'));
      for (const btn of buttons) {
        const cs = window.getComputedStyle(btn);
        if (cs.pointerEvents === 'none') continue;
        const visBtn = getVisibleRect(btn);
        if (!visBtn) continue;
        if (rectsOverlap(noticeRect, visBtn)) {
          const label = (
            btn.getAttribute('aria-label') ||
            btn.textContent ||
            btn.className ||
            'button'
          )
            .trim()
            .slice(0, 40);
          overlaps.push(`button:${label}`);
        }
      }

      return {
        ok: true,
        reason: '',
        overlaps,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        position: noticeStyle.position,
        noticeHeight: noticeRect.height,
      };
    });

    expect(layoutCheck.ok).toBe(true);
    expect(layoutCheck.position).not.toBe('absolute');
    expect(layoutCheck.position).not.toBe('fixed');
    expect(layoutCheck.noticeHeight).toBeGreaterThan(0);
    expect(layoutCheck.scrollWidth).toBeLessThanOrEqual(layoutCheck.innerWidth);
    expect(layoutCheck.overlaps).toEqual([]);

    // The line takes height from the stage: the tool buttons must still stand apart on short phones.
    for (const [width, height] of [
      [320, 640],
      [320, 560],
      [390, 560],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(async () => {
        await expect(notice).toBeVisible();
        const boxes = await studioCanvas
          .locator(
            '.studio-top-left-vton-utility-stack button, .studio-bottom-left-hud-stack button, .studio-stage-top-hud button',
          )
          .evaluateAll((els) =>
            els
              .filter((el) => (el as HTMLElement).checkVisibility({ checkOpacity: true }))
              .map((el) => {
                const r = el.getBoundingClientRect();
                return {
                  label: (el.getAttribute('aria-label') || el.textContent || '')
                    .trim()
                    .slice(0, 40),
                  l: r.left,
                  r: r.right,
                  t: r.top,
                  b: r.bottom,
                };
              }),
          );
        expect(boxes.length, `tool buttons at ${width}x${height}`).toBeGreaterThan(3);
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i];
            const b = boxes[j];
            const overlap = Math.min(
              Math.min(a.r, b.r) - Math.max(a.l, b.l),
              Math.min(a.b, b.b) - Math.max(a.t, b.t),
            );
            expect(
              overlap,
              `${a.label} overlaps ${b.label} at ${width}x${height}`,
            ).toBeLessThanOrEqual(0.5);
          }
        }
      }).toPass({ timeout: 15_000 });
    }
    await page.setViewportSize({ width: 320, height: 640 });
    await page.screenshot({
      path: `test-results/ai-picture-notice-320x640-${lang}-${testInfo.project.name}.png`,
    });
  });
}

test('keeps the AI picture notice above the navigation bar and the English sample line uncut at 1440x813 with the guide closed', async ({
  page,
}) => {
  await installWeatherMocks(page, 'sample', 'cold');
  await page.addInitScript(() => {
    window.localStorage.setItem('ainventory_lang', 'en');
  });
  await page.setViewportSize({ width: 1440, height: 813 });
  await page.goto('/outfits?try=sample');

  const guideBar = page.getByTestId('first-guide-bar');
  await expect(guideBar).toBeVisible({ timeout: 20_000 });
  await guideBar.getByTestId('first-guide-skip-btn').click();
  await expect(guideBar).toHaveCount(0);
  await expect(page.locator('.hig-native-shell')).not.toHaveAttribute(
    'data-first-guide-visible',
    'true',
  );

  const studioCanvas = page.locator(`#${CARBON_DOM_CONTRACT.studio25dCanvasId}`);
  const noticeRow = studioCanvas.locator('.studio-ai-picture-notice-row');
  const notice = studioCanvas.locator('[data-ai-picture-notice="true"]');
  const navBar = page.locator(`#${CARBON_DOM_CONTRACT.floatingTabBarId}`);
  const sampleLabel = studioCanvas.locator(
    "[data-vton-sample-banner='true'] .studio-vton-pinned-label",
  );

  await expect(noticeRow).toBeVisible({ timeout: 20_000 });
  await expect(notice).toHaveText(EXPECTED_NOTICE.en);
  await expect(navBar).toBeVisible({ timeout: 20_000 });
  await expect(sampleLabel).toBeVisible({ timeout: 20_000 });
  await expect(sampleLabel).toHaveText('This is a sample model photo. It is not your clothes.');

  await expect(async () => {
    const [noticeRowBox, noticeBox, navBox, scrollY, sampleMetrics] = await Promise.all([
      noticeRow.boundingBox(),
      notice.boundingBox(),
      navBar.boundingBox(),
      page.evaluate(() => window.scrollY),
      sampleLabel.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      })),
    ]);

    expect(scrollY).toBe(0);
    expect(noticeRowBox).not.toBeNull();
    expect(noticeBox).not.toBeNull();
    expect(navBox).not.toBeNull();
    if (!noticeRowBox || !noticeBox || !navBox) return;

    const overlapW =
      Math.min(noticeRowBox.x + noticeRowBox.width, navBox.x + navBox.width) -
      Math.max(noticeRowBox.x, navBox.x);
    const overlapH =
      Math.min(noticeRowBox.y + noticeRowBox.height, navBox.y + navBox.height) -
      Math.max(noticeRowBox.y, navBox.y);
    expect(Math.min(overlapW, overlapH), 'notice row crosses nav bar').toBeLessThanOrEqual(0);
    expect(
      noticeRowBox.y + noticeRowBox.height,
      'notice row must end at least 8px above nav bar',
    ).toBeLessThanOrEqual(navBox.y - 8);
    expect(
      noticeBox.y + noticeBox.height,
      'notice box must end at least 8px above nav bar',
    ).toBeLessThanOrEqual(navBox.y - 8);
    expect(sampleMetrics.clientWidth).toBeGreaterThan(0);
    expect(sampleMetrics.scrollWidth, 'English sample line is cut').toBeLessThanOrEqual(
      sampleMetrics.clientWidth,
    );
  }).toPass({ timeout: 15_000 });
});
