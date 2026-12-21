/**
 * Animated /hq opening stage: brings the night-office room illustration alive
 * (doorway glow, twinkling moon/stars, marching dot trail, warm monitor pulse,
 * opening spotlight burst) and runs a non-blocking crew entrance parade using
 * real Mooncrew <PixelAvatar /> sprites. Zero extra `role="status"` nodes so
 * Playwright status checks stay unambiguous.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import { PixelAvatar } from '../avatar/PixelAvatar.tsx';
import type { HqAvatarPose } from '../avatar/avatarCatalog.ts';
import type { PixelFace } from '../avatar/pixelRig.ts';
import { HQ_COPY } from '../hqCopy.ts';
import type { HqCopyKey, HqLang } from '../hqCopy.ts';
import type { HqAgentSummary } from './hqConnectApi.ts';

interface CrewMemberSpec {
  id: string;
  name: string;
  appearance: Record<string, string>;
  entrySide: 'left' | 'right';
  entryDelayMs: number;
  settlePose: HqAvatarPose;
  altPose: HqAvatarPose;
  lineKey: HqCopyKey;
  tapKey: HqCopyKey;
}

const DEFAULT_CREW: readonly CrewMemberSpec[] = [
  {
    id: 'scout',
    name: 'Scout',
    appearance: { body: 'skin-2', outfit: 'hoodie', hair: 'bob', accessory: 'none' },
    entrySide: 'left',
    entryDelayMs: 60,
    settlePose: 'charm_happy',
    altPose: 'typing',
    lineKey: 'crewLine1',
    tapKey: 'crewTap1',
  },
  {
    id: 'atlas',
    name: 'Atlas',
    appearance: { body: 'skin-3', outfit: 'blazer', hair: 'undercut', accessory: 'glasses' },
    entrySide: 'left',
    entryDelayMs: 220,
    settlePose: 'laptop',
    altPose: 'idle',
    lineKey: 'crewLine2',
    tapKey: 'crewTap2',
  },
  {
    id: 'nova',
    name: 'Nova',
    appearance: { body: 'skin-1', outfit: 'cardigan', hair: 'ponytail', accessory: 'headphones' },
    entrySide: 'right',
    entryDelayMs: 140,
    settlePose: 'typing',
    altPose: 'charm_happy',
    lineKey: 'crewLine3',
    tapKey: 'crewTap3',
  },
  {
    id: 'milo',
    name: 'Milo',
    appearance: { body: 'skin-4', outfit: 'varsity', hair: 'curly', accessory: 'beanie' },
    entrySide: 'right',
    entryDelayMs: 300,
    settlePose: 'charm_happy',
    altPose: 'laptop',
    lineKey: 'crewLine4',
    tapKey: 'crewTap4',
  },
];

// Coordinates measured as % of public/assets/hq/connect/room.webp (480x456).
const FLOOR_PATH_DOTS: ReadonlyArray<{ x: number; y: number; delayMs: number }> = [
  { x: 35.8, y: 61.6, delayMs: 0 },
  { x: 39.2, y: 63.5, delayMs: 130 },
  { x: 43.1, y: 65.5, delayMs: 260 },
  { x: 47.4, y: 67.6, delayMs: 390 },
  { x: 51.2, y: 66.7, delayMs: 520 },
  { x: 54.2, y: 65.1, delayMs: 650 },
  { x: 57.5, y: 63.3, delayMs: 780 },
];

const WINDOW_STARS: ReadonlyArray<{ x: number; y: number; delayMs: number; size: number }> = [
  { x: 66.5, y: 26.5, delayMs: 0, size: 4 },
  { x: 70.5, y: 29.0, delayMs: 420, size: 3 },
  { x: 76.2, y: 25.0, delayMs: 820, size: 4 },
  { x: 65.0, y: 31.8, delayMs: 1120, size: 3 },
];

const CONFETTI_SPARKS: ReadonlyArray<{ x: number; dx: number; dy: number; delayMs: number; tone: string }> = [
  { x: 14, dx: -26, dy: -52, delayMs: 920, tone: 'gold' },
  { x: 24, dx: -14, dy: -66, delayMs: 980, tone: 'mint' },
  { x: 34, dx: -8, dy: -58, delayMs: 1020, tone: 'coral' },
  { x: 46, dx: 6, dy: -70, delayMs: 950, tone: 'gold' },
  { x: 56, dx: 12, dy: -60, delayMs: 1060, tone: 'cream' },
  { x: 66, dx: 18, dy: -64, delayMs: 990, tone: 'mint' },
  { x: 78, dx: 24, dy: -54, delayMs: 940, tone: 'coral' },
  { x: 86, dx: 28, dy: -46, delayMs: 1040, tone: 'gold' },
];

const WALK_DURATION_MS = 1280;
const CELEBRATE_DURATION_MS = 2900;
const IDLE_CYCLE_MS = 3200;
const TAP_DURATION_MS = 1500;

type StagePhase = 'enter' | 'celebrate' | 'idle';

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function buildCrewLineup(agents: readonly HqAgentSummary[]): CrewMemberSpec[] {
  return DEFAULT_CREW.map((slot, index) => {
    const real = agents[index];
    if (!real) return slot;
    return {
      ...slot,
      id: real.id,
      name: real.displayName,
      appearance: real.appearance ?? slot.appearance,
    };
  });
}

export function ConnectOpeningStage({
  lang,
  agents = [],
}: {
  lang: HqLang;
  agents?: readonly HqAgentSummary[];
}) {
  const t = HQ_COPY[lang];
  const reducedMotion = usePrefersReducedMotion();
  const crew = useMemo(() => buildCrewLineup(agents), [agents]);

  const [runId, setRunId] = useState(0);
  const [phase, setPhase] = useState<StagePhase>(reducedMotion ? 'idle' : 'enter');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [tapped, setTapped] = useState<{ index: number; burstId: number; surprised: boolean } | null>(null);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (reducedMotion) {
      setPhase('idle');
      return undefined;
    }
    setPhase('enter');
    setActiveIndex(0);
    const toCelebrate = setTimeout(() => setPhase('celebrate'), WALK_DURATION_MS);
    const toIdle = setTimeout(() => setPhase('idle'), CELEBRATE_DURATION_MS);
    return () => {
      clearTimeout(toCelebrate);
      clearTimeout(toIdle);
    };
  }, [runId, reducedMotion]);

  useEffect(() => {
    if (reducedMotion || phase === 'enter') return undefined;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % crew.length);
    }, phase === 'celebrate' ? 680 : IDLE_CYCLE_MS);
    return () => clearInterval(timer);
  }, [phase, crew.length, reducedMotion]);

  useEffect(() => () => {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
  }, []);

  const handleReplay = useCallback(() => {
    void triggerHaptic('light');
    setTapped(null);
    setRunId((n) => n + 1);
  }, []);

  const handleTapMember = useCallback((index: number) => {
    void triggerHaptic('light');
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    setActiveIndex(index);
    setTapped((prev) => ({
      index,
      burstId: (prev?.burstId ?? 0) + 1,
      surprised: prev?.index === index ? !prev.surprised : false,
    }));
    tapTimerRef.current = setTimeout(() => setTapped(null), TAP_DURATION_MS);
  }, []);

  const activeSpec = crew[activeIndex] ?? crew[0];
  const activeBubbleText =
    tapped && tapped.index === activeIndex ? t[activeSpec.tapKey] : t[activeSpec.lineKey];
  const bubbleCenterPct = ((activeIndex + 0.5) / crew.length) * 100;

  return (
    <figure
      key={runId}
      className={`hq-connect-hero hq-stage is-${phase}${reducedMotion ? ' is-reduced' : ''}`}
      data-testid="hq-opening-stage"
      data-phase={phase}
    >
      <div className="hq-stage-frame">
        <div className="hq-stage-top-bar">
          <span className="hq-stage-badge" aria-hidden="true">
            <span className="hq-stage-badge-dot" />
            {t.openingBadge}
          </span>
          <button
            type="button"
            className="hq-stage-replay"
            onClick={handleReplay}
            aria-label={t.replayOpening}
            title={t.replayOpening}
            data-testid="hq-opening-replay"
          >
            ↻
          </button>
        </div>

        <div className="hq-stage-room">
          <div className="hq-stage-room-inner">
            <img
              src="/assets/hq/connect/room.webp"
              alt=""
              width={480}
              height={456}
              className="hq-stage-room-img"
            />
            <div className="hq-stage-door-glow" aria-hidden="true" />
            <div className="hq-stage-monitor-glow" aria-hidden="true" />
            <div className="hq-stage-monitor-sparks" aria-hidden="true">
              <span style={{ left: '66%', animationDelay: '0ms' }} />
              <span style={{ left: '69%', animationDelay: '650ms' }} />
              <span style={{ left: '72%', animationDelay: '1250ms' }} />
            </div>
            {WINDOW_STARS.map((star, idx) => (
              <span
                key={idx}
                className="hq-stage-star"
                aria-hidden="true"
                style={{
                  left: `${star.x}%`,
                  top: `${star.y}%`,
                  width: `${star.size}px`,
                  height: `${star.size}px`,
                  animationDelay: `${star.delayMs}ms`,
                }}
              />
            ))}
            {FLOOR_PATH_DOTS.map((dot, idx) => (
              <span
                key={idx}
                className="hq-stage-trail-dot"
                aria-hidden="true"
                style={{
                  left: `${dot.x}%`,
                  top: `${dot.y}%`,
                  animationDelay: `${dot.delayMs}ms`,
                }}
              />
            ))}
          </div>
          <div className="hq-stage-opening-sweep" aria-hidden="true" />
          <div className="hq-stage-confetti" aria-hidden="true">
            {CONFETTI_SPARKS.map((spark, idx) => (
              <span
                key={idx}
                className={`hq-stage-spark is-${spark.tone}`}
                style={{
                  left: `${spark.x}%`,
                  animationDelay: `${spark.delayMs}ms`,
                  ['--dx' as string]: `${spark.dx}px`,
                  ['--dy' as string]: `${spark.dy}px`,
                }}
              />
            ))}
          </div>
        </div>

        <div className="hq-stage-deck">
          <div className="hq-stage-bubble-track" aria-hidden="true">
            <span
              key={`${activeSpec.id}-${tapped?.burstId ?? 0}-${phase}`}
              className="hq-stage-bubble"
              style={{ left: `${Math.min(82, Math.max(18, bubbleCenterPct))}%` }}
            >
              <strong>{activeSpec.name}</strong> {activeBubbleText}
            </span>
          </div>

          <div className="hq-stage-crew-row" role="group" aria-label={t.tapCrewHint}>
            {crew.map((member, index) => {
              const isTapped = tapped?.index === index;
              const isActive = activeIndex === index;
              const pose: HqAvatarPose =
                phase === 'enter'
                  ? 'walk'
                  : isTapped
                    ? tapped.surprised
                      ? 'charm_worried'
                      : 'charm_happy'
                    : isActive
                      ? member.settlePose
                      : member.altPose;
              const face: PixelFace | null = isTapped
                ? tapped.surprised
                  ? 'worried'
                  : 'happy'
                : phase === 'celebrate'
                  ? 'happy'
                  : null;
              const memberClasses = [
                'hq-stage-member',
                `from-${member.entrySide}`,
                isActive ? 'is-active' : '',
                isTapped ? 'is-tapped' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={`${index}-${runId}`}
                  type="button"
                  className={memberClasses}
                  style={{
                    ['--entry-delay' as string]: `${member.entryDelayMs}ms`,
                    ['--bob-delay' as string]: `${index * 260}ms`,
                  }}
                  aria-label={`${member.name} — ${t.tapCrewHint}`}
                  data-testid={`hq-opening-crew-${index}`}
                  onClick={() => handleTapMember(index)}
                >
                  {isTapped ? (
                    <span key={tapped.burstId} className="hq-stage-tap-sparks" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : null}
                  <span className="hq-stage-sprite-wrap">
                    <PixelAvatar
                      appearance={member.appearance}
                      pose={pose}
                      face={face}
                      scale={2}
                    />
                  </span>
                  <span className="hq-stage-dust" aria-hidden="true" />
                  <span className="hq-stage-member-name">{member.name}</span>
                </button>
              );
            })}
          </div>
          <div className="hq-stage-rug" aria-hidden="true" />
        </div>
      </div>

      <figcaption className="hq-stage-caption">
        <span>{t.onTheWay}</span>
        <small>{t.tapCrewHint}</small>
      </figcaption>
    </figure>
  );
}
