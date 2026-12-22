import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { SnowLevel } from '../../utils/snowSeason.ts';
import type { BottomTabItem } from './navigationTabs.ts';
import './TabBarSnow.css';

export interface TabBarSnowPressEvent {
  readonly key: string;
  readonly seq: number;
}

export interface TabBarSnowProps {
  readonly level: SnowLevel;
  readonly tabs: ReadonlyArray<Pick<BottomTabItem, 'key'>>;
  readonly pressedTab?: TabBarSnowPressEvent | null;
}

type ActiveSnowLevel = 1 | 2 | 3;

interface SnowmanAsset {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

interface SnowBitSeed {
  readonly id: number;
  readonly offsetPct: number;
  readonly sizePx: number;
  readonly driftPx: number;
  readonly fallPx: number;
  readonly delayMs: number;
  readonly durationMs: number;
}

const SNOWMAN_BY_LEVEL: Record<ActiveSnowLevel, SnowmanAsset> = {
  1: { src: '/assets/snow/snowman-baby.webp', width: 22, height: 38 },
  2: { src: '/assets/snow/snowman-child.webp', width: 29, height: 56 },
  3: { src: '/assets/snow/snowman-adult.webp', width: 47, height: 66 },
};

// Cap picture is 282x60 CSS px for a 270 px bar (6 px overhang on each side).
const CAP_BAR_WIDTH = 270;
const CAP_SIDE_MARGIN = 6;
const CAP_TOTAL_WIDTH = CAP_BAR_WIDTH + CAP_SIDE_MARGIN * 2;
const CAP_FADE_HALF_PX = 9;

const SNOW_DROP_BITS: readonly SnowBitSeed[] = [
  { id: 0, offsetPct: -36, sizePx: 4.5, driftPx: -8, fallPx: 42, delayMs: 0, durationMs: 760 },
  { id: 1, offsetPct: -18, sizePx: 3.5, driftPx: 5, fallPx: 48, delayMs: 45, durationMs: 840 },
  { id: 2, offsetPct: -4, sizePx: 5, driftPx: -4, fallPx: 44, delayMs: 20, durationMs: 720 },
  { id: 3, offsetPct: 12, sizePx: 3.5, driftPx: 7, fallPx: 50, delayMs: 70, durationMs: 880 },
  { id: 4, offsetPct: 26, sizePx: 4.5, driftPx: -5, fallPx: 40, delayMs: 35, durationMs: 790 },
  { id: 5, offsetPct: 38, sizePx: 3, driftPx: 9, fallPx: 46, delayMs: 95, durationMs: 920 },
];

function capMask(indices: readonly number[], count: number, cutout = false): CSSProperties | undefined {
  if (!indices.length) return undefined;
  const outer = cutout ? '#000' : 'transparent';
  const inner = cutout ? 'transparent' : '#000';
  const boundary = (i: number) =>
    ((CAP_SIDE_MARGIN + (i / count) * CAP_BAR_WIDTH) / CAP_TOTAL_WIDTH) * 100;
  const half = `${CAP_FADE_HALF_PX}px`;
  const stops: string[] = [];
  // Adjacent dips share a fade. Cut the full cap only at the ends of each run.
  indices.forEach((idx, i) => {
    if (idx === 0) stops.push(`${inner} 0%`);
    else if (indices[i - 1] !== idx - 1) {
      stops.push(`${outer} calc(${boundary(idx)}% - ${half})`, `${inner} calc(${boundary(idx)}% + ${half})`);
    }
    if (idx === count - 1) stops.push(`${inner} 100%`);
    else if (indices[i + 1] !== idx + 1) {
      stops.push(`${inner} calc(${boundary(idx + 1)}% - ${half})`, `${outer} calc(${boundary(idx + 1)}% + ${half})`);
    }
  });
  const maskImage = `linear-gradient(to right, ${stops.join(', ')})`;
  return { maskImage, WebkitMaskImage: maskImage };
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(media.matches);
    setReduced(media.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

export default function TabBarSnow({ level, tabs, pressedTab = null }: TabBarSnowProps) {
  const reducedMotion = usePrefersReducedMotion();
  const [droppedByTab, setDroppedByTab] = useState<Readonly<Record<string, number>>>({});
  const lastHandledSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!reducedMotion) return;
    setDroppedByTab({});
  }, [reducedMotion]);

  useEffect(() => {
    if (!pressedTab || pressedTab.seq <= lastHandledSeqRef.current) return;
    lastHandledSeqRef.current = pressedTab.seq;
    if (level === 0 || reducedMotion) return;

    const { key: tabKey, seq } = pressedTab;
    setDroppedByTab((prev) => ({ ...prev, [tabKey]: seq }));
  }, [level, pressedTab, reducedMotion]);

  const finishDrop = (key: string, seq: number) => {
    setDroppedByTab((prev) => {
      if (prev[key] !== seq) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  if (level === 0) return null;

  const snowman = SNOWMAN_BY_LEVEL[level];
  const tabCount = Math.max(1, tabs.length);
  const activeDrops: Array<{ readonly key: string; readonly idx: number; readonly seq: number }> = [];
  if (!reducedMotion) {
    for (let idx = 0; idx < tabs.length; idx += 1) {
      const tab = tabs[idx];
      const dropSeq = droppedByTab[tab.key];
      if (dropSeq !== undefined) {
        activeDrops.push({ key: tab.key, idx, seq: dropSeq });
      }
    }
  }

  const fullCapStyle = capMask(activeDrops.map((drop) => drop.idx), tabCount, true);

  return (
    <div className="tabbar-snow" data-snow-level={level} aria-hidden="true">
      <div className="tabbar-snow-cap">
        <span className="tabbar-snow-slice" style={fullCapStyle} />
        {activeDrops.map((drop) => (
          <span
            key={`${drop.key}-${drop.seq}`}
            className="tabbar-snow-slice is-sinking"
            style={capMask([drop.idx], tabCount)}
            onAnimationEnd={() => finishDrop(drop.key, drop.seq)}
          />
        ))}
      </div>

      {activeDrops.map((drop) => (
        <div
          key={`${drop.key}-${drop.seq}`}
          className="tabbar-snow-bits-slot"
          style={{
            left: `${(drop.idx / tabCount) * 100}%`,
            width: `${100 / tabCount}%`,
          }}
        >
          {SNOW_DROP_BITS.map((bit) => (
            <span
              key={bit.id}
              className="tabbar-snow-bit"
              style={
                {
                  left: `${50 + bit.offsetPct}%`,
                  width: `${bit.sizePx}px`,
                  height: `${bit.sizePx}px`,
                  '--bit-drift': `${bit.driftPx}px`,
                  '--bit-fall': `${bit.fallPx}px`,
                  '--bit-delay': `${bit.delayMs}ms`,
                  '--bit-dur': `${bit.durationMs}ms`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      ))}

      <img
        className="tabbar-snow-snowman"
        src={snowman.src}
        alt=""
        width={snowman.width}
        height={snowman.height}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    </div>
  );
}
