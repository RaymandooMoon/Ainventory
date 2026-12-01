import fs from 'node:fs';
import { expect, type LaunchOptions, type Page } from '@playwright/test';
import {
  getJourneyById,
  type UserProcessJourney,
} from '../../../src/contracts/userProcessMap.ts';

/**
 * Pure-DOM E2E launch options that preserve system Chromium discovery (matching
 * `playwright.config.ts`) while disabling unnecessary SwiftShader GPU compositing
 * so non-WebGL journeys run fast with zero Linux headless renderer crashes.
 */
export function pureDomLaunchOptions(): LaunchOptions {
  const discoveredPlaywrightShells: string[] = [];
  try {
    if (fs.existsSync('/opt/ms-playwright')) {
      for (const ent of fs.readdirSync('/opt/ms-playwright')) {
        if (ent.startsWith('chromium_headless_shell-')) {
          discoveredPlaywrightShells.push(
            `/opt/ms-playwright/${ent}/chrome-headless-shell-linux64/chrome-headless-shell`
          );
        }
      }
    }
  } catch {
    // Ignore permission errors and fall back to standard candidates
  }
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_PATH || '',
    ...discoveredPlaywrightShells,
    '/usr/bin/chromium',
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  const executablePath = candidates.find((p) => fs.existsSync(p));
  return {
    ...(executablePath ? { executablePath } : {}),
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--ignore-certificate-errors',
    ],
  };
}

/**
 * Look up a registered journey in the Single Source of Truth (`userProcessMap.ts`).
 * Fails fast if a test references an unknown or retired UPM-ID.
 */
export function requireJourney(id: string): UserProcessJourney {
  const journey = getJourneyById(id);
  if (!journey) {
    throw new Error(
      `[UPM] Unknown journey ID "${id}". Register it in src/contracts/userProcessMap.ts first.`
    );
  }
  return journey;
}

/**
 * Format a Playwright test title carrying one or more verified UPM-IDs so
 * `npx playwright test --grep "UPM-..."` and `npm run upm:affected` can target it directly.
 */
export function journeyTitle(
  idOrIds: string | readonly string[],
  detail?: string
): string {
  const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
  if (ids.length === 0) {
    throw new Error('[UPM] journeyTitle requires at least one UPM-ID.');
  }
  const journeys = ids.map((id) => requireJourney(id));
  const tag = ids.map((id) => `[${id}]`).join(' ');
  const label = detail?.trim() || journeys[0].titleKo;
  return `${tag} ${label}`;
}

/**
 * Assert the canonical START anchor (`entry.selector`) defined in `userProcessMap.ts`.
 */
export async function assertJourneyEntry(
  page: Page,
  id: string,
  options: { timeout?: number } = {}
): Promise<UserProcessJourney> {
  const journey = requireJourney(id);
  const timeout = options.timeout ?? 15000;
  if (journey.entry.selector) {
    await expect(page.locator(journey.entry.selector).first()).toBeVisible({ timeout });
  }
  return journey;
}

/**
 * Assert the canonical END anchor (`exit.selector`) defined in `userProcessMap.ts`.
 */
export async function assertJourneyExit(
  page: Page,
  id: string,
  options: { timeout?: number } = {}
): Promise<UserProcessJourney> {
  const journey = requireJourney(id);
  const timeout = options.timeout ?? 15000;
  if (journey.exit.selector) {
    await expect(page.locator(journey.exit.selector).first()).toBeVisible({ timeout });
  }
  return journey;
}
