// [UPM-OPS-06] White-Label Spatial AI HQ Platform Bridge & Office Studio Delivery Editor (/api/office-platform/v1/*)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  createOfficePlatformRouter,
  isSafeOutboundCallbackUrl,
} from '../../server/officePlatformRouter.js';

interface BridgeTestOptions {
  apiKey?: string;
  hmacSecret?: string;
  outboundDispatcher?: (url: string, payload: string, sig: string) => Promise<void>;
}

function startTestServer(routerOptions: BridgeTestOptions): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use('/api/office-platform/v1', createOfficePlatformRouter(routerOptions));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/api/office-platform/v1` });
    });
  });
}

test('[UPM-OPS-06] OfficePlatformBridge: SSRF guard blocks loopback, private RFC1918, metadata IPs, and non-HTTP schemes', () => {
  assert.equal(isSafeOutboundCallbackUrl('https://hooks.client-app.io/ai-callback'), true);
  assert.equal(isSafeOutboundCallbackUrl('http://127.0.0.1:8080/admin'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://localhost/internal'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://10.0.0.5/hook'), false);
  assert.equal(isSafeOutboundCallbackUrl('http://192.168.1.2/hook'), false);
  assert.equal(isSafeOutboundCallbackUrl('file:///etc/passwd'), false);
});

test('[UPM-OPS-06] OfficePlatformBridge: HMAC-SHA256 webhook verification, Native MCP JSON-RPC 2.0, and Human Approval outbound callback', async () => {
  const testSecret = crypto.randomBytes(16).toString('hex');
  const testApiKey = crypto.randomBytes(12).toString('hex');
  const dispatched: { url: string; payload: unknown; sig: string }[] = [];

  const { server, baseUrl } = await startTestServer({
    apiKey: testApiKey,
    hmacSecret: testSecret,
    outboundDispatcher: async (url: string, payload: string, sig: string) => {
      dispatched.push({ url, payload: JSON.parse(payload), sig });
    },
  });

  try {
    const hRes = await fetch(`${baseUrl}/health`);
    assert.equal(hRes.status, 200);
    const health = (await hRes.json()) as { ok: boolean; protocols: string[] };
    assert.equal(health.ok, true);
    assert.ok(health.protocols.includes('mcp-jsonrpc-2.0'));

    const badRes = await fetch(`${baseUrl}/tenants/acme-ai/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Bad call' }),
    });
    assert.equal(badRes.status, 401);

    // Valid API key but tampered HMAC signature must still be rejected (401)
    const badHmacRes = await fetch(`${baseUrl}/tenants/acme-ai/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-office-api-key': testApiKey,
        'x-office-signature': 'sha256=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      },
      body: JSON.stringify({ agentId: 'exec-cto', action: 'WORKING', title: 'Tampered HMAC' }),
    });
    assert.equal(badHmacRes.status, 401);

    const signedPost = (subPath: string, bodyObj: Record<string, unknown>) => {
      const raw = JSON.stringify(bodyObj);
      const sig = `sha256=${crypto.createHmac('sha256', testSecret).update(raw).digest('hex')}`;
      return fetch(`${baseUrl}${subPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-office-api-key': testApiKey,
          'x-office-signature': sig,
        },
        body: raw,
      });
    };

    const listRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { result: { tools: { name: string }[] } };
    assert.equal(listJson.result.tools.length, 6);
    assert.ok(listJson.result.tools.some((t) => t.name === 'office_set_desk_props'));

    const propCallRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'office_set_desk_props',
        arguments: {
          agentId: 'exec-aro',
          title: '커피·노트·태블릿 배치',
          deskProps: { coffee: true, notebook: true, tablet: true, documents: false },
        },
      },
    });
    assert.equal(propCallRes.status, 200);

    const callRes = await signedPost('/tenants/acme-ai/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'office_request_approval',
        arguments: {
          agentId: 'exec-cto',
          sourceApp: 'github-actions',
          title: 'Deploy v2.4 to production',
          callbackUrl: 'https://agent.acme.example/webhooks/approval',
        },
      },
    });
    assert.equal(callRes.status, 200);
    const callJson = (await callRes.json()) as { result: { content: { text: string }[] } };
    const parsedContent = JSON.parse(callJson.result.content[0].text) as { ok: boolean; approvalId: string };
    assert.equal(parsedContent.ok, true);
    assert.ok(parsedContent.approvalId);

    const cmdRes = await signedPost('/tenants/acme-ai/commands', {
      kind: 'approve',
      approvalId: parsedContent.approvalId,
      note: 'Ship it!',
    });
    assert.equal(cmdRes.status, 200);
    const cmdJson = (await cmdRes.json()) as {
      approval: { status: string };
      outboundDispatch: { ok: boolean };
    };
    assert.equal(cmdJson.approval.status, 'approved');
    assert.equal(cmdJson.outboundDispatch.ok, true);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].url, 'https://agent.acme.example/webhooks/approval');
    assert.ok(dispatched[0].sig.startsWith('sha256='));

    const stRes = await fetch(`${baseUrl}/tenants/acme-ai/state`);
    const stJson = (await stRes.json()) as {
      events: { action: string; deskProps?: Record<string, boolean> }[];
      approvals: { status: string }[];
      audit: unknown[];
    };
    assert.equal(stJson.approvals[0].status, 'approved');
    const propEvent = stJson.events.find((e) => e.action === 'DESK_PROPS');
    assert.deepEqual(propEvent?.deskProps, { coffee: true, notebook: true, tablet: true, documents: false });
    const approvalEvent = stJson.events.find((e) => e.action === 'APPROVAL_REQUEST');
    assert.equal(approvalEvent?.deskProps?.documents, true);
    assert.ok(stJson.audit.length >= 3);
  } finally {
    server.close();
  }
});
