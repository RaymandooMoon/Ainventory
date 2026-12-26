import fs from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Express } from 'express';

export const ORIGIN = 'https://ainvtry.com';
export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

export async function startExpressApp(
  app: Express
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server: http.Server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export async function startIsolatedApiServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-api-'));
  process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test.db');
  process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
  const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/db.js'),
  ]);
  const app = express();
  app.use('/api', createApiRouter());
  const srv = await startExpressApp(app);
  return {
    baseUrl: srv.baseUrl,
    db: dbMod.default,
    async close() {
      delete process.env.ALLOW_DEV_OTP_PREVIEW;
      await srv.close();
      if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
        (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

export function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function getReq(url: string, headers: Record<string, string> = {}): Request {
  return new Request(url, { headers });
}

export function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export function getSetCookies(res: Response): string[] {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
}

export function createWaitUntilCollector() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        pending.push(Promise.resolve(promise));
      },
    },
    flush: () => Promise.allSettled(pending),
  };
}

export function createFakeAssets() {
  const seenPaths: string[] = [];
  const html = (title: string) =>
    new Response(`<!doctype html><title>${title}</title>`, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  return {
    seenPaths,
    async fetch(req: Request): Promise<Response> {
      const p = new URL(req.url).pathname;
      seenPaths.push(p);
      if (p === '/app/index.html') return new Response(null, { status: 307, headers: { Location: '/app/' } });
      if (p === '/app.html') return new Response(null, { status: 307, headers: { Location: '/app' } });
      if (p === '/app/') return html('iNVTRY App');
      if (p === '/studio-embed/') return html('iNVTRY Live Embed');
      if (p === '/ir/' || p === '/ir/index.html') return html('CONFIDENTIAL IR DECK');
      if (p === '/dev/') return html('dev');
      if (p === '/') return html('iNVTRY');
      if (p === '/robots.txt') return new Response('User-agent: *', { status: 200 });
      if (p === '/sitemap.xml') {
        return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>', {
          status: 200,
          headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        });
      }
      if (p === '/assets/parallax/hero-atelier-l0.webp') {
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'image/webp' },
        });
      }
      if (p.endsWith('.js')) {
        return new Response('console.log("bundle");', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
        });
      }
      return new Response('Not Found', { status: 404 });
    },
  };
}

export function createFakeD1() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    prepare(sql: string) {
      const stmt = db.prepare(sql);
      let args: SQLInputValue[] = [];
      return {
        bind(...params: SQLInputValue[]) {
          args = params;
          return this;
        },
        async first() {
          return stmt.get(...args);
        },
        async run() {
          return { success: true, meta: stmt.run(...args) };
        },
      };
    },
  };
}

export function createFakeKv() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string, type?: string): Promise<unknown> {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

export function extractCodeAndToken(bodyJson: string): { code: string; token: string } {
  const parsed = JSON.parse(bodyJson) as { subject?: string; text?: string; html?: string };
  const code = String(parsed.subject || parsed.text || '').match(/\b(\d{6})\b/)?.[1];
  const token = String(parsed.text || parsed.html || '').match(/nl_verify=([^&\s"']+)/)?.[1];
  if (!code || !token) throw new Error(`Missing OTP/token in email: ${bodyJson}`);
  return { code, token: decodeURIComponent(token) };
}
