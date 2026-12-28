import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
export const OFFICIAL_TOKEN_TTL_MS = 30 * 60 * 1000;

export const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const MAGIC_BYTES = {
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  webp: Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
} as const;

const MIME_BY_FORMAT = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
} as const;

export type ImageFormat = keyof typeof MAGIC_BYTES;

export function makeImageDataUrl(
  format: ImageFormat,
  byteLength: number,
  fillByte = 0x41,
  mimeOverride?: string
): string {
  const buf = Buffer.alloc(byteLength, fillByte);
  const png = Buffer.from(TINY_PNG_DATA_URL.split(',')[1], 'base64');
  const payload = format === 'png' && byteLength >= png.length ? png : MAGIC_BYTES[format];
  payload.copy(buf, 0);
  const mime = mimeOverride ?? MIME_BY_FORMAT[format];
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export const LIVE_FRAME_A = makeImageDataUrl('png', 256, 0x41);
export const LIVE_FRAME_B = makeImageDataUrl('png', 256, 0x62);

export function baseGarment(
  closetOwner: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    closet_owner: closetOwner,
    name: '기본 코튼 셔츠',
    category: 'top',
    subcategory: 'shirt',
    color_name: '화이트',
    color_hex: '#F5F5F5',
    ...overrides,
  };
}

export function makeOfficialSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    acquisition_type: 'new_online_url',
    brand: 'COS',
    official_name: '메리노 울 니트',
    category: 'top',
    subcategory: 'knit',
    color_name: '차콜',
    color_hex: '#36383B',
    fabric: 'Wool',
    available_sizes: ['S', 'M', 'L'],
    size_chart: { M: { total_length: 67, chest: 55 } },
    retail_price_krw: 135000,
    front_image_data: null,
    back_image_data: null,
    ...overrides,
  };
}

export interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

export interface ApiResponse<T = Record<string, any>> {
  status: number;
  body: T;
}

export interface ApiFullResponse<T = Record<string, any>> extends ApiResponse<T> {
  headers: Headers;
}

export function extractCookiePair(headers: Headers, name: string): string {
  const cookies =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : headers.get('set-cookie')
        ? [String(headers.get('set-cookie'))]
        : [];
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  return found ? found.split(';')[0] : '';
}

export interface MediaResult {
  ok: boolean;
  status?: number;
  error?: string;
  url?: string;
  buffer?: Buffer;
  ext?: string;
}

