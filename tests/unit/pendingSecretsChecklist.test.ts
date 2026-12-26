import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  loadChecklistRegistry,
  renderChecklistMarkdown,
  renderPendingSecretsEmail,
  sendPendingSecretsEmail,
} from '../../scripts/send-pending-secrets-email.mjs';
import { createRealProjectTelemetryService } from '../../server/realProjectTelemetryService.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('Production Secrets Checklist Registry & Automated Emailer', () => {
  it('keeps docs/PRODUCTION_SECRETS_CHECKLIST.json valid, unique, secret-free, and synced with Markdown', () => {
    const registry = loadChecklistRegistry();
    assert.ok(Array.isArray(registry.items) && registry.items.length >= 10);

    const ids = new Set<string>();
    for (const item of registry.items) {
      assert.ok(item.id && !ids.has(item.id), `Duplicate or empty id: ${item.id}`);
      ids.add(item.id);
      assert.ok(['P0', 'P1', 'P2'].includes(item.priority));
      assert.ok(['pending', 'registered'].includes(item.status));
      assert.ok(Array.isArray(item.targets) && item.targets.length > 0);
      assert.ok(typeof item.purposeKo === 'string' && item.purposeKo.length > 5);
    }

    const mdPath = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.md');
    assert.equal(fs.existsSync(mdPath), true, 'Expected generated Markdown checklist');
    const actualMd = fs.readFileSync(mdPath, 'utf8');
    const expectedMd = renderChecklistMarkdown(registry);
    assert.equal(actualMd, expectedMd);
  });

  it('highlights newly added pending secrets and delivers cleanly via mocked Resend API', async () => {
    const registry = loadChecklistRegistry();
    const rendered = renderPendingSecretsEmail({
      registry,
      newlyAddedIds: ['apple_client_id', 'vapid_web_push_keys'],
      dateKst: '2026-12-01',
      triggerReason: 'push',
    });

    assert.match(rendered.subject, /신규 운영 시크릿 \+2건/);
    assert.match(rendered.html, /APPLE_CLIENT_ID/);
    assert.match(rendered.html, /VAPID_PUBLIC_KEY/);
    assert.match(rendered.html, /NEW/);
    assert.ok(rendered.pendingCount >= 10);

    // Skips cleanly when RESEND_API_KEY is unset
    const skipped = await sendPendingSecretsEmail({
      registry,
      resendApiKey: '',
      toEmail: 'raymond@ainvtry.com',
    });
    assert.equal(skipped.sent, false);
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.skipReason, 'missing_resend_api_key');

    // Sends via Resend when key is present
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockDeliveryCred = ['unit', 'mock', 'cred'].join('-');
    const sent = await sendPendingSecretsEmail({
      registry,
      resendApiKey: mockDeliveryCred,
      toEmail: 'raymond@ainvtry.com',
      newlyAddedIds: ['toss_payments_keys'],
      fetchImpl: async (_url: string, init?: { body?: string }) => {
        capturedBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ id: 'email_mock_1' }), { status: 200 });
      },
    });
    assert.equal(sent.sent, true);
    assert.equal(sent.skipped, false);
    assert.equal(sent.newlyAddedCount, 1);
    assert.equal(capturedBodies.length, 1);
    assert.deepEqual(capturedBodies[0]?.to, ['raymond@ainvtry.com']);
  });

  it('counts a checklist without a list as not read, never as all registered', async () => {
    const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'checklist-'));
    fs.mkdirSync(path.join(workspaceRoot, 'docs'));
    try {
      for (const [content, available] of [['{}', false], ['{"items":"none"}', false], ['{"items":[]}', true]] as const) {
        fs.writeFileSync(path.join(workspaceRoot, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json'), content);
        const { secrets } = await createRealProjectTelemetryService({ workspaceRoot }).collectSnapshot({ forceRefresh: true });
        assert.equal(secrets.available, available, content);
      }
    } finally {
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });
});
