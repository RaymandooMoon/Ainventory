import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  FileText,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Unlock,
} from 'lucide-react';
import type { StageInteractionState } from '../../three/ainvtryStageDirector.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import NanoBananaParallaxViewport, {
  type ParallaxViewMode,
} from '../components/NanoBananaParallaxViewport.tsx';
import { getParallaxScene } from '../data/parallaxScenes.ts';
import {
  BRAND_LOGO_ASSETS,
  SITE_IR_DECK_HREF,
  SITE_META,
  type SiteCopy,
  type SiteLang,
  type SiteMood,
  type SiteTheme,
  type SiteVisualStyle,
} from '../siteContent.ts';
import { SiteIcon } from '../SiteIcon.tsx';
import { SiteNewsletterForm } from '../SiteNewsletterModal.tsx';
import { HudSpotlightDeck, type HudSpotlightItem } from './HudSpotlightDeck.tsx';
import {
  fetchInvestorBrief,
  getInvestorBriefLoadError,
  getInvestorLockError,
  lockInvestorSession,
  type InvestorBriefData,
} from './investorRoomClient.ts';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* ==========================================================================
 * 3. CORE FEATURES STAGE HUD (Fit · Care [IR p.10] | vs. Peers [IR p.06])
 * ========================================================================== */

export interface SpecsStageHudProps {
  readonly copy: SiteCopy;
  readonly lang: SiteLang;
  readonly visualStyle: SiteVisualStyle;
  readonly interaction: StageInteractionState;
  readonly onUpdateInteraction: (patch: Partial<StageInteractionState>) => void;
}

