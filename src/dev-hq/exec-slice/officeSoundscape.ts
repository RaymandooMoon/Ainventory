/**
 * 0KB Procedural WebAudio Office Soundscape for Spatial AI HQ (Option A Day 5)
 *
 * - Zero external MP3/WAV assets: synthesized on-demand via Web Audio API.
 * - Default muted (`enabled = false`) to respect browser autoplay policies and quiet workplaces.
 * - Weather-aware rain ambience that physically muffles (low-pass 1350Hz -> 520Hz) when curtains close.
 * - Minimal Apple HIG tactile cues for approvals, human directives, automatic sliding doors, and espresso steam.
 */

import type { SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';

export type OfficeSoundCue =
  | 'approval'
  | 'approved'
  | 'rejected'
  | 'door'
  | 'espresso'
  | 'command'
  | 'alert';

export interface OfficeSoundscapeController {
  isEnabled: () => boolean;
  setEnabled: (enabled: boolean) => boolean;
  syncAmbience: (state: { weather: SliceWeatherKind; weatherLevel?: SliceWeatherLevel; curtainsClosed: boolean }) => void;
  playCue: (cue: OfficeSoundCue) => void;
  destroy: () => void;
}

export function createOfficeSoundscape(): OfficeSoundscapeController {
  let enabled = false;
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let rainSource: AudioBufferSourceNode | null = null;
  let rainFilter: BiquadFilterNode | null = null;
  let rainGain: GainNode | null = null;
  let lastWeather: SliceWeatherKind = 'clear';
  let lastWeatherLevel: SliceWeatherLevel = 2;
  let lastCurtains = false;

  const ensureContext = (): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!ctx) {
      try {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = 0.7;
        masterGain.connect(ctx.destination);

        // Build a seamless 2.5s brown-ish noise buffer for rain & steam textures
        const sampleRate = ctx.sampleRate;
        const len = Math.floor(sampleRate * 2.5);
        const buf = ctx.createBuffer(1, len, sampleRate);
        const data = buf.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < len; i += 1) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.04 * white) / 1.04;
          data[i] = lastOut * 2.4;
        }

        rainSource = ctx.createBufferSource();
        rainSource.buffer = buf;
        rainSource.loop = true;

        rainFilter = ctx.createBiquadFilter();
        rainFilter.type = 'lowpass';
        rainFilter.frequency.value = 1200;

        rainGain = ctx.createGain();
        rainGain.gain.value = 0;

        rainSource.connect(rainFilter);
        rainFilter.connect(rainGain);
        rainGain.connect(masterGain);
        rainSource.start();
      } catch {
        ctx = null;
        masterGain = null;
        return null;
      }
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  };

  const applyAmbience = () => {
    if (!ctx || !rainGain || !rainFilter) return;
    const now = ctx.currentTime;
    const isRainy = lastWeather === 'rain' || lastWeather === 'thunderstorm';
    const levelGain = lastWeatherLevel === 3 ? 1.35 : lastWeatherLevel === 1 ? 0.65 : 1.0;
    const baseGain = lastWeather === 'thunderstorm' ? (lastCurtains ? 0.032 : 0.068) : lastCurtains ? 0.022 : 0.048;
    const targetGain =
      !enabled || !isRainy ? 0 : baseGain * levelGain;
    const targetFreq = lastCurtains ? 520 : 1380;
    rainGain.gain.cancelScheduledValues(now);
    rainGain.gain.setTargetAtTime(targetGain, now, 0.25);
    rainFilter.frequency.cancelScheduledValues(now);
    rainFilter.frequency.setTargetAtTime(targetFreq, now, 0.2);
  };

  const playTone = (freq: number, startOffset: number, duration: number, volume: number, type: OscillatorType = 'sine') => {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(volume, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  };

  const playNoiseBurst = (duration: number, freq: number, volume: number) => {
    if (!ctx || !masterGain) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / len);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);
    src.start();
  };

  return {
    isEnabled: () => enabled,
    setEnabled(next) {
      enabled = Boolean(next);
      if (enabled) {
        ensureContext();
      }
      applyAmbience();
      return enabled;
    },
    syncAmbience({ weather, weatherLevel, curtainsClosed }) {
      lastWeather = weather;
      if (weatherLevel !== undefined) lastWeatherLevel = weatherLevel;
      lastCurtains = curtainsClosed;
      if (enabled) {
        applyAmbience();
      }
    },
    playCue(cue) {
      if (!enabled) return;
      if (!ensureContext()) return;
      if (cue === 'approval') {
        playTone(523.25, 0, 0.22, 0.055, 'sine');
        playTone(783.99, 0.11, 0.28, 0.05, 'sine');
      } else if (cue === 'approved') {
        playTone(659.25, 0, 0.16, 0.05, 'triangle');
        playTone(1046.5, 0.09, 0.26, 0.045, 'sine');
      } else if (cue === 'rejected') {
        playTone(392.0, 0, 0.16, 0.045, 'triangle');
        playTone(311.13, 0.1, 0.22, 0.04, 'triangle');
      } else if (cue === 'command') {
        playTone(587.33, 0, 0.15, 0.042, 'sine');
      } else if (cue === 'alert') {
        playTone(440.0, 0, 0.14, 0.055, 'triangle');
        playTone(440.0, 0.18, 0.16, 0.055, 'triangle');
      } else if (cue === 'door') {
        playNoiseBurst(0.28, 620, 0.032);
      } else if (cue === 'espresso') {
        playNoiseBurst(0.36, 1850, 0.028);
      }
    },
    destroy() {
      enabled = false;
      try {
        rainSource?.stop();
      } catch {
        // already stopped
      }
      if (ctx) {
        void ctx.close().catch(() => {});
      }
      ctx = null;
      masterGain = null;
      rainSource = null;
      rainFilter = null;
      rainGain = null;
    },
  };
}
