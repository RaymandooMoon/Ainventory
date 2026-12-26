// [UPM-OPS-06] the whole way of a view-only key: office API → room ticket → live room → what arrives there
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import { handleRealtimeRequest } from '../../workers/hq-realtime/src/router.js';
import { fakeNamespace, installFakeRuntime } from '../unit/hqRealtimeFakes.ts';

const READ = ['read', 'only'].join('-');
const API = ['write', 'test'].join('-');
const KEY = 'r'.repeat(40);

test('[UPM-OPS-06] a view-only key joins the live room and a private event never arrives there', async () => {
  const sockets = installFakeRuntime();
  const worker: Record<string, unknown> = { HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ALLOWED_ORIGINS: 'https://ainvtry.com' };
  worker.WORKSPACE_ROOM = fakeNamespace(worker);
  const app = express();
  app.use(express.json());
  app.use('/office', createOfficePlatformRouter({
    db: null,
    failClosedInProduction: true,
    apiKey: API,
    getGeminiClient: () => ({
      models: {
        generateContent: async (req: { contents?: string }) => {
          const word = String(req?.contents || '').includes('"ceo-dm" 대화방') ? 'HUSHED' : 'OPEN';
          return { text: JSON.stringify({ replyKo: `${word} 답`, replyEn: `${word} reply`, moveAction: 'WORK_FOCUS', projectArea: 'codebase', meaningKo: `${word} 이유` }) };
        },
      },
    }),
    env: { OFFICE_PLATFORM_READ_TOKEN: READ, HQ_DO_INTERNAL_SIGNING_KEY: KEY, HQ_REALTIME_ORIGIN: 'https://rt.example' },
    // What the office publishes goes to the same room code the live worker runs.
    fetchImpl: async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set('content-length', String(Buffer.byteLength(String(init.body))));
      return handleRealtimeRequest(new Request(url, { ...init, headers }), worker as never);
    },
  } as never));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/office/tenants/invtry-hq`;
  const join = async (headers: Record<string, string>) => {
    const { ticket } = (await (await fetch(`${base}/ws-ticket`, { method: 'POST', headers })).json()) as { ticket: string };
    const res = await handleRealtimeRequest(
      new Request('https://rt.example/ws', {
        headers: { upgrade: 'websocket', origin: 'https://ainvtry.com', 'sec-websocket-protocol': `hq.v1, ticket.${ticket}` },
      }),
      worker as never
    );
    assert.equal(res.headers.get('x-test-upgrade'), '1');
    return sockets.at(-1)!;
  };
  const say = async (roomId: string, body: string) => {
    const res = await fetch(`${base}/ain-talk/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-office-api-key': API },
      body: JSON.stringify({ roomId, body }),
    });
    assert.ok(res.ok, `${roomId}: ${res.status} ${await res.text()}`);
  };
  const frames = (socket: { sent: unknown[] }) => JSON.stringify(socket.sent);
  const until = async (socket: { sent: unknown[] }, text: string) => {
    for (let i = 0; i < 200 && !frames(socket).includes(text); i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.ok(frames(socket).includes(text), `never arrived: ${text}`);
  };
  try {
    const viewer = await join({ 'x-office-read-token': READ });
    const owner = await join({ 'x-office-api-key': API });
    const hello = viewer.sent.length;
    await say('ceo-dm', 'HUSHED');
    // The owner's room has the words, so they were published; the public one after it shows the view-only room is alive.
    await until(owner, 'HUSHED 이유');
    assert.equal(viewer.sent.length, hello, 'nothing at all arrives for a private event');
    await say('all-hands', 'OPEN');
    await until(viewer, 'OPEN 이유');
    assert.doesNotMatch(frames(viewer), /HUSHED|ceo-dm/);
    // Joining later replays the room's backlog; that must be clean too.
    assert.doesNotMatch(frames(await join({ 'x-office-read-token': READ })), /HUSHED|ceo-dm/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
