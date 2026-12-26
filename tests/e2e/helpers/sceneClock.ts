import { test as base, type Page } from '@playwright/test';

/**
 * The stage draws day, sunset or night from the page's clock and the forecast's sunset. With the
 * runner's own clock the same test showed a different (and at sunset a slower) scene depending on
 * when it ran. Specs that open the stage import this `test`: it moves the page's clock to one hour
 * of today in the place's time zone. The clock keeps running, so animations and waits behave as usual.
 *
 * Another hour: `test.use({ scene: 'night' })`. The server, workers and `request` calls keep the real time.
 */
const SCENE_TIME_ZONE = 'Asia/Seoul';

/** Written as the forecast sends them: local time of the place, without an offset. */
export const SCENE_SUNRISE = '07:30';
export const SCENE_SUNSET = '17:15';

const SCENE_START = {
  day: '12:00',
  sunset: '17:00',
  night: '21:00',
} as const;

export type SceneTime = keyof typeof SCENE_START;

/** One worker runs one test at a time, so one current scene is enough. */
let current: { readonly time: SceneTime; readonly noonMs: number; readonly shiftMs: number } | null = null;

function seoulDay(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SCENE_TIME_ZONE }).format(new Date(ms));
}

/** Today and the two days after it, in the scene's place. Stays on the scene's day if a test runs past midnight. */
export function sceneDays(): string[] {
  const base = current?.noonMs ?? Date.now();
  return [0, 1, 2].map((offset) => seoulDay(base + offset * 86_400_000));
}

/** What `Date.now()` says inside the page. */
export function sceneNowMs(): number {
  return Date.now() + (current?.shiftMs ?? 0);
}

/** The forecast's own day flag, so it never contradicts the scene's clock. */
export function sceneHasDaylight(): boolean {
  return current?.time !== 'night';
}

/** Runs once per page: Playwright does not promise the order of two init scripts. */
async function shiftPageClock(page: Page, shiftMs: number): Promise<void> {
  await page.addInitScript((shift) => {
    const RealDate = Date;
    const shiftedNow = () => RealDate.now() + shift;
    window.Date = new Proxy(RealDate, {
      construct: (target, args, newTarget) =>
        Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget),
      apply: () => new RealDate(shiftedNow()).toString(),
      get: (target, key, receiver) => (key === 'now' ? shiftedNow : Reflect.get(target, key, receiver)),
    });
  }, shiftMs);
}

export const test = base.extend<{ scene: SceneTime; sceneClock: void }>({
  timezoneId: SCENE_TIME_ZONE,
  scene: ['day', { option: true }],
  sceneClock: [
    async ({ page, scene }, use) => {
      const nowMs = Date.now();
      const day = seoulDay(nowMs);
      const mine = {
        time: scene,
        noonMs: Date.parse(`${day}T12:00:00+09:00`),
        shiftMs: Date.parse(`${day}T${SCENE_START[scene]}:00+09:00`) - nowMs,
      };
      current = mine;
      await shiftPageClock(page, mine.shiftMs);
      await use();
      if (current === mine) current = null;
    },
    { auto: true },
  ],
});