export function SpecsStageHud({ copy, lang, visualStyle, interaction }: SpecsStageHudProps) {
  const cf = copy.coreFeatures;
  const [activeStepId, setActiveStepId] = useState<string>(cf.steps[0].id);
  const [activePeerId, setActivePeerId] = useState<string>('doppl');
  const [cfParallaxMode, setCfParallaxMode] = useState<ParallaxViewMode>('parallax');
  const [compareParallaxMode, setCompareParallaxMode] = useState<ParallaxViewMode>('exploded');

  if (interaction.specsSubtab === 'care') {
    const selectedPeer = cf.peers.find((peer) => peer.id === activePeerId) ?? cf.peers[5] ?? cf.peers[0];
    const compareVisualCaption =
      lang === 'ko' ? 'iNVTRY 다각도 · 4겹 레이어 스튜디오' : 'iNVTRY Multi-Angle · 4-Layer Studio';

    return (
      <div className="hud-stack hud-cf-compare">
        {/* Top Hero: Metrics + iNVTRY Standard (Left) & Editorial Multi-Angle Proof Visual (Right, non-mobile) */}
        <div className="hud-compare-hero">
          <div className="hud-compare-hero-main">
            <header className="hud-cf-head">
              <div className="hud-cf-head-row">
                <span className="hud-cf-eyebrow">{cf.compareEyebrow}</span>
              </div>
              <h3 className="hud-cf-title">{cf.compareTitle}</h3>
              <p className="hud-cf-summary hud-cf-desktop-only">{cf.compareSummary}</p>
            </header>

            {/* Top 3 Icon-First Empirical KPIs (IR Page 06) */}
            <div className="hud-peer-kpi-strip" role="list">
              {cf.kpis.map((kpi) => (
                <div
                  key={kpi.id}
                  role="listitem"
                  className={`hud-peer-kpi-card hud-peer-kpi-card--${kpi.tone}`}
                >
                  <div className="hud-peer-kpi-top">
                    <span className="hud-peer-kpi-icon">
                      <SiteIcon name={kpi.icon} size={14} />
                    </span>
                    <strong className="hud-peer-kpi-val">{kpi.value}</strong>
                  </div>
                  <span className="hud-peer-kpi-lbl hud-cf-mobile-only">{kpi.shortLabel}</span>
                  <span className="hud-peer-kpi-lbl hud-cf-desktop-only">{kpi.label}</span>
                  <span className="hud-peer-kpi-sub hud-cf-desktop-only">{kpi.sub}</span>
                </div>
              ))}
            </div>

            {/* Highlighted iNVTRY Standard Bar */}
            <div className="hud-peer-invtry-bar">
              <div className="hud-peer-invtry-lead">
                <span className="hud-peer-invtry-mark">
                  <SiteIcon name="sparkles" size={14} />
                </span>
                <strong className="hud-peer-invtry-title">{cf.invtryRowTitle}</strong>
              </div>
              <div className="hud-peer-invtry-badges">
                {cf.invtryBadges.map((badge) => (
                  <span key={badge.label} className="hud-peer-invtry-chip">
                    <SiteIcon name={badge.icon} size={12} />
                    <span>{badge.label}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <figure className="hud-compare-visual-stage">
            <div className="hud-cf-visual-frame hud-compare-visual-frame">
              <NanoBananaParallaxViewport
                scene={getParallaxScene('studio-4layer')}
                lang={lang}
                visualStyle={visualStyle}
                variant="compare"
                viewMode={compareParallaxMode}
                onViewModeChange={setCompareParallaxMode}
              />
            </div>
            <figcaption className="hud-cf-visual-caption">
              <span className="hud-explain-num">360°</span>
              <span className="hud-explain-sep" aria-hidden="true">·</span>
              <span>{compareVisualCaption}</span>
            </figcaption>
          </figure>
        </div>

        {/* Selected Peer Editorial Explanation — TOP (above selector buttons) */}
        <section
          className={`hud-explain-stage hud-peer-focus ${selectedPeer.alert ? 'is-alert' : ''}`}
          aria-live="polite"
        >
          <div className="hud-explain-meta">
            <span className={`hud-peer-mono hud-peer-mono--${selectedPeer.tone}`}>
              {selectedPeer.monogram}
            </span>
            <strong className="hud-explain-title">{selectedPeer.name}</strong>
            <span className="hud-explain-sep" aria-hidden="true">·</span>
            <span className="hud-explain-tag">{selectedPeer.region}</span>
            <span className="hud-explain-sep" aria-hidden="true">·</span>
            <span className={`hud-explain-limit ${selectedPeer.alert ? 'is-alert' : ''}`}>
              {selectedPeer.fullLimit}
            </span>
          </div>
          <p className="hud-explain-copy">{selectedPeer.detail}</p>
        </section>

        {/* 8 Existing AI Try-On & Closet Peers Selector Buttons (IR Page 06) */}
        <div className="hud-peer-grid" role="list" aria-label={cf.compareTitle}>
          {cf.peers.map((peer) => {
            const isSelected = peer.id === selectedPeer.id;
            return (
              <button
                key={peer.id}
                type="button"
                role="listitem"
                aria-pressed={isSelected}
                className={`hud-peer-card ${peer.alert ? 'is-alert' : ''} ${isSelected ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setActivePeerId(peer.id);
                }}
              >
                <div className="hud-peer-card-top">
                  <span className={`hud-peer-mono hud-peer-mono--${peer.tone}`}>{peer.monogram}</span>
                  <div className="hud-peer-name-col">
                    <span className="hud-peer-name">{peer.name}</span>
                    <span className="hud-peer-region hud-cf-desktop-only">{peer.region}</span>
                  </div>
                </div>
                <span className="hud-peer-limit hud-cf-mobile-only">{peer.shortLimit}</span>
                <span className="hud-peer-limit hud-cf-desktop-only">{peer.fullLimit}</span>
              </button>
            );
          })}
        </div>

        {/* 3 Empirical / Academic Evidence Insights (IR Page 06) */}
        <div className="hud-peer-insights">
          {cf.insights.map((ins) => (
            <div key={ins.id} className="hud-peer-insight-card">
              <div className="hud-peer-insight-head">
                <span className="hud-peer-insight-icon">
                  <SiteIcon name={ins.icon} size={13} />
                </span>
                <strong className="hud-peer-insight-title">{ins.title}</strong>
                <span className="hud-peer-insight-cite">{ins.citation}</span>
              </div>
              <p className="hud-peer-insight-copy hud-cf-desktop-only">{ins.summary}</p>
            </div>
          ))}
        </div>

        <p className="hud-peer-footnote hud-cf-desktop-only">{cf.sourceFootnote}</p>
      </div>
    );
  }

  // Default subtab: Unified Fitting + Care 6-Step Loop (IR Page 10)
  const selectedStep = cf.steps.find((s) => s.id === activeStepId) ?? cf.steps[0];

  return (
    <div className="hud-stack hud-cf-fitcare">
      {/* Top Editorial Showcase: Explanation (Left/Top) + Synced Unobstructed Visual (Right/Middle, non-mobile) */}
      <div className="hud-cf-showcase">
        <div className="hud-cf-showcase-copy">
          <header className="hud-cf-head">
            <div className="hud-cf-head-row">
              <span className="hud-cf-eyebrow">{cf.fitCareEyebrow}</span>
              <div className="hud-cf-kpi-pills">
                <span className="hud-cf-kpi-sample">{copy.interactive.sampleBadge}</span>
                <span className="hud-cf-kpi-pill">
                  <SiteIcon name="coins" size={12} />
                  <strong>{copy.interactive.cpwValue}</strong>
                </span>
                <span className="hud-cf-kpi-pill">
                  <SiteIcon name="gauge" size={12} />
                  <strong>{copy.interactive.balanceValue}</strong>
                </span>
              </div>
            </div>
            <h3 className="hud-cf-title">{cf.fitCareTitle}</h3>
            <p className="hud-cf-summary hud-cf-desktop-only">{cf.fitCareSummary}</p>
          </header>

          {/* Selected Step Editorial Explanation — TOP (above selector buttons) */}
          <section className="hud-explain-stage hud-cf-explain" aria-live="polite">
            <div className="hud-explain-meta">
              <span className="hud-explain-num">{selectedStep.step}</span>
              <span className={`hud-explain-status is-${selectedStep.status}`}>
                {selectedStep.statusLabel}
              </span>
              <span className="hud-explain-sep" aria-hidden="true">·</span>
              <span className="hud-explain-accent">{selectedStep.painTag}</span>
              <span className="hud-explain-sep" aria-hidden="true">·</span>
              <span className="hud-explain-tag">{selectedStep.techTag}</span>
            </div>
            <h4 className="hud-explain-headline">{selectedStep.title}</h4>
            <p className="hud-explain-copy">{selectedStep.detail}</p>
          </section>

          <div className="hud-cf-step-meter hud-cf-desktop-only" aria-hidden="true">
            {cf.steps.map((step) => (
              <span
                key={step.id}
                className={`hud-cf-step-meter-seg ${step.id === selectedStep.id ? 'is-active' : ''}`}
              />
            ))}
          </div>
        </div>

        <figure className="hud-cf-visual-stage">
          <div className="hud-cf-visual-frame">
            <NanoBananaParallaxViewport
              scene={getParallaxScene(selectedStep.id)}
              lang={lang}
              visualStyle={visualStyle}
              variant="feature"
              viewMode={cfParallaxMode}
              onViewModeChange={setCfParallaxMode}
              customZDisplay={selectedStep.step}
              customZSub={selectedStep.shortTitle}
            />
          </div>
          <figcaption className="hud-cf-visual-caption">
            <span className="hud-explain-num">
              {selectedStep.step} / 0{cf.steps.length}
            </span>
            <span className="hud-explain-sep" aria-hidden="true">·</span>
            <span>{selectedStep.shortTitle}</span>
            <span className="hud-explain-sep" aria-hidden="true">·</span>
            <span className="hud-explain-tag">{selectedStep.techTag}</span>
          </figcaption>
        </figure>
      </div>

      {/* 6 Tactile Selector Buttons — BOTTOM */}
      <div className="hud-cf-step-list" role="list" aria-label={cf.fitCareTitle}>
        {cf.steps.map((step) => {
          const isSelected = step.id === selectedStep.id;
          return (
            <button
              key={step.id}
              type="button"
              role="listitem"
              aria-pressed={isSelected}
              className={`hud-cf-step-card ${isSelected ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setActiveStepId(step.id);
              }}
            >
              <div className="hud-cf-step-top">
                <span className="hud-cf-step-icon-box" aria-hidden="true">
                  <SiteIcon name={step.icon} size={16} />
                </span>
                <span className="hud-cf-step-num">{step.step}</span>
                <span className={`hud-cf-status hud-cf-status--${step.status}`}>
                  {step.statusLabel}
                </span>
              </div>

              <div className="hud-cf-step-body">
                <span className="hud-cf-step-title hud-cf-mobile-only">{step.shortTitle}</span>
                <span className="hud-cf-step-title hud-cf-desktop-only">{step.title}</span>
                <span className="hud-cf-step-sub hud-cf-desktop-only">
                  {step.painTag} · {step.techTag}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ==========================================================================
 * 4. ABOUT STAGE HUD (Journey+Mission | Pain Points | Business Model | Connect)
 * ========================================================================== */

export interface AboutStageHudProps {
  readonly copy: SiteCopy;
  readonly lang: SiteLang;
  readonly theme: SiteTheme;
  readonly mood: SiteMood;
  readonly visualStyle: SiteVisualStyle;
  readonly betaMailto: string;
  readonly interaction: StageInteractionState;
  readonly onUpdateInteraction: (patch: Partial<StageInteractionState>) => void;
}

export function AboutStageHud({
  copy,
  lang,
  theme,
  mood,
  visualStyle,
  betaMailto,
  interaction,
  onUpdateInteraction,
}: AboutStageHudProps) {
  const [journeyAutoPlay, setJourneyAutoPlay] = useState<boolean>(() => !prefersReducedMotion());
  const [journeyPhotoExpanded, setJourneyPhotoExpanded] = useState<boolean>(false);
  const [journeyParallaxMode, setJourneyParallaxMode] = useState<ParallaxViewMode>('parallax');
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>(
    copy.vision.milestones[0].id
  );
  const [founderSelectedId, setFounderSelectedId] = useState<string>(
    copy.vision.revenuePillars[0].id
  );
  const [selectedFaqId, setSelectedFaqId] = useState<string>(copy.vision.faqs[0]?.id ?? '');
  const [investorBrief, setInvestorBrief] = useState<InvestorBriefData | null>(null);
  const [investorPasscode, setInvestorPasscode] = useState<string>('');
  const [investorLabel, setInvestorLabel] = useState<string>('');
  const [investorUnlockBusy, setInvestorUnlockBusy] = useState<boolean>(false);
  const [investorUnlockError, setInvestorUnlockError] = useState<string>('');
  const [investorGateConfigured, setInvestorGateConfigured] = useState<boolean>(true);
  const journeyIdxRef = useRef<number>(interaction.aboutJourneyIndex);
  // Locking makes every answer that is still on its way out of date.
  const investorAccessRef = useRef(0);
  // The server hears one of them at a time: a lock waits for the unlock that is on its way, and the other way round.
  const investorCallRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    journeyIdxRef.current = interaction.aboutJourneyIndex;
  }, [interaction.aboutJourneyIndex]);

  useEffect(() => {
    if (interaction.aboutSubtab !== 'founder') return undefined;
    let cancelled = false;
    const access = investorAccessRef.current;
    const isStale = () => cancelled || access !== investorAccessRef.current;
    void (async () => {
      try {
        const res = await fetch('/api/investor/status', { credentials: 'same-origin' });
        if (!res.ok || isStale()) return;
        const data = (await res.json()) as {
          ok?: boolean;
          unlocked?: boolean;
          configured?: boolean;
        };
        if (isStale()) return;
        if (typeof data.configured === 'boolean') {
          setInvestorGateConfigured(data.configured);
        }
        if (data.unlocked) {
          const brief = await fetchInvestorBrief(lang);
          if (isStale()) return;
          setInvestorBrief(brief);
          if (brief) {
            setInvestorUnlockError('');
          } else {
            setInvestorUnlockError(getInvestorBriefLoadError(lang, false));
          }
        } else {
          setInvestorBrief(null);
        }
      } catch {
        // Static dev server without edge worker; keep public summary cleanly
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [interaction.aboutSubtab, lang]);

  const handleInvestorUnlockSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setInvestorUnlockError('');
    const trimmed = investorPasscode.trim();
    if (!trimmed) {
      setInvestorUnlockError(
        lang === 'ko' ? '접근 코드를 입력해 주세요.' : 'Please enter your access passcode.'
      );
      return;
    }
    setInvestorUnlockBusy(true);
    const access = investorAccessRef.current;
    try {
      const request = investorCallRef.current.then(() =>
        access !== investorAccessRef.current
          ? null
          : fetch('/api/investor/unlock', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                passcode: trimmed,
                label: investorLabel.trim(),
                path: '/about/business-model',
              }),
            })
      );
      investorCallRef.current = request.catch(() => undefined);
      const res = await request;
      if (!res || access !== investorAccessRef.current) return;
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        triggerHaptic('selection');
        setInvestorPasscode('');
        setInvestorLabel('');
        const brief = await fetchInvestorBrief(lang);
        if (access !== investorAccessRef.current) return;
        if (brief) {
          setInvestorBrief(brief);
          setInvestorUnlockError('');
        } else {
          setInvestorUnlockError(getInvestorBriefLoadError(lang, true));
        }
      } else {
        setInvestorUnlockError(
          data.error ||
            (lang === 'ko'
              ? '접근 코드가 일치하지 않습니다.'
              : 'Invalid passcode. Please check and try again.')
        );
      }
    } catch {
      if (access !== investorAccessRef.current) return;
      setInvestorUnlockError(
        lang === 'ko'
          ? '인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'
          : 'Unable to reach verification server. Please try again.'
      );
    } finally {
      setInvestorUnlockBusy(false);
    }
  };

  const handleInvestorLock = async () => {
    triggerHaptic('selection');
    setInvestorUnlockError('');
    investorAccessRef.current += 1;
    const request = investorCallRef.current.then(() => lockInvestorSession());
    investorCallRef.current = request;
    const locked = await request;
    if (locked) {
      // What was asked for while the lock was on its way is out of date as well.
      investorAccessRef.current += 1;
      setInvestorBrief(null);
    } else {
      setInvestorUnlockError(getInvestorLockError(lang));
    }
  };

  useEffect(() => {
    if (interaction.aboutSubtab !== 'journey' || !journeyAutoPlay) return undefined;
    const cutCount = copy.journey.cuts.length;
    if (cutCount <= 0) return undefined;
    const timer = window.setInterval(() => {
      const nextIdx = (journeyIdxRef.current + 1) % cutCount;
      journeyIdxRef.current = nextIdx;
      onUpdateInteraction({ aboutJourneyIndex: nextIdx });
    }, 4600);
    return () => window.clearInterval(timer);
  }, [interaction.aboutSubtab, journeyAutoPlay, copy.journey.cuts.length, onUpdateInteraction]);

  // About Subtab 1: Merged User Journey + Mission Loop + Roadmap
  if (interaction.aboutSubtab === 'journey') {
    const journey = copy.journey;
    const mission = copy.mission;
    const vision = copy.vision;
    const activeIdx = Math.max(0, Math.min(journey.cuts.length - 1, interaction.aboutJourneyIndex));
    const activeCut = journey.cuts[activeIdx] ?? journey.cuts[0];
    const activeLoopNode = mission.loopNodes[interaction.aboutLoopIndex] ?? mission.loopNodes[0];

    const selectCut = (nextIdx: number) => {
      triggerHaptic('selection');
      setJourneyAutoPlay(false);
      onUpdateInteraction({ aboutJourneyIndex: nextIdx });
    };

    const cutItems: HudSpotlightItem[] = journey.cuts.map((cut) => ({
      id: cut.id,
      prefix: cut.num,
      prefixTone: 'mono',
      title: cut.title,
      badge: cut.shortStatusLabel,
      badgeTone: cut.status,
      body: <p className="hud-body-copy">{cut.detail}</p>,
    }));

    const roadmapItems: HudSpotlightItem[] = vision.milestones.map((m) => ({
      id: m.id,
      prefix: m.phase,
      prefixTone: m.status === 'done' ? 'live' : 'todo',
      title: m.title,
      body: <p className="hud-body-copy">{m.detail}</p>,
    }));

    return (
      <div className="hud-stack hud-about-editorial">
        <div className="hud-card-group">
          <div className="hud-mission-head">
            <div className="hud-control-row">
              <h2 className="hud-mission-slogan">
                <span>{mission.headingLead}</span>
                <em>{mission.headingAccent}</em>
              </h2>
              <span className="hud-gold-badge">{journey.badge}</span>
            </div>
          </div>

          <div className="hud-journey-card" data-cut-status={activeCut.status}>
            <div
              className={`hud-journey-stage ${journeyPhotoExpanded ? 'is-expanded' : ''}`}
            >
              <NanoBananaParallaxViewport
                scene={getParallaxScene(activeCut.id)}
                lang={lang}
                visualStyle={visualStyle}
                variant="journey"
                viewMode={journeyParallaxMode}
                onViewModeChange={(nextMode) => {
                  setJourneyParallaxMode(nextMode);
                  if (nextMode === 'exploded') {
                    setJourneyAutoPlay(false);
                  }
                }}
                customZDisplay={activeCut.num}
                customZSub={activeCut.title}
                onStageClick={() => {
                  triggerHaptic('selection');
                  setJourneyPhotoExpanded((prev) => !prev);
                }}
              />
            </div>

            <div className="hud-journey-bar">
              <p className="hud-journey-caption">{activeCut.speechBubble}</p>
              <div className="hud-journey-toolbar">
                <div className="hud-journey-badges">
                  <span className="hud-gold-badge">{activeCut.num}</span>
                  <span className={`hud-status-pill is-${activeCut.status}`}>
                    {activeCut.shortStatusLabel}
                  </span>
                </div>
                <div className="hud-journey-controls">
                  <button
                    type="button"
                    className="hud-journey-ctrl-btn"
                    aria-label={journey.prevLabel}
                    onClick={() =>
                      selectCut((activeIdx - 1 + journey.cuts.length) % journey.cuts.length)
                    }
                  >
                    <ChevronLeft size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="hud-journey-ctrl-btn"
                    aria-label={journey.nextCutLabel}
                    onClick={() => selectCut((activeIdx + 1) % journey.cuts.length)}
                  >
                    <ChevronRight size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="hud-journey-ctrl-btn is-labeled"
                    aria-pressed={journeyAutoPlay}
                    onClick={() => {
                      triggerHaptic('selection');
                      setJourneyAutoPlay((prev) => !prev);
                    }}
                  >
                    {journeyAutoPlay ? (
                      <Pause size={10} aria-hidden="true" />
                    ) : (
                      <Play size={10} aria-hidden="true" />
                    )}
                    <span>{journeyAutoPlay ? journey.pausePlayLabel : journey.autoPlayLabel}</span>
                  </button>
                  <button
                    type="button"
                    className="hud-journey-ctrl-btn"
                    aria-pressed={journeyPhotoExpanded}
                    aria-label={
                      journeyPhotoExpanded
                        ? lang === 'ko'
                          ? '사진 기본 크기로 축소'
                          : 'Shrink illustration'
                        : lang === 'ko'
                          ? '사진 크게 보기'
                          : 'Expand illustration'
                    }
                    onClick={() => {
                      triggerHaptic('selection');
                      setJourneyPhotoExpanded((prev) => !prev);
                    }}
                  >
                    {journeyPhotoExpanded ? (
                      <Minimize2 size={12} aria-hidden="true" />
                    ) : (
                      <Maximize2 size={12} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <HudSpotlightDeck
            items={cutItems}
            activeId={activeCut.id}
            onSelect={(id) => {
              const nextIdx = journey.cuts.findIndex((c) => c.id === id);
              if (nextIdx >= 0) selectCut(nextIdx);
            }}
            ariaLabel={journey.badge}
            scrollToTopOnSelect={false}
          />
        </div>
        <div className="hud-card-group">
          {/* Merged Mission: 5-Stage Circular iNVTRY Loop synced with 3D Möbius Ribbon */}
          <section className="hud-subblock" aria-label={mission.centerTitle}>
            <div className="hud-control-row">
              <span className="hud-eyebrow">
                {mission.centerKicker} · {mission.centerTitle}
              </span>
              <button
                type="button"
                className="hud-auto-btn hud-auto-btn--compact"
                aria-pressed={!interaction.aboutLoopPaused}
                onClick={() => {
                  triggerHaptic('selection');
                  onUpdateInteraction({ aboutLoopPaused: !interaction.aboutLoopPaused });
                }}
              >
                {interaction.aboutLoopPaused ? (
                  <Play size={11} aria-hidden="true" />
                ) : (
                  <Pause size={11} aria-hidden="true" />
                )}
                <span>
                  {interaction.aboutLoopPaused ? mission.autoPlayLabel : mission.pausePlayLabel}
                </span>
              </button>
            </div>

            <div className="hud-explain-stage hud-loop-active-card" aria-live="polite">
              <div className="hud-explain-meta">
                <span className="hud-explain-num">{activeLoopNode.num}</span>
                <strong className="hud-explain-title">{activeLoopNode.title}</strong>
                <span className="hud-explain-sep" aria-hidden="true">·</span>
                <span className="hud-explain-accent">{activeLoopNode.subtitle}</span>
              </div>
              <p className="hud-explain-copy">{activeLoopNode.detail}</p>
            </div>

            <div className="hud-loop-pills" role="tablist" aria-label={mission.centerTitle}>
              {mission.loopNodes.map((node, idx) => {
                const isSelected = idx === interaction.aboutLoopIndex;
                return (
                  <button
                    key={node.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`hud-loop-pill ${isSelected ? 'is-active' : ''}`}
                    onClick={() => {
                      triggerHaptic('selection');
                      onUpdateInteraction({ aboutLoopIndex: idx, aboutLoopPaused: true });
                    }}
                  >
                    <span className="hud-loop-pill-num">{node.num}</span>
                    <span>{node.title}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Merged Mission: 3-Phase Roadmap */}
          <section className="hud-subblock" aria-label={vision.roadmapTitle}>
            <span className="hud-eyebrow">{vision.roadmapTitle}</span>
            <HudSpotlightDeck
              items={roadmapItems}
              activeId={selectedMilestoneId}
              onSelect={setSelectedMilestoneId}
              ariaLabel={vision.roadmapTitle}
              scrollToTopOnSelect={false}
            />
          </section>
        </div>
      </div>
    );
  }

  // About Subtab 2: Pain Points (6 Fragmented Problems from Business Plan Slide 04)
  if (interaction.aboutSubtab === 'mission') {
    const pp = copy.painPoints;
    return (
      <div className="hud-stack hud-about-editorial">
        <header className="hud-about-section-head">
          <span className="hud-eyebrow">{pp.eyebrow}</span>
          <h2 className="hud-about-section-title">{pp.heading}</h2>
        </header>

        <div className="hud-pain-grid" role="list" aria-label={pp.heading}>
          {pp.items.map((item) => (
            <article key={item.id} className="hud-card hud-pain-card" role="listitem">
              <div className="hud-pain-card-top">
                <span className="hud-pain-icon" aria-hidden="true">
                  <SiteIcon name={item.icon} size={15} />
                </span>
                <span className="hud-pain-code">{item.code}</span>
              </div>
              <div className="hud-pain-metric">{item.metric}</div>
              <h3 className="hud-pain-title">{item.title}</h3>
              <p className="hud-pain-detail">{item.detail}</p>
            </article>
          ))}
        </div>

        <aside className="hud-card hud-pain-bottleneck" aria-label={pp.bottleneckTitle}>
          <strong className="hud-pain-bottleneck-title">{pp.bottleneckTitle}</strong>
          <p className="hud-body-copy">{pp.bottleneckDetail}</p>
        </aside>
      </div>
    );
  }

  const vision = copy.vision;

  // About Subtab 4: Team (Founding Team at Very Top -> FAQ -> Newsletter -> NVIDIA Inception -> CTAs)
  if (interaction.aboutSubtab === 'connect') {
    const overviewHref = `/overview/?lang=${lang}&theme=${theme}`;
    const faqItems: HudSpotlightItem[] = vision.faqs.map((faq, idx) => ({
      id: faq.id,
      prefix: `Q${idx + 1}`,
      prefixTone: 'mono',
      title: faq.question,
      body: <p className="hud-body-copy">{faq.answer}</p>,
    }));

    return (
      <div className="hud-stack hud-about-editorial">
        <div className="hud-card-group">
          <section
            className="hud-founder-card"
            aria-labelledby="hud-founding-team-title"
            data-testid="site-about-founding-team"
          >
            <span className="hud-eyebrow" id="hud-founding-team-title">
              {vision.teamTitle}
            </span>
            <div className="hud-founder-head">
              <div className="hud-founder-avatar" aria-hidden="true">
                RM
              </div>
              <div className="hud-founder-id">
                <h3>{SITE_META.founderName}</h3>
                <p>
                  {vision.founderRole} · {vision.hqValue}
                </p>
                <a href={`mailto:${SITE_META.contactEmail}`} className="hud-founder-email">
                  {SITE_META.contactEmail}
                </a>
              </div>
            </div>
            <p className="hud-founder-bio">{vision.founderBio}</p>
            <p className="hud-founder-bio">{vision.founderStatus}</p>
            <div className="hud-founder-hiring">
              <span className="hud-founder-hiring-title">{vision.hiringTitle}</span>
              <ul>
                {vision.hiringRoles.map((role) => (
                  <li key={role.title}>
                    <strong>{role.title}</strong>
                    <span>{role.focus}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="hud-connect-faq-section" aria-label={vision.faqTitle}>
            <span className="hud-eyebrow">{vision.faqTitle}</span>
            <HudSpotlightDeck
              items={faqItems}
              activeId={selectedFaqId}
              onSelect={setSelectedFaqId}
              ariaLabel={vision.faqTitle}
              scrollToTopOnSelect={false}
            />
          </section>
        </div>
        <div className="hud-card-group">
          <section
            className="hud-card site-newsletter-inline-card"
            aria-label={copy.newsletter.inlineTitle}
          >
            <div className="site-newsletter-inline-head">
              <span className="hud-eyebrow">{copy.newsletter.kicker}</span>
              <h3 className="site-newsletter-inline-title">{copy.newsletter.inlineTitle}</h3>
              <p className="site-newsletter-inline-sub">{copy.newsletter.inlineSubtitle}</p>
            </div>
            <SiteNewsletterForm
              copy={copy.newsletter}
              lang={lang}
              source="site_about"
              variant="inline"
            />
          </section>

          <aside
            className="hud-inception-card"
            aria-label={copy.inception.cardTitle}
            data-testid="site-about-nvidia-inception"
          >
            <span className="hud-eyebrow">{copy.inception.cardEyebrow}</span>
            <div className="hud-inception-row">
              <img
                src={BRAND_LOGO_ASSETS.nvidiaInceptionBadge}
                alt={copy.inception.badgeAlt}
                className="hud-inception-badge"
                width={111}
                height={48}
                decoding="async"
              />
              <div className="hud-inception-copy">
                <h4>{copy.inception.cardTitle}</h4>
                <p>{copy.inception.cardBody}</p>
              </div>
            </div>
            <p className="hud-inception-legal">{copy.inception.legalAttribution}</p>
          </aside>

          <div className="hud-founder-actions">
            <a
              href={overviewHref}
              className="hud-founder-cta"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="site-about-overview-link"
            >
              <span>{vision.overviewCta}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
            <a href={betaMailto} className="hud-founder-cta">
              <span>{vision.directCta}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    );
  }

  // About Subtab 3: Business Model (Public Overview + Authenticated Investor Data Room Brief)
  const activeRevenueNote = investorBrief ? investorBrief.revenueNote : vision.revenueNote;
  const activeRevenuePillars = investorBrief ? investorBrief.revenuePillars : vision.revenuePillars;
  const bm = investorBrief ? investorBrief.businessModel : vision.businessModel;
  const isKo = lang === 'ko';
  const irDeckUrl = `${SITE_IR_DECK_HREF}?lang=${lang}&theme=${theme}&mood=${mood}&visual=${visualStyle}`;
  const passcodeMailto = `mailto:${SITE_META.contactEmail}?subject=${encodeURIComponent(
    'iNVTRY Investor Data Room Access Request'
  )}`;

  const revenueItems: HudSpotlightItem[] = activeRevenuePillars.map((pillar) => ({
    id: pillar.id,
    icon: pillar.icon,
    title: pillar.title,
    badge: pillar.mechanism,
    badgeTone: 'gold',
    body: <p className="hud-body-copy">{pillar.detail}</p>,
  }));

  return (
    <div className="hud-stack hud-about-editorial">
      <div className="hud-card-group">
        <header className="hud-about-section-head">
          <span className="hud-eyebrow">{bm.eyebrow}</span>
          <h2 className="hud-about-section-title">{bm.headline}</h2>
          <p className="hud-sub-meta">{activeRevenueNote}</p>
        </header>

        <HudSpotlightDeck
          items={revenueItems}
          activeId={founderSelectedId}
          onSelect={setFounderSelectedId}
          ariaLabel={vision.revenueTitle}
          scrollToTopOnSelect={false}
        />

        <section className="hud-subblock" aria-label={bm.funnelTitle}>
          <span className="hud-eyebrow">{bm.funnelTitle}</span>
          <div className="hud-bm-funnel-grid">
            {bm.funnelSteps.map((fs) => (
              <div key={fs.step} className="hud-card hud-bm-funnel-step">
                <span className="hud-pain-code">{fs.step}</span>
                <strong className="hud-bm-funnel-label">{fs.label}</strong>
                <span className="hud-bm-funnel-val">{fs.value}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="hud-card-group">
        <section className="hud-subblock" aria-label={bm.costTitle}>
          <div className="hud-control-row">
            <span className="hud-eyebrow">{bm.costTitle}</span>
            <span className="hud-gold-badge">
              {bm.marginLabel} {bm.marginValue}
            </span>
          </div>

          <div className="hud-bm-cost-list">
            {bm.costDefenses.map((item) => (
              <article key={item.title} className="hud-card hud-bm-cost-card">
                <div className="hud-bm-cost-head">
                  <strong>{item.title}</strong>
                  <span className="hud-bm-cost-metric">{item.metric}</span>
                </div>
                <p className="hud-pain-detail">{item.detail}</p>
              </article>
            ))}
          </div>

          <p className="hud-bm-footnote">{bm.footnote}</p>
        </section>

        <aside
          className="hud-ir-unlock-card"
          aria-label={isKo ? '투자자 전용 데이터룸 인증' : 'Investor Data Room Verification'}
        >
          <div className="hud-ir-unlock-head">
            <span className="hud-ir-unlock-title">
              {investorBrief ? (
                <Unlock size={13} aria-hidden="true" />
              ) : (
                <Lock size={13} aria-hidden="true" />
              )}
              <span>INVESTOR DATA ROOM</span>
            </span>
            <span className="hud-gold-badge">
              {investorBrief
                ? isKo
                  ? '인증 완료'
                  : 'Unlocked'
                : isKo
                  ? '투자자 전용'
                  : 'Private Brief'}
            </span>
          </div>

          {investorBrief ? (
            <>
              <p className="hud-pain-detail">
                {isKo
                  ? '상세 요금 · 수수료율 · 단위 경제성이 열렸습니다. 24장 사업계획서(/ir/)도 12시간 동안 바로 열람하실 수 있습니다.'
                  : 'Detailed pricing, take rates, and unit economics are unlocked. Your 12-hour session also unlocks the 24-slide Business Plan (/ir/).'}
              </p>
              <div className="hud-ir-unlock-actions">
                <a
                  href={irDeckUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hud-founder-cta hud-founder-cta--secondary"
                >
                  <FileText size={14} aria-hidden="true" />
                  <span>{vision.irDeckCta}</span>
                </a>
                <button
                  type="button"
                  className="hud-ir-unlock-btn hud-ir-unlock-btn--ghost"
                  onClick={() => {
                    void handleInvestorLock();
                  }}
                >
                  {isKo ? '잠그기' : 'Lock'}
                </button>
              </div>
              {investorUnlockError && (
                <p className="hud-ir-unlock-error" role="alert" aria-live="polite">
                  {investorUnlockError}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="hud-pain-detail">
                {investorGateConfigured
                  ? isKo
                    ? '전달받으신 투자자 접근 코드를 입력하면 상세 요금 · 수수료율 · 단위 경제성과 24장 사업계획서가 함께 열립니다. Google에서 오셨다면 비밀번호에 "Google"을 입력해 주세요.'
                    : 'Enter your investor passcode to unlock detailed pricing, take rates, unit economics, and the 24-slide Business Plan. Visiting from Google? Enter "Google" as the passcode.'
                  : isKo
                    ? '상세 단위 경제성과 24장 사업계획서는 창업자 직접 초대를 통해서만 제공됩니다.'
                    : 'Detailed unit economics and the 24-slide Business Plan are shared privately by founder invitation.'}
              </p>

              {investorGateConfigured && (
                <form
                  className="hud-ir-unlock-form"
                  onSubmit={(e) => {
                    void handleInvestorUnlockSubmit(e);
                  }}
                  noValidate
                >
                  <input
                    type="text"
                    className="hud-ir-unlock-input"
                    value={investorLabel}
                    onChange={(e) => setInvestorLabel(e.target.value)}
                    maxLength={64}
                    placeholder={
                      isKo
                        ? '성함 / 소속 (Google 직원이면 "Google" 입력)'
                        : 'Name / Org (If Google, enter "Google")'
                    }
                    aria-label={
                      isKo
                        ? '성함 또는 소속 (Google 직원이면 Google 입력)'
                        : 'Name or Organization (Enter Google if Google employee)'
                    }
                    autoComplete="organization"
                    disabled={investorUnlockBusy}
                  />
                  <div className="hud-ir-unlock-row">
                    <input
                      type="password"
                      className="hud-ir-unlock-input"
                      value={investorPasscode}
                      onChange={(e) => setInvestorPasscode(e.target.value)}
                      placeholder={
                        isKo
                          ? '접근 코드 입력 (Google 방문 시 Google)'
                          : 'Enter passcode (Google visitors: Google)'
                      }
                      aria-label={isKo ? '투자자 접근 코드' : 'Investor access passcode'}
                      autoComplete="one-time-code"
                      disabled={investorUnlockBusy}
                    />
                    <button
                      type="submit"
                      className="hud-ir-unlock-btn"
                      disabled={investorUnlockBusy}
                    >
                      {investorUnlockBusy
                        ? isKo
                          ? '확인 중…'
                          : 'Checking…'
                        : isKo
                          ? '열람'
                          : 'Unlock'}
                    </button>
                  </div>
                </form>
              )}

              {investorUnlockError && (
                <p className="hud-ir-unlock-error" role="alert" aria-live="polite">
                  {investorUnlockError}
                </p>
              )}

              <div className="hud-ir-unlock-foot">
                <a href={passcodeMailto} className="hud-ir-unlock-link">
                  {isKo ? '열람 코드 요청 (raymond@ainvtry.com)' : 'Request passcode (raymond@ainvtry.com)'}
                </a>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
