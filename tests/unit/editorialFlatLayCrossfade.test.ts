import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  computeCrossfadeBridgeState,
  shortestAngleDeltaDeg,
} from '../../src/utils/turnaroundPhysics.ts';

const board = readFileSync(
  new URL('../../src/components/EditorialFlatLayBoard.jsx', import.meta.url),
  'utf8',
);
const constants = board.match(/^const CROSSFADE_.*;$/gm)?.join('\n') ?? '';
// Execute the board's layout effect without loading JSX or mounting a browser.
const start = board.lastIndexOf(
  'useLayoutEffect(',
  board.indexOf('const prev = prevCommittedFrameRef.current'),
);
const effect = board.slice(start, board.indexOf('  ]);', start) + 5);

for (const completion of ['timeout', 'frame', 'cleanup']) {
  it(`settles the turnaround crossfade on ${completion} and ignores late frames`, () => {
    const incoming: Record<string, string> = {};
    const ghost: Record<string, string> = {};
    let frame: ((now: number) => void) | undefined;
    let timer: (() => void) | undefined;
    const context = {
      useLayoutEffect: (run: () => void) => run(),
      aiImgRef: { current: { style: incoming } },
      outgoingGhostImgRef: { current: { style: ghost } },
      prevCommittedFrameRef: { current: { src: 'old', angleDeg: 0, identityKey: 'a::b' } },
      profile: { avatarConfigHash: 'a' },
      outfitComboId: 'b',
      hasAiImage: true,
      aiImageUrl: 'new',
      safeAngleDeg: 45,
      effectiveMirrorX: false,
      prefersReducedMotion: false,
      angularVelocityDegPerSec: 0,
      floorPlacement: {},
      computeCrossfadeBridgeState,
      shortestAngleDeltaDeg,
      buildLayerTransformString: ({ extraYawDeg }: { extraYawDeg: number }) => String(extraYawDeg),
      performance: { now: () => 0 },
      requestAnimationFrame(cb: (now: number) => void) {
        frame = cb;
        return 1;
      },
      cancelAnimationFrame(id: number) {
        assert.equal(id, 1);
        frame = undefined;
      },
      setTimeout(cb: () => void, delay: number) {
        assert.ok(delay > 112 && delay <= 160);
        timer = cb;
        return 2;
      },
      clearTimeout(id: number) {
        assert.equal(id, 2);
        timer = undefined;
      },
    };
    const run = (isRelightCanvasActive: boolean) =>
      runInNewContext(`${constants}\n${effect}`, { ...context, isRelightCanvasActive });
    const cleanup = run(false);
    assert.equal(ghost.visibility, 'visible');
    if (completion === 'cleanup') frame!(40);
    const lateFrame = frame!;
    if (completion === 'timeout') timer!();
    if (completion === 'cleanup') cleanup();
    if (completion === 'frame') {
      frame = undefined;
      lateFrame(112);
    }
    lateFrame(40);
    assert.equal(frame, undefined);
    assert.equal(timer, undefined);
    assert.equal(ghost.visibility, 'hidden');
    assert.equal(incoming.opacity, '1');
    assert.equal(incoming.transform, '0');

    cleanup();
    run(true);
    lateFrame(60);
    assert.equal(incoming.opacity, '0');
  });
}
