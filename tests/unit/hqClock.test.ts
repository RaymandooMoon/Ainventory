import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const SRC = fs.readFileSync(
  path.resolve(import.meta.dirname, '../../src/dev-hq/exec-slice/execSliceViewModel.ts'),
  'utf8'
);

describe('/dev LIVE badge clock', () => {
  it('shows the real time, not the scene lighting hour', () => {
    assert.match(SRC, /const hourDisplay = formatHqClock\(nowMs, pack\.tenant\.cityKey\)/);
    assert.match(SRC, /timeZone: 'Asia\/Seoul'/);
  });
});
