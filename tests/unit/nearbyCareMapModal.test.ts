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

  it('shows a bilingual retry notice in the map area when the map key fails while keeping the shop list', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/NearbyCareMapModal.jsx'),
      'utf8'
    );

    assert.match(src, /const \[keyRetryCount, setKeyRetryCount\] = useState\(0\);/);
    assert.match(src, /const handleRetryMapKey = useCallback\(/);
    assert.match(src, /fetchGoogleMapsBrowserKey\(\{ retry: keyRetryCount > 0 \}\)/);
    assert.match(src, /data-nearby-map-placeholder="true"/);
    assert.match(src, /지도를 불러오지 못했어요\. 아래 목록에서 매장을 확인해 주세요\./);
    assert.match(src, /Could not load the map\. You can still browse the list below\./);
    assert.match(src, /data-nearby-map-retry="true"/);
    assert.match(src, /onClick=\{handleRetryMapKey\}/);
    assert.match(src, /\{!requestFailed && !isSampleAccount && \(\s*<div className="space-y-1\.5">/);
  });

  it('ignores late geolocation answers after closing and separates permission-off from timeout errors', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/NearbyCareMapModal.jsx'),
      'utf8'
    );

    assert.match(src, /const openRef = useRef\(Boolean\(open\)\);/);
    assert.match(src, /const locationSeqRef = useRef\(0\);/);
    assert.match(src, /const isActiveLocation = \(\) => openRef\.current && locationSeqRef\.current === locSeq;/);

    const geoStart = src.indexOf('navigator.geolocation.getCurrentPosition(');
    const geoEnd = src.indexOf('const activeShop =', geoStart);
    assert.ok(geoStart > 0 && geoEnd > geoStart);
    const geoBlock = src.slice(geoStart, geoEnd);

    assert.ok(geoBlock.indexOf('if (!isActiveLocation()) return;') < geoBlock.indexOf('setCenter(next);'));
    assert.match(geoBlock, /if \(code === 1\)/);
    assert.match(geoBlock, /위치 권한이 꺼져 있어요\./);
    assert.match(geoBlock, /Location permission is off\./);
    assert.match(geoBlock, /if \(code === 3\)/);
    assert.match(geoBlock, /위치를 찾는 데 시간이 오래 걸렸어요\./);
    assert.match(geoBlock, /Finding your location took too long\./);
  });
});
