/**
 * Animated /hq opening stage: uses a character-free room.webp (#F9E3BC) with
 * warm doorway & monitor glow, twinkling window stars, and marching golden
 * floor dots — and animates ONE unified <PixelAvatar /> cast throughout:
 * crew[0] (Scout or signed-in agents[0]) walks out of the doorway along the
 * golden path to the desk, while crew[1..3] gather on the deck below.
 * Zero extra `role="status"` nodes so Playwright status checks stay unique.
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
    entryDelayMs: 0,
    settlePose: 'charm_happy',
    altPose: 'laptop',
    lineKey: 'crewLine1',
    tapKey: 'crewTap1',
  },
  {
    id: 'atlas',
    name: 'Atlas',
    appearance: { body: 'skin-3', outfit: 'blazer', hair: 'undercut', accessory: 'glasses' },
    entrySide: 'left',
    entryDelayMs: 140,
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
    entryDelayMs: 220,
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

// Coordinates measured as % of character-free public/assets/hq/connect/room-empty-v2.webp (480x456).
const FLOOR_PATH_DOTS: ReadonlyArray<{ x: number; y: number; delayMs: number }> = [
  { x: 29.2, y: 56.1, delayMs: 0 },
  { x: 31.3, y: 57.9, delayMs: 120 },
  { x: 34.6, y: 61.4, delayMs: 240 },
  { x: 37.9, y: 63.5, delayMs: 360 },
  { x: 41.8, y: 65.6, delayMs: 480 },
  { x: 44.4, y: 67.0, delayMs: 600 },
  { x: 47.7, y: 68.6, delayMs: 720 },
  { x: 51.3, y: 67.4, delayMs: 840 },
  { x: 54.5, y: 65.6, delayMs: 960 },
];

const WINDOW_STARS: ReadonlyArray<{ x: number; y: number; delayMs: number; size: number }> = [
  { x: 66.5, y: 26.5, delayMs: 0, size: 4 },
  { x: 70.5, y: 29.0, delayMs: 420, size: 3 },
  { x: 76.2, y: 25.0, delayMs: 820, size: 4 },
  { x: 65.0, y: 31.8, delayMs: 1120, size: 3 },
];

const CONFETTI_SPARKS: ReadonlyArray<{ x: number; dx: number; dy: number; delayMs: number; tone: string }> = [
  { x: 18, dx: -24, dy: -52, delayMs: 1780, tone: 'gold' },
  { x: 30, dx: -16, dy: -66, delayMs: 1840, tone: 'mint' },
  { x: 42, dx: -8, dy: -60, delayMs: 1880, tone: 'coral' },
  { x: 52, dx: 6, dy: -72, delayMs: 1810, tone: 'gold' },
  { x: 60, dx: 14, dy: -62, delayMs: 1900, tone: 'cream' },
  { x: 68, dx: 20, dy: -56, delayMs: 1850, tone: 'mint' },
  { x: 76, dx: 24, dy: -48, delayMs: 1790, tone: 'coral' },
  { x: 84, dx: 26, dy: -44, delayMs: 1920, tone: 'gold' },
];

const WALK_DURATION_MS = 2000;
const CELEBRATE_DURATION_MS = 3400;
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

function resolveMemberPose(
  member: CrewMemberSpec,
  phase: StagePhase,
  isActive: boolean,
  tapped: { surprised: boolean } | null
): HqAvatarPose {
  if (phase === 'enter') return 'walk';
  if (tapped) return tapped.surprised ? 'charm_worried' : 'charm_happy';
  if (phase === 'celebrate') return isActive ? 'charm_happy' : member.settlePose;
  return isActive ? member.settlePose : member.altPose;
}

function resolveMemberFace(phase: StagePhase, tapped: { surprised: boolean } | null): PixelFace | null {
  if (tapped) return tapped.surprised ? 'worried' : 'happy';
  return phase === 'celebrate' ? 'happy' : null;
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
  const roomHero = crew[0];
  const deckCrew = crew.slice(1);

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
    }, phase === 'celebrate' ? 850 : IDLE_CYCLE_MS);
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

  const activeSpec = crew[activeIndex] ?? roomHero;
  const activeBubbleText =
    tapped && tapped.index === activeIndex ? t[activeSpec.tapKey] : t[activeSpec.lineKey];
  const heroTap = tapped?.index === 0 ? tapped : null;
  const heroIsActive = activeIndex === 0;
  const deckActiveIndex = activeIndex - 1;
  const deckBubblePct = deckActiveIndex >= 0 ? ((deckActiveIndex + 0.5) / deckCrew.length) * 100 : 50;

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
              src="/assets/hq/connect/room-empty-v2.webp"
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
            <button
              type="button"
              className={`hq-stage-room-hero${heroIsActive ? ' is-active' : ''}${heroTap ? ' is-tapped' : ''}`}
              aria-label={`${roomHero.name} — ${t.tapCrewHint}`}
              data-testid="hq-opening-crew-0"
              onClick={() => handleTapMember(0)}
            >
              {heroIsActive ? (
                <span
                  key={`hero-${heroTap?.burstId ?? 0}-${phase}`}
                  className="hq-stage-room-bubble"
                  aria-hidden="true"
                >
                  <strong>{roomHero.name}</strong> {activeBubbleText}
                </span>
              ) : null}
              {heroTap ? (
                <span key={heroTap.burstId} className="hq-stage-tap-sparks" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              ) : null}
              <span className="hq-stage-sprite-wrap">
                <PixelAvatar
                  appearance={roomHero.appearance}
                  pose={resolveMemberPose(roomHero, phase, heroIsActive, heroTap)}
                  face={resolveMemberFace(phase, heroTap)}
                  scale={2}
                />
              </span>
            </button>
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
            {deckActiveIndex >= 0 ? (
              <span
                key={`${activeSpec.id}-${tapped?.burstId ?? 0}-${phase}`}
                className="hq-stage-bubble"
                style={{ left: `${Math.min(78, Math.max(22, deckBubblePct))}%` }}
              >
                <strong>{activeSpec.name}</strong> {activeBubbleText}
              </span>
            ) : null}
          </div>

          <div className="hq-stage-crew-row" role="group" aria-label={t.tapCrewHint}>
            {deckCrew.map((member, offset) => {
              const index = offset + 1;
              const memberTap = tapped?.index === index ? tapped : null;
              const isActive = activeIndex === index;
              const memberClasses = [
                'hq-stage-member',
                `from-${member.entrySide}`,
                isActive ? 'is-active' : '',
                memberTap ? 'is-tapped' : '',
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
                    ['--bob-delay' as string]: `${index * 240}ms`,
                  }}
                  aria-label={`${member.name} — ${t.tapCrewHint}`}
                  data-testid={`hq-opening-crew-${index}`}
                  onClick={() => handleTapMember(index)}
                >
                  {memberTap ? (
                    <span key={memberTap.burstId} className="hq-stage-tap-sparks" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : null}
                  <span className="hq-stage-sprite-wrap">
                    <PixelAvatar
                      appearance={member.appearance}
                      pose={resolveMemberPose(member, phase, isActive, memberTap)}
                      face={resolveMemberFace(phase, memberTap)}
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
