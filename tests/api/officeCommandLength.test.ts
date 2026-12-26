import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

test('command route accepts 240 intact and rejects longer notes and message aliases', async () => {
  const router = createOfficePlatformRouter({ env: {}, resolveOperatorSession: async () => ({ ok: true }) });
  function send(body: { note?: string; message?: string }) {
    return new Promise<{ status: number; command?: { note: string }; error: string }>((resolve, reject) => {
      const req = { method: 'POST', url: '/tenants/example/commands', headers: {}, body } as Request;
      const res = {
        statusCode: 200,
        status(code: number) { this.statusCode = code; return this; },
        json(data: object) { resolve({ status: this.statusCode, error: '', ...data }); },
      };
      router(req, res as unknown as Response, reject);
    });
  }
  const note = '/goal ' + '가'.repeat(234);
  const accepted = await send({ note });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.command?.note, note);
  for (const body of [{ note: note + 'X' }, { message: 'a'.repeat(241) }]) {
    const refused = await send(body);
    assert.equal(refused.status, 400);
    assert.match(refused.error, /240/);
    assert.equal(refused.command, undefined);
  }
});
