import type { StageBackgroundTier } from '../../utils/stageBackgroundCatalog.ts';

const MUTE_STORAGE_KEY = 'ainventory_gacha_sfx_muted_v1';

let sharedAudioCtx: AudioContext | null = null;
let sharedNoiseBuf: AudioBuffer | null = null;
let lastRustleMs = 0;

function readStoredMutePref(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

let cachedMuted: boolean | null = null;

export function isGachaSfxMuted(): boolean {
  if (cachedMuted === null) {
    cachedMuted = readStoredMutePref();
  }
  return cachedMuted;
}

export function setGachaSfxMuted(muted: boolean): boolean {
  cachedMuted = Boolean(muted);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, cachedMuted ? '1' : '0');
    } catch {
      // Ignore storage quota errors
    }
  }
  return cachedMuted;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || isGachaSfxMuted()) return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (sharedNoiseBuf && sharedNoiseBuf.sampleRate === ctx.sampleRate) {
    return sharedNoiseBuf;
  }
  const len = Math.floor(ctx.sampleRate * 0.65);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  sharedNoiseBuf = buf;
  return buf;
}

/**
 * Call synchronously inside user tap/click/pointerdown handlers to unlock Web Audio on iOS/Chrome.
 */
export function unlockGachaAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

function scheduleTone(
  ctx: AudioContext,
  freqHz: number,
  startSec: number,
  durationSec: number,
  peakGain: number,
  type: OscillatorType = 'sine',
  endFreqHz?: number
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqHz, startSec);
  if (endFreqHz !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreqHz), startSec + durationSec);
  }
  gain.gain.setValueAtTime(0.0001, startSec);
  gain.gain.linearRampToValueAtTime(peakGain, startSec + Math.min(0.025, durationSec * 0.18));
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startSec);
  osc.stop(startSec + durationSec + 0.02);
}

function scheduleFilteredNoise(
  ctx: AudioContext,
  startSec: number,
  durationSec: number,
  centerFreqHz: number,
  q: number,
  peakGain: number,
  endFreqHz?: number
): void {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(centerFreqHz, startSec);
  if (endFreqHz !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, endFreqHz), startSec + durationSec);
  }
  filter.Q.setValueAtTime(q, startSec);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startSec);
  gain.gain.linearRampToValueAtTime(peakGain, startSec + Math.min(0.02, durationSec * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durationSec);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(startSec);
  src.stop(startSec + durationSec + 0.02);
}

/**
 * Crisp metallic foil tear crinkle + rising crystal harmonic tick as user swipes the pack seam.
 */
export function playPackTearTick(progress01: number): void {
  const nowMs = Date.now();
  if (nowMs - lastRustleMs < 65) return;
  lastRustleMs = nowMs;

  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const p = Math.max(0, Math.min(1, progress01));
  scheduleFilteredNoise(ctx, now, 0.085, 2800 + p * 2600, 3.2, 0.075);
  scheduleTone(ctx, 440 + p * 440, now, 0.14, 0.032, 'triangle', 520 + p * 560);
}

/**
 * Silky foil zip-open + luminous rising swell when the top seal completely detaches.
 */
export function playPackRipOpen(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  scheduleFilteredNoise(ctx, now, 0.28, 1600, 1.8, 0.12, 6400);
  scheduleTone(ctx, 293.66, now, 0.36, 0.055, 'sine', 587.33);
  scheduleTone(ctx, 440, now + 0.04, 0.32, 0.04, 'triangle', 880);
}

const TIER_CHORDS_HZ: Record<StageBackgroundTier, readonly number[]> = {
  C: [261.63, 329.63, 392.0],
  B: [293.66, 369.99, 440.0, 587.33],
  'B+': [293.66, 369.99, 440.0, 587.33, 659.25],
  A: [329.63, 415.3, 493.88, 659.25, 739.99],
  'A+': [329.63, 415.3, 493.88, 659.25, 830.61],
  S: [261.63, 329.63, 392.0, 493.88, 587.33, 783.99],
  'S+': [261.63, 329.63, 392.0, 493.88, 587.33, 739.99, 1046.5],
};

/**
 * Deep sub-bass impact drop + luxury crystalline chord scaled to the pulled rarity tier.
 */
export function playTierImpactSfx(tier: StageBackgroundTier): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const isHigh = tier === 'S+' || tier === 'S' || tier === 'A+' || tier === 'A';

  // Warm sub-bass impact drop
  scheduleTone(ctx, isHigh ? 105 : 82, now, isHigh ? 0.55 : 0.36, isHigh ? 0.22 : 0.14, 'sine', 34);
  scheduleFilteredNoise(ctx, now, 0.22, isHigh ? 2400 : 1600, 1.4, isHigh ? 0.11 : 0.06, 620);

  // Arpeggiated crystalline luxury chord
  const notes = TIER_CHORDS_HZ[tier] ?? TIER_CHORDS_HZ.C;
  notes.forEach((hz, idx) => {
    const offset = idx * (tier === 'S+' ? 0.055 : 0.045);
    const dur = isHigh ? 1.05 : 0.65;
    scheduleTone(ctx, hz, now + offset, dur, 0.065 / Math.sqrt(notes.length * 0.45), 'triangle');
    if (isHigh) {
      scheduleTone(ctx, hz * 2, now + offset + 0.015, dur * 0.72, 0.024, 'sine');
    }
  });
}

/**
 * Glass-prism fracture + dramatic upgrade shimmer when Fake-out Awakening shatters the disguise.
 */
export function playFakeoutShatterSfx(targetTier: StageBackgroundTier): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  // Crisp high-frequency crystal shatter bursts
  scheduleFilteredNoise(ctx, now, 0.14, 5800, 4.5, 0.14, 2400);
  scheduleFilteredNoise(ctx, now + 0.05, 0.18, 7200, 5.2, 0.11, 3200);
  scheduleTone(ctx, 1318.5, now, 0.22, 0.05, 'sine', 1975.5);
  scheduleTone(ctx, 1760, now + 0.04, 0.28, 0.045, 'sine', 2637);
  // Follow immediately with elevated tier impact
  window.setTimeout(() => {
    playTierImpactSfx(targetTier);
  }, 90);
}

/**
 * Tactile 3D card flip flick + delicate high-rarity glint.
 */
export function playCardFlipSfx(tier: StageBackgroundTier, isMulti: boolean): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  if (!isMulti) {
    scheduleFilteredNoise(ctx, now, 0.07, 2600, 2.0, 0.075, 4800);
    const topFreq = tier === 'S+' || tier === 'S' ? 1046.5 : tier === 'A+' || tier === 'A' ? 880 : 659.25;
    scheduleTone(ctx, topFreq, now + 0.03, 0.34, 0.042, 'sine');
    return;
  }

  // Soft staggered 10-card cascade flicks
  for (let i = 0; i < 6; i += 1) {
    const t = now + i * 0.055;
    scheduleFilteredNoise(ctx, t, 0.045, 2200 + i * 280, 2.4, 0.042);
    scheduleTone(ctx, 523.25 + i * 85, t + 0.01, 0.18, 0.022, 'triangle');
  }
}
