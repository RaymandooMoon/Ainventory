import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Studio stage HUD layout, bottom-right Add (+) button, and unified 0°/360° control', () => {
  it('merges 0° Front and 360° into a single centered dock button without a split 360° chip', () => {
    const viewerSrc = readText('src/components/Studio2DFittingViewer.jsx');
    assert.match(viewerSrc, /data-angle-center-reset="true"/);
    assert.match(viewerSrc, /data-angle-360-trigger=\{canTrigger360 \? 'true' : undefined\}/);
    assert.doesNotMatch(viewerSrc, /className="studio-angle-360-chip/);
    assert.match(viewerSrc, /if \(isUnified360Action\) \{\s*trigger360OrPrompt\(180\);/);
  });

  it('wires the bottom-right Add Clothing (+) button end-to-end from App -> OutfitStudioView -> Studio25DCanvas -> Studio2DFittingViewer', () => {
    const appSrc = readText('src/App.jsx');
    const studioSrc = readText('src/components/OutfitStudioView.jsx');
    const canvasSrc = readText('src/components/Studio25DCanvas.jsx');
    const viewerSrc = readText('src/components/Studio2DFittingViewer.jsx');

    assert.match(appSrc, /<OutfitStudioView[\s\S]*?onGarmentRegistered=\{handleGarmentRegistered\}/);
    assert.match(studioSrc, /const AddGarmentModal = lazy\(\(\) => import\('\.\/AddGarmentModal\.jsx'\)\);/);
    assert.match(studioSrc, /guardUserPermission\(user,\s*'btn:closet:add'\)/);
    assert.match(studioSrc, /<Studio25DCanvas[\s\S]*?onOpenAddGarment=\{handleOpenAddGarment\}/);
    assert.match(studioSrc, /<AddGarmentModal[\s\S]*?open=\{addGarmentModalOpen\}/);
    assert.match(canvasSrc, /onOpenAddGarment,\s*[\s\S]*?<Studio2DFittingViewer[\s\S]*?onOpenAddGarment=\{onOpenAddGarment\}/);
    assert.match(viewerSrc, /data-studio-add-garment-btn="true"/);
    assert.match(viewerSrc, /data-has-add-garment=\{onOpenAddGarment \? 'true' : 'false'\}/);
  });

  it('gives bottom-left HUD stack and bottom-right Add (+) button clean clearance above the angle scroll dock', () => {
    const cssSrc = readText('src/components/Studio2DFittingViewer.css');
    const bottomLeftMatch = cssSrc.match(/\n\.studio-bottom-left-hud-stack\s*\{[^}]*bottom:\s*(\d+)px;/);
    const bottomRightMatch = cssSrc.match(/\n\.studio-bottom-right-add-btn\s*\{[^}]*bottom:\s*(\d+)px;/);
    assert.ok(bottomLeftMatch, 'expected .studio-bottom-left-hud-stack bottom rule');
    assert.ok(bottomRightMatch, 'expected .studio-bottom-right-add-btn bottom rule');
    assert.ok(Number(bottomLeftMatch[1]) >= 70, `expected bottom-left >= 70px, got ${bottomLeftMatch[1]}`);
    assert.equal(Number(bottomRightMatch[1]), Number(bottomLeftMatch[1]));
    assert.match(cssSrc, /\.studio-angle-unified-sep\s*\{/);
    assert.match(cssSrc, /data-has-add-garment='true'\]\[data-angle-dock-visible='true'\]\s+\.studio-worn-slots-dock-shell/);
  });
});
