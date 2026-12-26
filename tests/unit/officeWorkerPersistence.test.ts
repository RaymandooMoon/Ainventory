import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Request, Response } from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

type Command = {
  status: string;
  ackResult: string | null;
  ackedAtIso: string | null;
  aiBrief: string | null;
  workerJobId: string;
};
type Message = { id: number; bodyKo: string; senderKind: string };

async function office(t: TestContext, generateContent?: () => Promise<{ text: string }>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-worker-'));
  const { db, closeAndFlush } = await createDatabaseAdapter({
    databaseUrl: '', dbPath: path.join(dir, 'office.db'), forceSqlJs: true,
  });
  t.after(async () => {
    await closeAndFlush();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const workerToken = randomUUID();
  let onQueued: () => void;
  const queued = new Promise<void>((resolve) => { onQueued = resolve; });
  const updates: Command[] = [];
  const router = createOfficePlatformRouter({
    db, env: {}, workerToken,
    resolveOperatorSession: async () => ({ ok: true }),
    geminiClient: { models: { generateContent } },
    officeRealtime: {
      isConfigured: () => false,
      publish(_tenant: string, event: string, data: Command) {
        if (event === 'worker_job_update' && data.status === 'pending') onQueued();
        if (event === 'command_update') updates.push({ ...data });
      },
    },
  });

  function request<T>(route: string, body?: object): Promise<T> {
    return new Promise((resolve, reject) => {
      const headers = { 'x-dev-hq-worker-token': workerToken };
      const req = { method: body ? 'POST' : 'GET', url: '/tenants/invtry-hq/' + route, headers, body };
      const res = {
        setHeader() {},
        status(code: number) {
          if (code >= 400) reject(new Error(`${route} failed with ${code}`));
          return this;
        },
        json: resolve,
      };
      router(req as unknown as Request, res as unknown as Response, reject);
    });
  }

  const workerId = 'test-worker';
  await request('worker/heartbeat', { workerId });
  const claim = async () => {
    const { job } = await request<{ job: { id: string; payload: { chairmanMessageId: number } } }>(
      'worker/claim', { workerId }
    );
    assert.ok(job);
    return job;
  };
  const complete = (id: string) => request(`worker/jobs/${id}/complete`, {
    workerId, status: 'completed', result: { replyKo: '확인 완료', replyEn: 'Checked' },
  });
  return { db, request, queued, updates, claim, complete };
}

test('A late briefing preserves the worker result in history, the command response and live updates', async (t) => {
  let release!: (value: { text: string }) => void;
  const brief = new Promise<{ text: string }>((resolve) => { release = resolve; });
  let started!: () => void;
  const generating = new Promise<void>((resolve) => { started = resolve; });
  const { request, updates, claim, complete } = await office(t, () => {
    started();
    return brief;
  });
  const state = async () => (await request<{ commands: Command[] }>('state')).commands[0];
  const sent = request<{ command: Command }>('commands', {
    agentId: 'dept-cto-stitch', note: '상태 확인', awaitBrief: true,
  });
  await generating;
  const job = await claim();
  await complete(job.id);
  const finished = await state();
  assert.equal(finished.status, 'completed');
  assert.equal(finished.ackResult, '확인 완료');
  assert.ok(finished.ackedAtIso);

  release({ text: '지시를 받았습니다.' });
  const { command } = await sent;
  for (const current of [await state(), command, updates.at(-1)]) {
    assert.equal(current?.status, 'completed');
    assert.equal(current.ackResult, finished.ackResult);
    assert.equal(current.ackedAtIso, finished.ackedAtIso);
    assert.equal(current.workerJobId, job.id);
    assert.equal(current.aiBrief, '지시를 받았습니다.');
  }
});

test('AIN Talk saves the question before worker pickup and reloads it and the reply with distinct IDs', async (t) => {
  const { request, queued, claim, complete } = await office(t);
  const messages = async () => (await request<{ messages: Message[] }>('ain-talk/messages')).messages;
  const body = '디자인 상태 알려줘';
  const sent = request<{ message: Message; reply: Message }>('ain-talk/messages', { roomId: 'design', body });
  await queued;
  const beforeClaim = await messages();
  const job = await claim();
  await complete(job.id);
  const { message, reply } = await sent;
  assert.equal(beforeClaim.length, 1);
  assert.equal(beforeClaim[0].id, job.payload.chairmanMessageId);
  assert.equal(message.id, job.payload.chairmanMessageId);
  assert.ok(reply.id > message.id);
  assert.deepEqual((await messages()).map((m) => [m.id, m.senderKind, m.bodyKo]), [
    [message.id, 'chairman', body],
    [reply.id, 'employee', '확인 완료'],
  ]);
});

test('A direct ack is saved without losing the briefing', async (t) => {
  const { request } = await office(t, async () => ({ text: '지시를 받았습니다.' }));
  const { command } = await request<{ command: Command & { id: string } }>('commands', {
    agentId: 'exec-ceo', note: '상태 확인', awaitBrief: true,
  });
  await request(`commands/${command.id}/ack`, { status: 'completed', summary: '끝냈어요' });
  const [saved] = (await request<{ commands: Command[] }>('state')).commands;
  assert.deepEqual([saved.status, saved.ackResult, saved.aiBrief], ['completed', '끝냈어요', '지시를 받았습니다.']);
});

test('A development request is saved before its worker job is created', async (t) => {
  const { db, request } = await office(t);
  const writes: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    if (/^\s*(INSERT|UPDATE)/i.test(sql)) writes.push(/office_platform_tenants/.test(sql) ? 'question' : 'other');
    if (/INSERT INTO \w*job/i.test(sql)) writes[writes.length - 1] = 'job';
    return prepare(sql);
  };
  await request('ain-talk/messages', { roomId: 'product', body: '/dev 버튼 색 수정' });
  assert.ok(writes.includes('job'));
  assert.ok(writes.slice(0, writes.indexOf('job')).includes('question'));
});
