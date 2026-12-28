// Shared HQ API test harness (not a test file): temp SQLite DB + cookie-aware client.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createHqRouter } from '../../server/hq/hqRouter.js';

export type Env = Record<string, string | undefined>;
export type Json = Record<string, any>;

export const HQ_TEST_ENV: Env = { HQ_ENABLED: '1', HQ_AUTH_MOCK: '1', NODE_ENV: 'test' };

export async function startHqServer(env: Env = HQ_TEST_ENV, deps: { fetchImpl?: typeof fetch } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-api-'));
  const handle = await createDatabaseAdapter({ databaseUrl: '', dbPath: path.join(dir, 'hq.db') });
  const db = handle.db;
  const served = await listenHq(db, env, deps.fetchImpl);
  const close = async () => {
    await served.close();
    handle.closeAndFlush?.();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { base: served.base, db, close };
}

/** Another server on the same database, such as one with other settings. */
export async function listenHq(db: any, env: Env, fetchImpl?: typeof fetch) {
  const app = express();
  app.use('/api/hq/v1', createHqRouter({ db, env, ...(fetchImpl ? { fetchImpl } : {}) }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}/api/hq/v1`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** Like the pages, it names the account it signed in with when it changes a stored key. */
export function hqClient(base: string) {
  let cookie = '';
  let account = '';
  return async (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { 'x-hq-request': '1', ...headers };
    if (cookie) h.cookie = cookie;
    if (account && route.includes('/connectors/')) h['x-hq-account'] ??= account;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(`${base}${route}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const session = /hq_session=([^;]*)/.exec(res.headers.get('set-cookie') || '');
    if (session) cookie = session[1] ? `hq_session=${session[1]}` : '';
    const text = await res.text();
    let json: Json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (route === '/auth/mock' && json.user) account = String(json.user.id);
    return { status: res.status, json, headers: res.headers };
  };
}

export function mcpClient(base: string, token: string) {
  let nextId = 1;
  return async (method: string, params?: unknown) => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    });
    return { status: res.status, json: (await res.json()) as Json };
  };
}

export const toolCall = (name: string, args: Json = {}) => ({ name, arguments: args });

/** Deletes the account of this client the way the account screen does: it names the account it shows. */
export async function deleteOwnAccount(call: ReturnType<typeof hqClient>) {
  const accountId = (await call('GET', '/me')).json.user?.id;
  return call('DELETE', '/account', { confirm: 'DELETE', accountId });
}
