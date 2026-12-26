import type { Page } from '@playwright/test';

/**
 * The stage draws day, sunset or night from the page's clock and the forecast's sunset. With the
 * runner's own clock the same test showed a different (and at sunset a slower) scene depending on
 * when it ran. `fixSceneClock` moves the page's clock to one hour of today, and the clock keeps
 * running, so animations and waits behave as usual.
 *
 * The app reads the forecast's `HH:MM` in the browser's time zone, so specs that call this also need
 * `test.use({ timezoneId: SCENE_TIME_ZONE })`.
 */
export const SCENE_TIME_ZONE = 'Asia/Seoul';

/** Written as the forecast sends them: local time of the place, without an offset. */
export const SCENE_SUNRISE = '07:30';
export const SCENE_SUNSET = '17:15';

const SCENE_START = {
  day: '12:00',
  sunset: '17:00',
  night: '21:00',
} as const;

export type SceneTime = keyof typeof SCENE_START;

let sceneNoonMs: number | null = null;
let sceneTime: SceneTime | null = null;

function seoulDay(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SCENE_TIME_ZONE }).format(new Date(ms));
}

/** Today and the two days after it, in the scene's place. Stays on the scene's day if a test runs past midnight. */
export function sceneDays(): string[] {
  const base = sceneNoonMs ?? Date.now();
  return [0, 1, 2].map((offset) => seoulDay(base + offset * 86_400_000));
}

/** The forecast's own day flag, so it never contradicts the scene's clock. */
export function sceneHasDaylight(): boolean {
  return sceneTime !== 'night';
}

/** Call before the first `page.goto`. A later call on the same page replaces the earlier hour. */
export async function fixSceneClock(page: Page, scene: SceneTime = 'day'): Promise<void> {
  const nowMs = Date.now();
  const day = seoulDay(nowMs);
  sceneNoonMs = Date.parse(`${day}T12:00:00+09:00`);
  sceneTime = scene;
  page.once('close', () => {
    sceneNoonMs = null;
    sceneTime = null;
  });
  const shiftMs = Date.parse(`${day}T${SCENE_START[scene]}:00+09:00`) - nowMs;
  await page.addInitScript((shift) => {
    const holder = window as unknown as { __sceneRealDate?: DateConstructor };
    const RealDate = (holder.__sceneRealDate ??= Date);
    const shiftedNow = () => RealDate.now() + shift;
    window.Date = new Proxy(RealDate, {
      construct: (target, args, newTarget) =>
        Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget),
      apply: () => new RealDate(shiftedNow()).toString(),
      get: (target, key, receiver) => (key === 'now' ? shiftedNow : Reflect.get(target, key, receiver)),
    });
  }, shiftMs);
}
