# iNVTRY Brand VTON Partner SDK (Sandbox)

Zero-dependency, `fetch`-based ES module client for the iNVTRY Brand Virtual Try-On (VTON) Partner Sandbox API (`/api/partner/v1`).

## Requirements

- Node.js 20+ (or any runtime with standard `fetch`)
- A hand-issued sandbox key (`invtry_sbx_...`) from the iNVTRY team after partner review

## Quick Start

```js
import fs from 'node:fs';
import { createPartnerVtonClient, PartnerVtonError } from './index.mjs';

const partnerKey = process.env.INVTRY_PARTNER_KEY || 'invtry_sbx_YOUR_KEY';
const client = createPartnerVtonClient({
  baseUrl: 'https://api.ainvtry.com',
  apiKey: partnerKey,
});

// 1. List fixed sandbox mannequins (sample studio assets only; no member data)
const { mannequins } = await client.listMannequins();
const mannequinId = mannequins[0].id;

// 2. Submit a sandbox try-on using a local garment image (<= 4 MB, PNG/JPEG/WEBP)
const garmentBase64 = fs.readFileSync('./garment.webp').toString('base64');

try {
  const result = await client.tryOn({
    mannequinId,
    garment: {
      base64: garmentBase64,
      category: 'top',
      brand: 'Atelier Sample',
      sku: 'SS26-TOP-001',
    },
  });

  // Simulated sandbox mode returns `{ sandbox: true, simulated: true, imageUrl }`.
  // Live sandbox AI mode returns `{ sandbox: true, simulated: false, imageBase64, mimeType }`.
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (err) {
  if (err instanceof PartnerVtonError) {
    if (err.status === 429) {
      process.stderr.write(`Rate limited. Retry after ${err.retryAfterSec}s.\n`);
    } else if (err.status === 402 && err.code === 'MONTHLY_CAP_REACHED') {
      process.stderr.write('Monthly sandbox call limit or KRW cost cap reached.\n');
    } else {
      process.stderr.write(`API error ${err.status}: ${err.code}\n`);
    }
  } else {
    throw err;
  }
}

// 3. Check current month usage and limits for this key
const summary = await client.usage();
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
```

## Using Allowlisted `imageUrl`

When the server configures `PARTNER_GARMENT_HOSTS`, you may pass an HTTPS `garment.imageUrl` on an allowlisted host instead of `base64`:

```js
const result = await client.tryOn({
  mannequinId: 'sbx_mannequin_photoreal_m',
  garment: {
    imageUrl: 'https://cdn.partner.example/garments/coat-01.webp',
    category: 'outer',
    brand: 'Atelier Sample',
    sku: 'FW26-COAT-01',
  },
});
```

If `PARTNER_GARMENT_HOSTS` is empty on the server, external URLs are rejected and only `garment.base64` (up to 4 MB) is accepted.

## Rules & Security

- Store your partner key in an environment variable or secret manager. Never commit keys to git or bundle them into client-side browsers.
- Sandbox keys only (`invtry_sbx_...`). Live keys are not issued without contract execution, DPA/legal review (B4), and security review.