interface DbLike {
  prepare(sql: string): {
    get(...args: unknown[]): Promise<Record<string, unknown> | undefined>;
    all(...args: unknown[]): Promise<Record<string, unknown>[]>;
    run(...args: unknown[]): Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

export async function withFixedNow<T>(timestampMs: number, fn: () => Promise<T>): Promise<T> {
  const realNow = Date.now;
  Date.now = () => timestampMs;
  try {
    return await fn();
  } finally {
    Date.now = realNow;
  }
}

export interface CoreApiContext {
  baseUrl: string;
  db: DbLike;
  storage: {
    putUpload(filename: string, buffer: Buffer, contentType?: string): Promise<{ url: string }>;
    deleteUpload(filename: string): Promise<boolean>;
  };
  media: {
    validateAndDecodeDataUrl(dataUrl: unknown): MediaResult;
    saveDataUrlImage(
      dataUrl: unknown,
      ownerPrefix: string,
      fallbackUrl?: string,
      options?: Record<string, unknown>
    ): Promise<MediaResult>;
  };
  vision: {
    analyzeGarmentPhotos(input: Record<string, unknown>): Promise<Record<string, any>>;
  };
  official: {
    issueOfficialSnapshotToken(userId: number, snapshot: Record<string, unknown>): string;
    clearOfficialSnapshotStoreForTests(): void;
  };
  request<T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts?: { token?: string; body?: unknown; headers?: Record<string, string> }
  ): Promise<ApiResponse<T>>;
  requestFull<T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts?: {
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
      redirect?: RequestRedirect;
    }
  ): Promise<ApiFullResponse<T>>;
  rawRequest<T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts?: { token?: string; rawBody?: string; headers?: Record<string, string> }
  ): Promise<ApiResponse<T>>;
  registerUser(email: string, displayName: string, password?: string): Promise<TestUser>;
  grantAiConsent(token: string): Promise<void>;
  loginSiteDemo(): Promise<string>;
  mintCaptureProof(
    token: string,
    purpose?: string
  ): Promise<{ challengeId: string; token: string; frameA: string }>;
  withGeminiMock<T>(
    apiKey: string | null,
    generateContent: ((req: Record<string, any>) => Promise<Record<string, any>>) | null,
    fn: () => Promise<T>
  ): Promise<T>;
  withFixedNow<T>(timestampMs: number, fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface StartCoreApiOptions {
  vtonRouterOptions?: Record<string, unknown>;
  apiRouterOptions?: Record<string, unknown>;
  trustProxy?: boolean | number | string;
}

export async function startCoreApiServer(
  options: StartCoreApiOptions = {}
): Promise<CoreApiContext> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-core-api-'));
  process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'core.db');
  process.env.FORCE_SQLJS = '1';
  process.env.NODE_ENV = 'test';
  process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
  process.env.POSSESSION_PROOF_SECRET = crypto.randomBytes(24).toString('hex');
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.GOOGLE_GENAI_API_KEY;

  const [expressMod, apiMod, dbMod, mediaMod, visionMod, geminiMod, officialMod] =
    await Promise.all([
      import('express'),
      import('../../server/api.js'),
      import('../../server/db.js'),
      import('../../server/garmentMediaHelpers.js'),
      import('../../server/garmentVisionService.js'),
      import('../../server/geminiClient.js'),
      import('../../server/officialAcquisitionService.js'),
    ]);

  const createdUploads = new Set<string>();
  const storageObj = dbMod.storage as unknown as CoreApiContext['storage'];
  const originalPutUpload = storageObj.putUpload.bind(storageObj);
  storageObj.putUpload = async (filename: string, buffer: Buffer, contentType?: string) => {
    const stored = await originalPutUpload(filename, buffer, contentType);
    createdUploads.add(filename);
    return stored;
  };

  const app = expressMod.default();
  app.disable('x-powered-by');
  if (options.trustProxy !== undefined) {
    app.set('trust proxy', options.trustProxy);
  }
  if (options.vtonRouterOptions) {
    const vtonRouterMod = await import('../../server/vtonRouter.js');
    app.use(
      '/api/vton',
      vtonRouterMod.createVtonRouter({
        db: dbMod.default,
        ...options.vtonRouterOptions,
      })
    );
  }
  app.use(
    '/api',
    apiMod.createApiRouter({
      outboxDir: path.join(tmpDir, 'outbox'),
      // No model runs here: the screen-replay check answers, so proofs can be minted.
      antiSpoofChecker: async () => ({ isSpoof: false, reason: null, signals: [] }),
      ...(options.apiRouterOptions ?? {}),
    })
  );

  let server: Server | null = null;
  let baseUrl = '';
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server?.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const sendRaw = async <T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts: {
      token?: string;
      rawBody?: string;
      headers?: Record<string, string>;
      redirect?: RequestRedirect;
    } = {}
  ): Promise<ApiFullResponse<T>> => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers ?? {}),
      },
      ...(opts.redirect ? { redirect: opts.redirect } : {}),
      ...(opts.rawBody !== undefined ? { body: opts.rawBody } : {}),
    });
    const text = await res.text();
    let body = {} as T;
    if (text) {
      try {
        body = JSON.parse(text) as T;
      } catch {
        body = {} as T;
      }
    }
    return { status: res.status, body, headers: res.headers };
  };

  const rawRequest: CoreApiContext['rawRequest'] = async <T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts: { token?: string; rawBody?: string; headers?: Record<string, string> } = {}
  ) => {
    const { status, body } = await sendRaw<T>(method, urlPath, opts);
    return { status, body };
  };

  const requestFull: CoreApiContext['requestFull'] = async <T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts: {
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
      redirect?: RequestRedirect;
    } = {}
  ) =>
    sendRaw<T>(method, urlPath, {
      token: opts.token,
      headers: opts.headers,
      redirect: opts.redirect,
      ...(opts.body !== undefined ? { rawBody: JSON.stringify(opts.body) } : {}),
    });

  const request: CoreApiContext['request'] = async <T = Record<string, any>>(
    method: string,
    urlPath: string,
    opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
  ) =>
    rawRequest<T>(method, urlPath, {
      token: opts.token,
      headers: opts.headers,
      ...(opts.body !== undefined ? { rawBody: JSON.stringify(opts.body) } : {}),
    });

  const grantAiConsent: CoreApiContext['grantAiConsent'] = async (token) => {
    const res = await request('POST', '/api/auth/ai-consent', {
      token,
      body: { granted: true },
    });
    assert.equal(res.status, 200);
  };

  const registerUser: CoreApiContext['registerUser'] = async (
    email,
    displayName,
    password = 'Password123!'
  ) => {
    const otp = await request<{ devPreviewCode?: string; devOtpCode?: string; code?: string }>(
      'POST',
      '/api/auth/send-verification',
      { body: { email } }
    );
    assert.equal(otp.status, 200);
    const code = String(otp.body.devPreviewCode || otp.body.devOtpCode || otp.body.code || '');
    assert.ok(code.length >= 4);

    const reg = await request<{ token: string; user: Omit<TestUser, 'token'> }>(
      'POST',
      '/api/auth/register-email',
      { body: { email, code, password, displayName, gender: 'male' } }
    );
    assert.equal(reg.status, 201);
    return { token: reg.body.token, ...reg.body.user };
  };

  const loginSiteDemo: CoreApiContext['loginSiteDemo'] = async () => {
    const res = await request<{ token?: string }>('POST', '/api/auth/site-demo', {
      body: { embed: true },
    });
    assert.equal(res.status, 200);
    return String(res.body.token || '');
  };

  const mintCaptureProof: CoreApiContext['mintCaptureProof'] = async (
    token,
    purpose = 'closet_register'
  ) => {
    const session = await request<{ challengeId: string }>('POST', '/api/capture-proof/sessions', {
      token,
      body: { purpose },
    });
    assert.equal(session.status, 201);
    const verify = await request<{ captureProofToken: string }>(
      'POST',
      '/api/capture-proof/verify',
      {
        token,
        body: {
          challengeId: session.body.challengeId,
          frameADataUrl: LIVE_FRAME_A,
          frameBDataUrl: LIVE_FRAME_B,
          cameraMeta: { deviceLabel: 'Back Camera', liveStream: true },
          motionDelta: 0.4,
        },
      }
    );
    assert.equal(verify.status, 200);
    return {
      challengeId: session.body.challengeId,
      token: verify.body.captureProofToken,
      frameA: LIVE_FRAME_A,
    };
  };

  const withGeminiMock: CoreApiContext['withGeminiMock'] = async (apiKey, generateContent, fn) => {
    const prev = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
      GOOGLE_GENAI_API_KEY: process.env.GOOGLE_GENAI_API_KEY,
    };
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_GENAI_API_KEY;

    let client: { models: { generateContent: unknown } } | null = null;
    let originalGenerate: unknown = null;
    if (apiKey) {
      process.env.GEMINI_API_KEY = apiKey;
      client = geminiMod.getServerGeminiClient() as unknown as {
        models: { generateContent: unknown };
      } | null;
      if (client && generateContent) {
        originalGenerate = client.models.generateContent;
        client.models.generateContent = generateContent;
      }
    }
    try {
      return await fn();
    } finally {
      if (client && originalGenerate !== null) {
        client.models.generateContent = originalGenerate;
      }
      for (const [key, value] of Object.entries(prev)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  const close: CoreApiContext['close'] = async () => {
    officialMod.clearOfficialSnapshotStoreForTests();
    storageObj.putUpload = originalPutUpload;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    for (const filename of createdUploads) {
      await storageObj.deleteUpload(filename).catch(() => {});
    }
    dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  return {
    baseUrl,
    db: dbMod.default as unknown as DbLike,
    storage: storageObj,
    media: mediaMod as unknown as CoreApiContext['media'],
    vision: visionMod as unknown as CoreApiContext['vision'],
    official: officialMod as unknown as CoreApiContext['official'],
    request,
    requestFull,
    rawRequest,
    registerUser,
    grantAiConsent,
    loginSiteDemo,
    mintCaptureProof,
    withGeminiMock,
    withFixedNow,
    close,
  };
}
