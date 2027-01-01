import { expect, type Page } from '@playwright/test';
import { installWeatherMocks } from './helpers/firstScreenChecks.ts';
import { test } from './helpers/sceneClock.ts';

/** Says in the log how busy the page is: a box is only read between two frames. */
async function logStagePace(page: Page, name: string): Promise<void> {
  const frames = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = 0;
        const end = performance.now() + 1000;
        const tick = () => {
          count += 1;
          if (performance.now() < end) requestAnimationFrame(tick);
          else resolve(count);
        };
        requestAnimationFrame(tick);
      })
  );
  console.log(`[stage pace] ${name}: ${frames} frames in one second`);
}

test.describe('First guide bar', () => {
  // The real forecast of the moment (rain, snow) would change how much the stage has to draw.
  test.beforeEach(async ({ page }) => {
    await installWeatherMocks(page, 'first-run', 'cold');
  });

  test('[UPM-STUDIO-01] on a PC window the guide bar covers neither the 360 slider nor the tab bar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 813 });
    await page.goto('/outfits?try=sample');

    const bar = page.locator('.fg-bar');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    const slider = page.getByRole('slider').first();
    await expect(slider).toBeVisible();

    const barBox = (await bar.boundingBox())!;
    const sliderBox = (await slider.boundingBox())!;
    const navBox = (await page.locator('.hig-bottom-tab-bar, nav').last().boundingBox())!;
    expect(sliderBox.y + sliderBox.height).toBeLessThanOrEqual(barBox.y);
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(navBox.y);

    // A tall window: the stage and the wardrobe panel end just above the guide bar, not half way down.
    await page.setViewportSize({ width: 1366, height: 1392 });
    const expectStageEndsAboveGuide = async () => {
      await expect(async () => {
        const [stage, panel, guide] = await Promise.all([
          page.locator('#studio-25d-canvas').boundingBox(),
          page.locator('#studio-slot-picker').boundingBox(),
          bar.boundingBox(),
        ]);
        for (const box of [stage!, panel!]) {
          const gap = guide!.y - (box.y + box.height);
          expect(gap).toBeGreaterThanOrEqual(0);
          expect(gap).toBeLessThanOrEqual(40);
        }
        expect(stage!.width / stage!.height).toBeGreaterThan(0.55);
      }).toPass({ timeout: 20_000 });
    };
    await expectStageEndsAboveGuide();

    // A notice above the stage (setup not finished, photo missing) pushes it down by its own height.
    await page.evaluate(() => {
      const notice = document.createElement('div');
      notice.style.height = '54px';
      document.querySelector('.hig-native-viewport')!.prepend(notice);
    });
    await expectStageEndsAboveGuide();
  });

  test('on a phone the feedback button leaves the guide card free and the top buttons stay on screen', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'phone widths need one project');
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto('/outfits?try=sample');
    const card = page.locator('[data-testid="first-guide-bar"]');
    const feedback = page.locator('[data-testid="cbt-cloud-fab"]');
    const account = page.getByRole('button', { name: '계정 설정' });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await logStagePace(page, 'guide card');

    for (const [width, height] of [
      [390, 844],
      [430, 932],
      [360, 740],
      [320, 640],
      [390, 560],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(async () => {
        // The runner draws about one frame a second here, and each read waits for one: read all at once.
        const [cBox, fBox, aBox] = await Promise.all([
          card.boundingBox(),
          feedback.boundingBox(),
          account.boundingBox(),
        ]);
        const c = cBox!;
        const f = fBox!;
        const a = aBox!;
        const overlapW = Math.min(c.x + c.width, f.x + f.width) - Math.max(c.x, f.x);
        const overlapH = Math.min(c.y + c.height, f.y + f.height) - Math.max(c.y, f.y);
        const place = await page.evaluate(() => {
          const stage = document.getElementById('studio-25d-canvas')?.getBoundingClientRect();
          const flow = document.querySelector('.hig-native-shell')?.getAttribute('data-first-guide-flow');
          return `guide ${flow || 'fixed'}, stage ${Math.round(stage?.top ?? -1)}-${Math.round(stage?.bottom ?? -1)}, scrolled ${Math.round(window.scrollY)}, window ${window.innerWidth}x${window.innerHeight}`;
        });
        expect(
          Math.min(overlapW, overlapH),
          `button ${Math.round(f.x)},${Math.round(f.y)} over the guide card ${Math.round(c.y)}-${Math.round(c.y + c.height)} at ${width}x${height} (${place})`
        ).toBeLessThanOrEqual(0);
        expect(a.x + a.width, `account button cut at ${width}`).toBeLessThanOrEqual(width);
      }).toPass({ timeout: 20_000 });
    }
  });

  test('on a short phone stage the left tool buttons do not overlap and the sample note sits below the middle', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'phone widths need one project');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/outfits?try=sample');

    const stage = page.locator('#studio-25d-canvas');
    const sliderDock = page.locator('[data-angle-scroll-dock="true"]');
    const sampleBanner = page.locator('[data-vton-sample-banner="true"]');
    const addBtn = page.getByRole('button', { name: '새 옷 추가' });
    const leftButtons = [
      { label: '배경 선택', locator: page.getByRole('button', { name: /^배경 선택/ }) },
      { label: '원본 이미지 보기', locator: page.getByRole('button', { name: '원본 이미지 보기' }) },
      { label: '생성 이미지 교정', locator: page.getByRole('button', { name: '생성 이미지 교정' }) },
      { label: '상의 연출 설정', locator: page.getByRole('button', { name: /상의 연출 설정/ }) },
      { label: '착장 밀도', locator: page.getByRole('button', { name: /^착장 밀도/ }) },
      { label: '스타일 노트', locator: page.getByRole('button', { name: '스타일 노트' }) },
      {
        label: '오늘 생성한 AI 피팅 불러오기',
        locator: page.getByRole('button', { name: /^오늘 생성한 AI 피팅 불러오기/ }),
      },
    ];

    await expect(stage).toBeVisible({ timeout: 20_000 });
    await expect(sliderDock).toBeVisible({ timeout: 20_000 });
    await expect(sampleBanner).toBeVisible({ timeout: 20_000 });
    await expect(addBtn).toBeVisible({ timeout: 20_000 });
    for (const btn of leftButtons) {
      await expect(btn.locator, `${btn.label} visible`).toBeVisible({ timeout: 20_000 });
    }

    await logStagePace(page, 'short stage');

    type Box = { x: number; y: number; width: number; height: number };
    const fmt = (b: Box) =>
      `${Math.round(b.x)},${Math.round(b.y)}-${Math.round(b.x + b.width)},${Math.round(b.y + b.height)}`;
    const overlap = (a: Box, b: Box) =>
      Math.min(
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      );

    for (const [width, height, isShort] of [
      [320, 640, true],
      [360, 640, true],
      [390, 560, true],
      [500, 600, true],
      [390, 844, false],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(async () => {
        const [stageBox, dockBox, bannerBox, addBox, ...toolBoxes] = await Promise.all([
          stage.boundingBox(),
          sliderDock.boundingBox(),
          sampleBanner.boundingBox(),
          addBtn.boundingBox(),
          ...leftButtons.map((btn) => btn.locator.boundingBox()),
        ]);
        expect(stageBox, `stage missing at ${width}x${height}`).not.toBeNull();
        expect(dockBox, `slider dock missing at ${width}x${height}`).not.toBeNull();
        const sBox = stageBox!;
        const dBox = dockBox!;

        const measured = leftButtons.map((btn, index) => {
          const box = toolBoxes[index];
          expect(box, `${btn.label} missing at ${width}x${height}`).not.toBeNull();
          return { label: btn.label, box: box! };
        });

        for (let i = 0; i < measured.length; i += 1) {
          const a = measured[i];
          expect(
            a.box.y + a.box.height,
            `${a.label} (${fmt(a.box)}) extends past slider dock top ${Math.round(dBox.y)} (${fmt(dBox)}) at ${width}x${height}`
          ).toBeLessThanOrEqual(dBox.y);
          for (let j = i + 1; j < measured.length; j += 1) {
            const b = measured[j];
            expect(
              overlap(a.box, b.box),
              `${a.label} (${fmt(a.box)}) overlaps ${b.label} (${fmt(b.box)}) at ${width}x${height}`
            ).toBeLessThanOrEqual(0);
          }
        }

        if (isShort) {
          expect(bannerBox, `sample note missing at ${width}x${height}`).not.toBeNull();
          expect(addBox, `add button missing at ${width}x${height}`).not.toBeNull();
          const bBox = bannerBox!;
          const aBox = addBox!;
          const stageMidY = sBox.y + sBox.height / 2;
          expect(
            bBox.y,
            `sample note (${fmt(bBox)}) starts above stage middle ${Math.round(stageMidY)} (stage ${fmt(sBox)}) at ${width}x${height}`
          ).toBeGreaterThan(stageMidY);

          const obstacles = [
            ...measured,
            { label: '새 옷 추가', box: aBox },
            { label: 'slider dock', box: dBox },
          ];
          for (const item of obstacles) {
            expect(
              overlap(bBox, item.box),
              `sample note (${fmt(bBox)}) overlaps ${item.label} (${fmt(item.box)}) at ${width}x${height}`
            ).toBeLessThanOrEqual(0);
          }

          const styleNote = measured.find((item) => item.label === '스타일 노트')!;
          const stageMidX = sBox.x + sBox.width / 2;
          expect(
            styleNote.box.x + styleNote.box.width,
            `스타일 노트 (${fmt(styleNote.box)}) reaches stage middle ${Math.round(stageMidX)} (stage ${fmt(sBox)}) at ${width}x${height}`
          ).toBeLessThan(stageMidX);
        }
      }).toPass({ timeout: 20_000 });
    }
  });
});
