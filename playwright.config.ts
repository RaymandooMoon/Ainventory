import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const CHROMIUM_CANDIDATES: string[] = [
  process.env.PLAYWRIGHT_CHROMIUM_PATH || '',
  '/usr/bin/chromium',
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
].filter(Boolean);
const systemChromium: string = CHROMIUM_CANDIDATES.find((p) => fs.existsSync(p)) || '';
const hasSystemChromium: boolean = Boolean(systemChromium);
const useHeadlessSwiftShader: boolean =
  hasSystemChromium || Boolean(process.env.CI) || process.platform === 'linux';

const PORT: number = Number(process.env.PLAYWRIGHT_PORT || process.env.PORT || 4173);
const BASE_URL: string = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${PORT}`;

const SWIFTSHADER_WEBGL_ARGS: string[] = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--ignore-certificate-errors',
  '--enable-webgl',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 75000,
  expect: {
    timeout: 15000,
  },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  webServer: {
    command:
      process.env.PLAYWRIGHT_WEB_COMMAND ||
      `node -e "const fs=require('node:fs'),cp=require('node:child_process');if(!fs.existsSync('dist/index.html'))cp.execSync('npm run build',{stdio:'inherit'});" && node --import ./tests/e2e/helpers/captureCheckHook.mjs server/start.js`,
    env: {
      ...process.env,
      PORT: String(PORT),
      CBT_API_BASE_URL: BASE_URL,
      OPS_CRON_TOKEN: ['e2e', 'ops', 'cron', 'token', 'local'].join('-'),
      ALLOW_MOCK_APPLE_AUTH: 'true',
      ALLOW_DEV_OTP_PREVIEW: 'true',
      ALLOW_SANDBOX_AUTH_SIMULATION: 'true',
      AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH || '/tmp/ainventory-e2e.sqlite',
    },
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: Boolean(process.env.PLAYWRIGHT_REUSE_SERVER),
    timeout: 60000,
  },
  use: {
    baseURL: BASE_URL,
    // The app counts days in Korea. A machine on UTC is a day behind from 00:00 to 09:00 KST, so the browser runs on Korean time.
    timezoneId: 'Asia/Seoul',
    // 회원의 아침 화면은 오전 5시부터 11시 전에 저절로 뜹니다. 시험이 도는 시각에 따라 결과가 달라지지 않게 꺼 둡니다.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(BASE_URL).origin,
          localStorage: [{ name: 'ainventory_morning_auto_open', value: 'off' }],
        },
      ],
    },
    trace: 'on-first-retry',
    launchOptions: {
      ...(hasSystemChromium ? { executablePath: systemChromium } : {}),
      args: useHeadlessSwiftShader
        ? SWIFTSHADER_WEBGL_ARGS
        : ['--enable-webgl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  projects: [
    {
      name: 'ios-notch',
      use: {
        viewport: { width: 393, height: 852 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      },
    },
    {
      name: 'android-foldable',
      use: {
        viewport: { width: 717, height: 841 },
        deviceScaleFactor: 2.6,
        isMobile: true,
        hasTouch: true,
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; SM-F946B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
      },
    },
  ],
});
