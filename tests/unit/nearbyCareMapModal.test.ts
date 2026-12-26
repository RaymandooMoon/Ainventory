import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('NearbyCareMapModal shop card interactive structure', () => {
  it('renders each shop card as a plain container with a button and sibling directions link', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/NearbyCareMapModal.jsx'),
      'utf8'
    );

    assert.doesNotMatch(src, /role="button"/);
    assert.match(
      src,
      /<button\s+type="button"\s+aria-pressed=\{isSelected\}\s+onClick=\{\(\) => \{\s*triggerHaptic\('selection'\);\s*setSelectedShopId\(shop\.placeId\);/
    );
    assert.match(
      src,
      /<\/button>\s*\{shop\.googleMapsUri && \(\s*<a\s+href=\{shop\.googleMapsUri\}/
    );
    assert.doesNotMatch(src, /onClick=\{\(e\) => e\.stopPropagation\(\)\}/);
  });
});
