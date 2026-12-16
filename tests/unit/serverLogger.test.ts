import test from 'node:test';
import assert from 'node:assert/strict';
import { createServerLogger, isBenignDdlError, scrubLogText } from '../../server/serverLogger.js';

test('scrubLogText removes tokens, keys and connection-string credentials', () => {
  const out = scrubLogText('Bearer abcdefghijklmnop token=supersecret postgres://u:p@db/x ghp_abcdefghijklmnopqrstu api_key: k3y-value-9');
  assert.doesNotMatch(out, /abcdefghijklmnop|supersecret|u:p@|ghp_|k3y-value/);
  assert.match(out, /postgres:\/\/\*\*\*@db\/x/);
});

test('logger writes one scrubbed JSON line with severity and error details', () => {
  const lines: Array<[string, string]> = [];
  const log = createServerLogger('unit', { sink: (sev, line) => lines.push([sev, line]) });
  const err = Object.assign(new Error('connect failed password=hunter22'), { code: 'ECONNREFUSED' });
  log.warn('db_down', err, { tenantId: 'invtry-hq', note: undefined });
  assert.equal(lines.length, 1);
  const [sev, line] = lines[0];
  assert.equal(sev, 'WARNING');
  const entry = JSON.parse(line);
  assert.equal(entry.severity, 'WARNING');
  assert.equal(entry.scope, 'unit');
  assert.equal(entry.event, 'db_down');
  assert.equal(entry.errorCode, 'ECONNREFUSED');
  assert.equal(entry.tenantId, 'invtry-hq');
  assert.ok(!('note' in entry));
  assert.doesNotMatch(entry.error, /hunter22/);
});

test('logger is muted under NODE_ENV=test unless explicitly enabled', () => {
  const log = createServerLogger('unit', { env: { NODE_ENV: 'test' } });
  log.error('should_not_throw');
});

test('isBenignDdlError accepts expected cross-dialect DDL failures and keeps real ones', () => {
  assert.equal(isBenignDdlError(new Error('near "EXISTS": syntax error')), true);
  assert.equal(isBenignDdlError(new Error('near "TYPE": syntax error')), true);
  assert.equal(isBenignDdlError(new Error('duplicate column name: note')), true);
  assert.equal(isBenignDdlError(new Error('relation "x" already exists')), true);
  assert.equal(isBenignDdlError(new Error('permission denied for table users')), false);
  assert.equal(isBenignDdlError(new Error('no such table: dev_hq_live_sessions')), false);
});
