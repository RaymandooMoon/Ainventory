import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { setCurrentDeviceMemberId } from '../../src/services/deviceOwner.ts';
import {
  buildAiVtonCacheKey,
  clearAllCachedAiVtonSlices,
  listCachedAiVtonOutfits,
  persistAiVtonSlices,
  resolveFittingBodyEstimated,
} from '../../src/services/vton2d/sliceCache.ts';
import type { CachedAiVtonSlice, TurnaroundAngleDeg } from '../../src/services/vton2d/types.ts';

const TEST_IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

function makeSlice(params: {
  avatarConfigHash: string;
  outfitComboId: string;
  angleDeg: TurnaroundAngleDeg;
  updatedAt: number;
  bodyEstimated?: boolean;
}): CachedAiVtonSlice {
  return {
    cacheKey: buildAiVtonCacheKey({
      avatarConfigHash: params.avatarConfigHash,
      outfitComboId: params.outfitComboId,
      styleMode: 'photorealistic',
      effectiveWeather: 'clear',
      angleDeg: params.angleDeg,
    }),
    avatarConfigHash: params.avatarConfigHash,
    outfitComboId: params.outfitComboId,
    styleMode: 'photorealistic',
    effectiveWeather: 'clear',
    angleDeg: params.angleDeg,
    weatherMood: 'clear',
    imageUrl: TEST_IMAGE,
    ...(typeof params.bodyEstimated === 'boolean' ? { bodyEstimated: params.bodyEstimated } : {}),
    model: 'test-model',
    updatedAt: params.updatedAt,
  };
}

afterEach(async () => {
  await clearAllCachedAiVtonSlices();
  setCurrentDeviceMemberId(null);
});

describe('resolveFittingBodyEstimated', () => {
  it('hides the mark when the avatar hash matches and present values are stated', () => {
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-present',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: false,
        storedBodyEstimated: true,
      }),
      false
    );
  });

  it('shows the mark when the avatar hash matches and present values are still empty', () => {
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-present',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: true,
        storedBodyEstimated: false,
      }),
      true
    );
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-present',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: true,
        storedBodyEstimated: undefined,
      }),
      true
    );
  });

  it('keeps the mark for an archived fitting with another hash made with averages', () => {
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-archive',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: false,
        storedBodyEstimated: true,
      }),
      true
    );
  });

  it('hides the mark for an old archived entry without the field', () => {
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-archive',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: false,
        storedBodyEstimated: undefined,
      }),
      false
    );
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-archive',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: true,
        storedBodyEstimated: undefined,
      }),
      false
    );
  });

  it('falls back to the stored flag when either hash is missing', () => {
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: '',
        presentAvatarConfigHash: 'hash-present',
        presentBodyEstimated: true,
        storedBodyEstimated: false,
      }),
      false
    );
    assert.equal(
      resolveFittingBodyEstimated({
        pictureAvatarConfigHash: 'hash-archive',
        presentAvatarConfigHash: null,
        presentBodyEstimated: false,
        storedBodyEstimated: true,
      }),
      true
    );
  });
});

describe('listCachedAiVtonOutfits bodyEstimated selection', () => {
  it('keeps the front slice flag when a side angle is re-made with the opposite flag', async () => {
    setCurrentDeviceMemberId('member-test');
    await persistAiVtonSlices([
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-true-front',
        angleDeg: 0,
        updatedAt: 1000,
        bodyEstimated: true,
      }),
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-true-front',
        angleDeg: 90,
        updatedAt: 2000,
        bodyEstimated: false,
      }),
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-false-front',
        angleDeg: 0,
        updatedAt: 1000,
        bodyEstimated: false,
      }),
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-false-front',
        angleDeg: 90,
        updatedAt: 2000,
        bodyEstimated: true,
      }),
    ]);

    const entries = await listCachedAiVtonOutfits();
    const trueFront = entries.find((item) => item.outfitComboId === 'combo-true-front');
    const falseFront = entries.find((item) => item.outfitComboId === 'combo-false-front');
    assert.equal(trueFront?.bodyEstimated, true);
    assert.equal(falseFront?.bodyEstimated, false);
  });

  it('keeps bodyEstimated unset when the front slice omits the field even if a side angle sets it', async () => {
    setCurrentDeviceMemberId('member-test');
    await persistAiVtonSlices([
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-old-front-first',
        angleDeg: 0,
        updatedAt: 1000,
      }),
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-old-front-first',
        angleDeg: 90,
        updatedAt: 2000,
        bodyEstimated: true,
      }),
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-old-front-newer',
        angleDeg: 90,
        updatedAt: 1000,
        bodyEstimated: true,
      }),
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-old-front-newer',
        angleDeg: 0,
        updatedAt: 2000,
      }),
    ]);

    const entries = await listCachedAiVtonOutfits();
    const frontFirst = entries.find((item) => item.outfitComboId === 'combo-old-front-first');
    const frontNewer = entries.find((item) => item.outfitComboId === 'combo-old-front-newer');
    assert.equal(frontFirst?.bodyEstimated, undefined);
    assert.equal(frontNewer?.bodyEstimated, undefined);
  });

  it('uses the available slice flag when the group has no front slice', async () => {
    setCurrentDeviceMemberId('member-test');
    await persistAiVtonSlices([
      makeSlice({
        avatarConfigHash: 'hash-a',
        outfitComboId: 'combo-no-front',
        angleDeg: 45,
        updatedAt: 1500,
        bodyEstimated: true,
      }),
    ]);

    const entries = await listCachedAiVtonOutfits();
    const noFront = entries.find((item) => item.outfitComboId === 'combo-no-front');
    assert.equal(noFront?.bodyEstimated, true);
  });
});
