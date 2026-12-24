import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createWorkerHandler } from '../../worker/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function makePlaceRequest(options?: {
  method?: string;
  headers?: Record<string, string>;
  cf?: Record<string, unknown>;
}): Request {
  const req = new Request('https://ainvtry.com/api/site/place', {
    method: options?.method ?? 'GET',
    headers: options?.headers,
  });
  if (options?.cf !== undefined) {
    Object.defineProperty(req, 'cf', {
      value: options.cf,
      configurable: true,
    });
  }
  return req;
}

function createNoUpstreamWorker() {
  let upstreamCalled = false;
  const worker = createWorkerHandler(async () => {
    upstreamCalled = true;
    return new Response('unexpected upstream call', { status: 500 });
  });
  return { worker, wasUpstreamCalled: () => upstreamCalled };
}

describe('GET /api/site/place Cloudflare edge place endpoint', () => {
  it('rounds coordinates to one decimal place, trims/caps strings to 80 chars, and sets no-store', async () => {
    const { worker, wasUpstreamCalled } = createNoUpstreamWorker();
    const res = await worker.fetch(
      makePlaceRequest({
        cf: {
          latitude: '37.5665',
          longitude: '126.9780',
          city: `  ${'A'.repeat(95)}  `,
          region: '  Seoul  ',
          country: ' KR ',
        },
      }),
      {}
    );

    assert.equal(wasUpstreamCalled(), false);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(String(res.headers.get('content-type')), /application\/json/);

    const body = (await res.json()) as Record<string, unknown>;
    assert.deepEqual(body, {
      latitude: 37.6,
      longitude: 127,
      city: 'A'.repeat(80),
      region: 'Seoul',
      country: 'KR',
    });

    const negZeroRes = await worker.fetch(
      makePlaceRequest({ cf: { latitude: '-0.01', longitude: 0 } }),
      {}
    );
    const negZeroBody = (await negZeroRes.json()) as Record<string, unknown>;
    assert.equal(Object.is(negZeroBody.latitude, 0), true);
    assert.equal(Object.is(negZeroBody.longitude, 0), true);
  });

  it('returns nulls when request.cf or fields are missing or blank', async () => {
    const { worker, wasUpstreamCalled } = createNoUpstreamWorker();

    const missingRes = await worker.fetch(makePlaceRequest(), {});
    assert.equal(wasUpstreamCalled(), false);
    assert.equal(missingRes.status, 200);
    assert.equal(missingRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await missingRes.json(), {
      latitude: null,
      longitude: null,
      city: null,
      region: null,
      country: null,
    });

    const blankRes = await worker.fetch(
      makePlaceRequest({
        cf: { latitude: '   ', longitude: '', city: '   ', region: '', country: ' ' },
      }),
      {}
    );
    assert.deepEqual(await blankRes.json(), {
      latitude: null,
      longitude: null,
      city: null,
      region: null,
      country: null,
    });
  });

  it('nulls both coordinates when either is missing, non-finite, or out of range', async () => {
    const { worker } = createNoUpstreamWorker();
    const invalidCases: Array<Record<string, unknown>> = [
      { latitude: '37.5665' },
      { longitude: '126.978' },
      { latitude: '90.1', longitude: '126.978' },
      { latitude: '-90.1', longitude: '126.978' },
      { latitude: '37.5', longitude: '180.1' },
      { latitude: '37.5', longitude: '-180.1' },
      { latitude: 'NaN', longitude: '126.978' },
      { latitude: '37.5', longitude: 'Infinity' },
      { latitude: '37.5abc', longitude: '126.978' },
    ];

    for (const cf of invalidCases) {
      const res = await worker.fetch(makePlaceRequest({ cf }), {});
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.latitude, null, `expected null latitude for ${JSON.stringify(cf)}`);
      assert.equal(body.longitude, null, `expected null longitude for ${JSON.stringify(cf)}`);
    }

    const boundaryRes = await worker.fetch(
      makePlaceRequest({ cf: { latitude: '-90', longitude: '180' } }),
      {}
    );
    assert.deepEqual(await boundaryRes.json(), {
      latitude: -90,
      longitude: 180,
      city: null,
      region: null,
      country: null,
    });
  });

  it('omits IP address, postal code, ASN, and any other extra fields', async () => {
    const { worker } = createNoUpstreamWorker();
    const res = await worker.fetch(
      makePlaceRequest({
        headers: {
          'cf-connecting-ip': '203.0.113.42',
          'x-forwarded-for': '203.0.113.42',
        },
        cf: {
          latitude: '37.5665',
          longitude: '126.9780',
          city: 'Seoul',
          region: 'Seoul',
          country: 'KR',
          postalCode: '04524',
          asn: 4766,
          asOrganization: 'Example ISP',
          clientIp: '203.0.113.42',
          ip: '203.0.113.42',
        },
      }),
      {}
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const raw = await res.text();
    for (const forbidden of ['203.0.113.42', '04524', '4766', 'postalCode', 'asn', 'Example ISP', 'clientIp']) {
      assert.equal(raw.includes(forbidden), false, `response must not include ${forbidden}`);
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ['city', 'country', 'latitude', 'longitude', 'region']);
  });

  it('answers 405 on POST and other non-GET methods with no-store', async () => {
    const { worker, wasUpstreamCalled } = createNoUpstreamWorker();
    const res = await worker.fetch(makePlaceRequest({ method: 'POST' }), {});

    assert.equal(wasUpstreamCalled(), false);
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('allow'), 'GET');
  });

  it('ensures src/site/useLiveLocalContext.ts uses /api/site/place and never mentions geojs', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/site/useLiveLocalContext.ts'), 'utf8');
    assert.doesNotMatch(src, /geojs/i);
    assert.match(src, /\/api\/site\/place/);
  });
});
