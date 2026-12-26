import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { submitPickupRequestApi } from '../../src/services/pickupClient.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('PickupRequestSheet step 4 contact validation UX', () => {
  it('tracks touched state per field on type and blur and keeps Next disabled until valid', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/PickupRequestSheet.tsx'),
      'utf8'
    );

    assert.match(src, /addressLine:\s*false,\s*phone:\s*false,\s*accessNote:\s*false/);
    assert.match(src, /markContactTouched\('addressLine'\)/);
    assert.match(src, /markContactTouched\('phone'\)/);
    assert.match(src, /markContactTouched\('accessNote'\)/);
    assert.match(src, /touchedContact\.addressLine && stepValidation\.errors\.addressLine/);
    assert.match(src, /touchedContact\.phone && stepValidation\.errors\.phone/);
    assert.match(src, /touchedContact\.accessNote && stepValidation\.errors\.accessNote/);
    assert.match(src, /if \(step === 3\) markAllContactTouched\(\);/);
    assert.match(
      src,
      /step < PICKUP_STEPS\.length - 1 \?[\s\S]*?disabled=\{!stepValidation\.valid \|\| submitting\}/
    );
    assert.doesNotMatch(src, /step !== 3 && !stepValidation\.valid/);
  });

  it('keeps one pending idempotency key per member in module memory using a digest instead of raw address and phone', async () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/PickupRequestSheet.tsx'),
      'utf8'
    );

    const mapDeclIdx = src.indexOf('const pendingPickupSubmitKeys = new Map<string, { digest: string; key: string }>();');
    const sessionDeclIdx = src.indexOf('function PickupRequestSheetSession(');
    assert.ok(mapDeclIdx > 0 && sessionDeclIdx > mapDeclIdx, 'pending key map must live at module scope');
    assert.equal(src.includes('fingerprint'), false);
    assert.match(src, /async function digestPickupPayload\(payload: object\): Promise<string>/);
    assert.match(src, /globalThis\.crypto\?\.subtle\?\.digest/);
    assert.match(src, /crypto\.subtle\.digest\('SHA-256', encoded\)/);
    assert.match(src, /const accountKey = getPickupAccountKey\(user\);/);
    assert.match(src, /const digest = await digestPickupPayload\(payload\);/);
    assert.match(src, /const pending = pendingPickupSubmitKeys\.get\(accountKey\);/);
    assert.match(
      src,
      /pending\?\.digest === digest \? pending\.key : generateClientMutationId\(\)/
    );
    assert.match(src, /pendingPickupSubmitKeys\.set\(accountKey, \{ digest, key: idempotencyKey \}\);/);
    assert.match(src, /submitPickupRequestApi\(payload, controller\.signal, idempotencyKey\)/);
    assert.match(
      src,
      /if \(pendingPickupSubmitKeys\.get\(accountKey\)\?\.key === idempotencyKey\) \{\s*pendingPickupSubmitKeys\.delete\(accountKey\);\s*\}/
    );

    const fnStart = src.indexOf('async function digestPickupPayload');
    const fnEnd = src.indexOf('\nfunction PickupRequestSheetSession(', fnStart);
    assert.ok(fnStart >= 0 && fnEnd > fnStart);
    const jsFn = src
      .slice(fnStart, fnEnd)
      .replace('(payload: object): Promise<string>', '(payload)');
    const digestPickupPayload = new Function(`${jsFn}; return digestPickupPayload;`)() as (
      payload: object
    ) => Promise<string>;
    const secretAddress = '서울특별시 비밀로 123';
    const secretPhone = '010-9876-5432';
    const d1 = await digestPickupPayload({ addressLine: secretAddress, phone: secretPhone });
    const d2 = await digestPickupPayload({ addressLine: secretAddress, phone: secretPhone });
    const d3 = await digestPickupPayload({ addressLine: '다른 주소 456', phone: secretPhone });
    assert.equal(d1, d2);
    assert.notEqual(d1, d3);
    assert.equal(d1.includes(secretAddress), false);
    assert.equal(d1.includes(secretPhone), false);
    assert.match(d1, /^[0-9a-f]{64}$/);

    const catchStart = src.indexOf('} catch (err) {', src.indexOf('submitPickupRequestApi('));
    const finallyStart = src.indexOf('} finally {', catchStart);
    assert.ok(catchStart > 0 && finallyStart > catchStart);
    assert.equal(src.slice(catchStart, finallyStart).includes('pendingPickupSubmitKeys.delete'), false);
  });

  it('forwards X-Idempotency-Key header on retries without putting the key in the request body', async () => {
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const seen: Array<{ url: string; key: string | null; body: Record<string, unknown> }> = [];
    let attempt = 0;

    Object.defineProperty(globalThis, 'fetch', {
      value: async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        if (url.endsWith('/pickup/consent')) {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        seen.push({ url, key: headers.get('x-idempotency-key'), body });
        attempt += 1;
        if (attempt === 1) {
          throw new TypeError('connection dropped after server accepted');
        }
        return new Response(
          JSON.stringify({
            ok: true,
            request: {
              id: 'req-idempotent-1',
              garmentIds: [7],
              service: 'laundry',
              preferredDate: '2027-01-10',
              preferredTimeSlot: 'morning',
              status: 'submitted',
            },
          }),
          {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }
        );
      },
      configurable: true,
      writable: true,
    });

    try {
      const payload = {
        garmentIds: [7],
        service: 'laundry' as const,
        preferredDate: '2027-01-10',
        preferredTimeSlot: 'morning' as const,
        addressLine: '서울특별시 강남구 테헤란로 1',
        phone: '010-1234-5678',
        accessNote: null,
      };
      const retryKey = 'mut_pickup_retry_001';
      await assert.rejects(() => submitPickupRequestApi(payload, undefined, retryKey));
      const retried = await submitPickupRequestApi(payload, undefined, retryKey);
      assert.equal(retried.id, 'req-idempotent-1');
      assert.equal(seen.length, 2);
      assert.equal(seen[0].key, retryKey);
      assert.equal(seen[1].key, retryKey);
      assert.equal('client_mutation_id' in seen[0].body, false);
      assert.equal('idempotencyKey' in seen[0].body, false);
    } finally {
      if (prevFetch) {
        Object.defineProperty(globalThis, 'fetch', prevFetch);
      } else {
        Reflect.deleteProperty(globalThis, 'fetch');
      }
    }
  });
});
