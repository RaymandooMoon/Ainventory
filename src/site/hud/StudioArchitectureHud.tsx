import { Component, type ComponentProps, Fragment, Suspense, lazy, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Box, CloudSun, Layers, SlidersHorizontal } from 'lucide-react';
import type { StageInteractionState } from '../../three/ainvtryStageDirector.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import NanoBananaParallaxViewport from '../components/NanoBananaParallaxViewport.tsx';
import { getParallaxScene } from '../data/parallaxScenes.ts';
import { SiteIcon, type SiteIconKey } from '../SiteIcon.tsx';

const SiteArchA2uiLiveDemo = lazy(() => import('./SiteArchA2uiLiveDemo.tsx'));
import {
  resolveVisualAssetSrc,
  STUDIO_GARMENT_ASSETS,
  type SiteBlueprintNode,
  type SiteCopy,
  type SiteLang,
  type SitePrivacyShield,
  type SiteVisualStyle,
} from '../siteContent.ts';
import { useLiveLocalContext } from '../useLiveLocalContext.ts';
import {
  getTechItemDescription,
  getUnifiedTierTechItems,
  GOOGLE_API_TIER_MAP,
  PRIVACY_SHIELD_TIER_MAP,
} from './architectureTechCatalog.ts';
import { HudSpotlightDeck, type HudSpotlightItem } from './HudSpotlightDeck.tsx';

class LiveDemoBoundary extends Component<ComponentProps<typeof SiteArchA2uiLiveDemo>> {
  state = { failed: false, retried: false, Demo: SiteArchA2uiLiveDemo };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => {
    this.setState({ failed: false, retried: true, Demo: lazy(() => import('./SiteArchA2uiLiveDemo.tsx')) });
  };

  render() {
    const { lang } = this.props;
    const { failed, Demo } = this.state;
    if (failed) {
      return (
        <div className="hud-card" role="alert">
          <p className="hud-body-copy">
            {lang === 'ko' ? '라이브 데모를 불러오지 못했어요.' : 'The live demo couldn’t load.'}
          </p>
          <button type="button" onClick={this.retry}>
            {lang === 'ko' ? '다시 시도' : 'Try again'}
          </button>
          {this.state.retried && (
            <button type="button" onClick={() => window.location.reload()}>
              {lang === 'ko' ? '새로고침' : 'Reload'}
            </button>
          )}
        </div>
      );
    }
    return (
      <Suspense
        fallback={
          <div className="hud-card" role="status">
            <p className="hud-body-copy">
              {lang === 'en' ? 'Loading live showcase…' : '라이브 쇼케이스를 준비하고 있어요…'}
            </p>
          </div>
        }
      >
        <Demo {...this.props} />
      </Suspense>
    );
  }
}

/* ==========================================================================
 * 1. STUDIO STAGE HUD (Fitting | App | Care)
 * ========================================================================== */

export interface StudioStageHudProps {
  readonly copy: SiteCopy;
  readonly lang: SiteLang;
  readonly interaction: StageInteractionState;
  readonly onUpdateInteraction: (patch: Partial<StageInteractionState>) => void;
}

export function StudioStageHud({
  copy,
  lang,
  interaction,
  onUpdateInteraction,
}: StudioStageHudProps) {
  const [atelierFeatId, setAtelierFeatId] = useState<string>(
    copy.capabilities.pillars.atelier.features[0].id
  );
  const [careFeatId, setCareFeatId] = useState<string>(
    copy.capabilities.pillars.intelligence.features[0].id
  );
  const localContext = useLiveLocalContext(lang);

  if (interaction.studioSubtab === 'atelier') {
    const pillar = copy.capabilities.pillars.atelier;
    const items: HudSpotlightItem[] = pillar.features.map((feat) => ({
      id: feat.id,
      icon: feat.icon,
      title: feat.label,
      body: <p className="hud-body-copy">{feat.detail}</p>,
    }));

    return (
      <div className="hud-stack">
        <HudSpotlightDeck
          items={items}
          activeId={atelierFeatId}
          onSelect={setAtelierFeatId}
          ariaLabel={pillar.title}
        />
      </div>
    );
  }

  if (interaction.studioSubtab === 'preview') {
    const activeScreen =
      copy.appPreview.screens.find((s) => s.id === interaction.studioPreviewScreen) ??
      copy.appPreview.screens[0];

    const screenItems: HudSpotlightItem[] = copy.appPreview.screens.map((screen) => {
      const compactMetrics =
        screen.id === 'outfits' ? screen.hudMetrics.slice(0, 1) : screen.hudMetrics.slice(0, 2);

      return {
        id: screen.id,
        icon: screen.icon,
        title: screen.title,
        body: (
          <div className="hud-spot-stack">
            <p className="hud-body-copy">{screen.caption}</p>
            <div className="hud-metric-chips">
              {screen.id === 'outfits' && (
                <>
                  <div className="hud-metric-chip is-emphasis">
                    <span className="hud-metric-chip-label">
                      {lang === 'ko' ? '현재 도시' : 'City'}
                    </span>
                    <strong className="hud-metric-chip-val">{localContext.placeLabel}</strong>
                  </div>
                  <div className="hud-metric-chip is-emphasis">
                    <span className="hud-metric-chip-label">
                      {lang === 'ko' ? '실시간 날씨' : 'Weather'}
                    </span>
                    <strong className="hud-metric-chip-val">{localContext.weatherLabel}</strong>
                  </div>
                </>
              )}
              {compactMetrics.map((metric) => (
                <div
                  key={`${screen.id}-${metric.label}`}
                  className={`hud-metric-chip ${metric.emphasis ? 'is-emphasis' : ''}`}
                >
                  <span className="hud-metric-chip-label">{metric.label}</span>
                  <strong className="hud-metric-chip-val">{metric.value}</strong>
                </div>
              ))}
            </div>

            {screen.id === 'outfits' && (
              <div className="hud-local-sync-row">
                <button
                  type="button"
                  className="hud-local-sync-btn"
                  disabled={localContext.isLoading}
                  onClick={() => {
                    triggerHaptic('selection');
                    localContext.requestCityWeather();
                  }}
                >
                  <CloudSun size={14} aria-hidden="true" />
                  <span>
                    {localContext.isLoading
                      ? lang === 'ko'
                        ? '도시 날씨 조회 중…'
                        : 'Checking weather…'
                      : localContext.status === 'city'
                        ? lang === 'ko'
                          ? '도시 날씨 새로고침'
                          : 'Refresh City Weather'
                        : lang === 'ko'
                          ? '현재 도시 날씨 조회'
                          : 'Check City Weather'}
                  </span>
                </button>
                {localContext.errorHint && (
                  <span className="hud-local-sync-hint" role="status">
                    {localContext.errorHint}
                  </span>
                )}
              </div>
            )}
          </div>
        ),
      };
    });

    return (
      <div className="hud-stack">
        <HudSpotlightDeck
          items={screenItems}
          activeId={activeScreen.id}
          onSelect={(id) => {
            const match = copy.appPreview.screens.find((s) => s.id === id);
            if (match) onUpdateInteraction({ studioPreviewScreen: match.id });
          }}
          ariaLabel={copy.appPreview.title}
        />
      </div>
    );
  }

  // Studio Subtab 3: Care
  const carePillar = copy.capabilities.pillars.intelligence;
  const careItems: HudSpotlightItem[] = carePillar.features.map((feat) => ({
    id: feat.id,
    icon: feat.icon,
    title: feat.label,
    body: <p className="hud-body-copy">{feat.detail}</p>,
  }));

  return (
    <div className="hud-stack">
      <div className="hud-grid-2">
        <div className="hud-card hud-kpi-card">
          <span className="hud-metric-chip-label">{copy.interactive.cpwLabel}</span>
          <div className="hud-kpi-val-row">
            <strong className="hud-kpi-big">{copy.interactive.cpwValue}</strong>
            <span className="hud-gold-badge">{copy.interactive.sampleBadge}</span>
          </div>
        </div>

        <div className="hud-card hud-kpi-card">
          <span className="hud-metric-chip-label">{copy.interactive.balanceLabel}</span>
          <div className="hud-kpi-val-row">
            <strong className="hud-kpi-big">{copy.interactive.balanceValue}</strong>
            <span className="hud-gold-badge">{copy.interactive.sampleBadge}</span>
          </div>
        </div>
      </div>

      <HudSpotlightDeck
        items={careItems}
        activeId={careFeatId}
        onSelect={setCareFeatId}
        ariaLabel={carePillar.title}
      />
    </div>
  );
}

const ARCH_PILLAR_ICONS: readonly SiteIconKey[] = [
  'imageMinus',
  'zap',
  'server',
  'box',
  'database',
  'checkCircle',
];

const ARCH_STACK_CARD_TO_PILLAR_INDEX: Readonly<Record<string, number>> = {
  runtime: 0,
  mobile: 1,
  backend: 2,
  three: 3,
  ai: 4,
  maps: 5,
};

const ARCH_PILLAR_INDEX_TO_STACK_CARD_ID: readonly string[] = [
  'runtime',
  'mobile',
  'backend',
  'three',
  'ai',
  'maps',
];

/* ==========================================================================
 * 2. ARCHITECTURE STAGE HUD (Blueprint | Google API | Metrics & Stack | Privacy)
 * ========================================================================== */

export interface ArchitectureStageHudProps {
  readonly copy: SiteCopy;
  readonly lang: SiteLang;
  readonly visualStyle: SiteVisualStyle;
  readonly interaction: StageInteractionState;
  readonly selectedPrivacyShield: SitePrivacyShield['id'];
  readonly onSelectPrivacyShield: (id: SitePrivacyShield['id']) => void;
  readonly onUpdateInteraction: (patch: Partial<StageInteractionState>) => void;
  readonly onOpenLiveStudio?: () => void;
}

export function ArchitectureStageHud({
  copy,
  lang,
  visualStyle,
  interaction,
  selectedPrivacyShield,
  onSelectPrivacyShield,
  onUpdateInteraction,
  onOpenLiveStudio,
}: ArchitectureStageHudProps) {
  const arch = copy.architecture;
  const [selectedNodeId, setSelectedNodeId] = useState<string>('core-vton');
  const [selectedTechId, setSelectedTechId] = useState<string | null>(null);
  const [splitPct, setSplitPct] = useState<number>(52);
  const [privacyInspectMode, setPrivacyInspectMode] = useState<'exploded' | 'parallax' | 'wipe'>(
    'exploded'
  );
  const metricsMode = interaction.architectureMetricsMode;

  const allBlueprintNodes = useMemo<readonly SiteBlueprintNode[]>(
    () => [...arch.tiers.flatMap((tier) => tier.nodes), ...arch.governance],
    [arch.tiers, arch.governance]
  );

  const govTierIndex = arch.tiers.length; // 6 -> 07 Governance
  const isGovActive = interaction.architectureTier === govTierIndex;
  const activeTier = arch.tiers[interaction.architectureTier] ?? arch.tiers[3];

  // Sync left 3D Tech Drawer blade clicks -> right HUD pillar / tech item selection
  useEffect(() => {
    const bladeIdx = interaction.architectureTechIndex;
    if (bladeIdx === null) {
      setSelectedTechId(null);
      return;
    }

    if (isGovActive) {
      const targetPillar = arch.governance[Math.min(bladeIdx, arch.governance.length - 1)];
      if (targetPillar) {
        setSelectedNodeId((prev) => (prev === targetPillar.id ? prev : targetPillar.id));
      }
      return;
    }

    const tierNodes = activeTier.nodes;
    if (tierNodes.length > 1) {
      setSelectedNodeId((prev) => {
        const currentIdx = tierNodes.findIndex((n) => n.id === prev);
        const currentBlade =
          currentIdx >= 0
            ? tierNodes.length === 2
              ? currentIdx === 0
                ? 0
                : bladeIdx >= 1
                  ? bladeIdx
                  : 1
              : Math.min(currentIdx, 2)
            : -1;
        if (currentBlade === bladeIdx) return prev;
        const mappedNode = tierNodes[Math.min(bladeIdx, tierNodes.length - 1)];
        return mappedNode ? mappedNode.id : prev;
      });
    }
  }, [
    isGovActive,
    interaction.architectureTechIndex,
    arch.governance,
    activeTier.nodes,
  ]);

  if (interaction.architectureSubtab === 'blueprint') {
    const vision = copy.vision;
    const isMvp = interaction.architectureMode === 'mvp';
    const modeKey = isMvp ? 'mvp' : 'prod';

    const resolveNodeForList = (nodes: readonly SiteBlueprintNode[]): SiteBlueprintNode => {
      const hit = nodes.find((n) => n.id === selectedNodeId);
      return hit ?? nodes[0] ?? allBlueprintNodes[0];
    };

    const resolveBladeIndexForTierNode = (
      nodes: readonly SiteBlueprintNode[],
      nodeId: string,
      techIdx: number
    ): number => {
      if (nodes.length <= 1) {
        return Math.min(techIdx, 2);
      }
      const nodeIdx = nodes.findIndex((n) => n.id === nodeId);
      if (nodeIdx < 0) return 0;
      if (nodes.length === 2) {
        return nodeIdx === 0 ? 0 : Math.min(1 + techIdx, 2);
      }
      return Math.min(nodeIdx, 2);
    };

    const renderUnifiedTierTechExpansion = (
      currentNode: SiteBlueprintNode,
      tierNodes: readonly SiteBlueprintNode[],
      tierKey: string
    ) => {
      const nodeIds = tierNodes.map((n) => n.id);
      const unifiedItems = getUnifiedTierTechItems(nodeIds, modeKey);
      if (unifiedItems.length === 0) return null;

      const activeTech =
        (selectedTechId ? unifiedItems.find((item) => item.id === selectedTechId) : null) ??
        (interaction.architectureTechIndex !== null && tierNodes.length <= 1
          ? unifiedItems[Math.min(interaction.architectureTechIndex, unifiedItems.length - 1)]
          : null);

      const hasMultipleNodes = tierNodes.length > 1;

      return (
        <div
          key={`tier-${tierKey}-${modeKey}`}
          className="hud-tech-expand-wrap"
          data-arch-tech-expand="true"
        >
          <div className="hud-tech-expand-head">
            <span className="hud-tech-expand-label">
              {lang === 'ko' ? '적용 기술 스택' : 'Technology Stack'}
            </span>
            <span className="hud-tech-expand-count">
              {activeTech
                ? activeTech.badge
                : lang === 'ko'
                  ? `${unifiedItems.length}개 통합`
                  : `${unifiedItems.length} Unified`}
            </span>
          </div>

          <div className={`hud-tech-detail-collapse ${activeTech ? 'is-open' : ''}`}>
            <div className="hud-tech-detail-collapse-inner">
              {activeTech && (
                <div className="hud-explain-stage hud-tech-detail-card">
                  <div className="hud-explain-meta">
                    <SiteIcon name={activeTech.icon} size={13} />
                    <strong className="hud-explain-title">{activeTech.name}</strong>
                    <span className="hud-explain-sep" aria-hidden="true">·</span>
                    <span className="hud-explain-accent">{activeTech.badge}</span>
                  </div>
                  <p className="hud-explain-copy">{getTechItemDescription(activeTech, lang)}</p>
                </div>
              )}
            </div>
          </div>

          <div className="hud-tech-icon-strip hud-tech-icon-strip--icons-only" role="list">
            {unifiedItems.map((tech, idx) => {
              const isFocused = activeTech?.id === tech.id;
              const isInActiveNode = !hasMultipleNodes || tech.nodeId === currentNode.id;
              const showNodeSep =
                hasMultipleNodes &&
                idx > 0 &&
                unifiedItems[idx - 1]?.nodeIndex !== tech.nodeIndex;

              return (
                <Fragment key={tech.id}>
                  {showNodeSep && (
                    <span className="hud-tech-pillar-sep" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    role="listitem"
                    aria-pressed={isFocused}
                    aria-expanded={isFocused}
                    aria-label={`${tech.name} (${tech.badge})`}
                    title={`${tech.name} · ${tech.badge}`}
                    style={{ '--tech-delay': `${idx * 36}ms` } as CSSProperties}
                    className={`hud-tech-icon-btn ${
                      isFocused
                        ? 'is-focused'
                        : isInActiveNode
                          ? 'is-pillar-active'
                          : 'is-pillar-muted'
                    }`}
                    onClick={() => {
                      triggerHaptic('selection');
                      const nextSelected = isFocused ? null : tech.id;
                      setSelectedNodeId(tech.nodeId);
                      setSelectedTechId(nextSelected);
                      onUpdateInteraction({
                        architectureTier: isGovActive ? govTierIndex : interaction.architectureTier,
                        architectureTechIndex: nextSelected
                          ? resolveBladeIndexForTierNode(tierNodes, tech.nodeId, tech.techIndexInNode)
                          : null,
                      });
                    }}
                  >
                    <SiteIcon name={tech.icon} size={18} />
                  </button>
                </Fragment>
              );
            })}
          </div>
        </div>
      );
    };

    const activeNodes = isGovActive ? arch.governance : activeTier.nodes;
    const currentNode = resolveNodeForList(activeNodes);
    const activeNum = isGovActive ? '07' : activeTier.num;
    const activeTitle = isGovActive ? arch.govLabel : activeTier.label;
    const specText = isMvp ? currentNode.devSpec : currentNode.prodSpec;

    const handlePickTier = (tierIdx: number) => {
      triggerHaptic('selection');
      setSelectedTechId(null);
      onUpdateInteraction({ architectureTier: tierIdx, architectureTechIndex: null });
      const firstNode =
        tierIdx === govTierIndex ? arch.governance[0] : arch.tiers[tierIdx]?.nodes[0];
      if (firstNode) setSelectedNodeId(firstNode.id);
    };

    const tierIndexEntries = [
      ...arch.tiers.map((tier, idx) => ({
        idx,
        num: tier.num,
        label: tier.label,
      })),
      {
        idx: govTierIndex,
        num: '07',
        label: arch.govLabel,
      },
    ];

    const technology = renderUnifiedTierTechExpansion(currentNode, activeNodes, activeNum);
    return (
      <div className="hud-stack">
        <div
          className="hud-tier-index-rail"
          role="tablist"
          aria-label={arch.blueprintTitle}
        >
          {tierIndexEntries.map((entry) => {
            const isSelected = interaction.architectureTier === entry.idx;
            return (
              <button
                key={entry.num}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={`${entry.num} ${entry.label}`}
                title={`${entry.num} ${entry.label}`}
                className={`hud-tier-index-btn ${isSelected ? 'is-active' : ''}`}
                onClick={() => handlePickTier(entry.idx)}
              >
                {entry.num}
              </button>
            );
          })}
        </div>

        <section
          className="hud-spot-card is-active hud-focused-tier-card"
          aria-label={`${activeNum} ${activeTitle}`}
        >
          <div className="hud-focused-tier-head">
            <span className="hud-mono-num">{activeNum}</span>
            <h3 className="hud-spot-title">{activeTitle}</h3>
          </div>

          <div className="hud-spot-body">
            <div className="hud-spot-stack">
              <p className="hud-explain-copy hud-tier-spec-explain">{specText}</p>
              <div className="hud-tier-nodes">
                {activeNodes.map((node, nodeIdx) => {
                  const isNodeSelected = currentNode.id === node.id;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      aria-pressed={isNodeSelected}
                      className={`hud-node-pill ${node.highlight ? 'is-core-node' : ''} ${
                        isNodeSelected ? 'is-active' : ''
                      }`}
                      onClick={() => {
                        triggerHaptic('selection');
                        setSelectedNodeId(node.id);
                        setSelectedTechId(null);
                        onUpdateInteraction({
                          architectureTier: isGovActive ? govTierIndex : interaction.architectureTier,
                          architectureTechIndex: activeNodes.length > 1 ? Math.min(nodeIdx, 2) : null,
                        });
                      }}
                    >
                      <SiteIcon name={node.icon} size={13} />
                      <span>{node.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
        {technology}
        <section className="hud-founder-hiring hud-arch-ai-team" aria-label={vision.aiTeamTitle}>
          <h3 className="hud-founder-hiring-title">{vision.aiTeamTitle}</h3>
          <p className="hud-founder-bio">{vision.aiTeamNote}</p>
          <ul>
            {vision.aiTeam.map((member) => (
              <li key={member.name}>
                <strong>{member.name} <span className="hud-ai-tag">AI</span></strong>
                <span>{member.line}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  if (interaction.architectureSubtab === 'metrics') {
    const stack = copy.stack;
    const focusedPillarIdx = Math.max(
      0,
      Math.min(stack.pillars3d.length - 1, interaction.specsFocusedIndex)
    );
    const activePillarId = `pillar-${focusedPillarIdx}`;
    const activeStackId =
      ARCH_PILLAR_INDEX_TO_STACK_CARD_ID[focusedPillarIdx] ?? stack.cards[0].id;

    const pillarItems: HudSpotlightItem[] = stack.pillars3d.map((pillar, idx) => {
      const pairedCard = stack.cards[idx];
      return {
        id: `pillar-${idx}`,
        icon: ARCH_PILLAR_ICONS[idx] ?? 'gauge',
        title: pillar.title,
        badge: pillar.value,
        badgeTone: 'gold',
        body: (
          <div className="hud-spot-stack">
            <p className="hud-body-copy">{pillar.detail}</p>
            {pairedCard && (
              <button
                type="button"
                className="hud-metrics-pair-btn"
                onClick={() => {
                  triggerHaptic('selection');
                  onUpdateInteraction({
                    specsFocusedIndex: idx,
                    architectureMetricsMode: 'stack',
                  });
                }}
              >
                <SiteIcon name={pairedCard.icon} size={13} />
                <span className="hud-metrics-pair-meta">
                  <strong>{pairedCard.metric}</strong>
                  <span aria-hidden="true">·</span>
                  <span>{pairedCard.title}</span>
                </span>
              </button>
            )}
          </div>
        ),
      };
    });

    const stackItems: HudSpotlightItem[] = stack.cards.map((card, idx) => {
      const pairedPillar = stack.pillars3d[idx];
      return {
        id: card.id,
        icon: card.icon,
        title: card.metric,
        badge: card.title,
        badgeTone: 'gold',
        body: (
          <div className="hud-spot-stack">
            <span className="hud-tier-binding-tag">{card.eyebrow}</span>
            <p className="hud-body-copy">{card.detail}</p>
            {pairedPillar && (
              <button
                type="button"
                className="hud-metrics-pair-btn"
                onClick={() => {
                  triggerHaptic('selection');
                  onUpdateInteraction({
                    specsFocusedIndex: idx,
                    architectureMetricsMode: 'kpi',
                  });
                }}
              >
                <SiteIcon name={ARCH_PILLAR_ICONS[idx] ?? 'gauge'} size={13} />
                <span className="hud-metrics-pair-meta">
                  <strong>{pairedPillar.value}</strong>
                  <span aria-hidden="true">·</span>
                  <span>{pairedPillar.title}</span>
                </span>
              </button>
            )}
          </div>
        ),
      };
    });

    return (
      <div className="hud-stack">
        <div
          className="hud-metrics-mode-rail"
          role="tablist"
          aria-label={copy.subtabs.archMetricsFull}
        >
          <button
            type="button"
            role="tab"
            aria-selected={metricsMode === 'kpi'}
            className={`hud-tier-index-btn ${metricsMode === 'kpi' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              onUpdateInteraction({ architectureMetricsMode: 'kpi' });
            }}
          >
            <span>{lang === 'ko' ? '6대 지표' : '6 Metrics'}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={metricsMode === 'stack'}
            className={`hud-tier-index-btn ${metricsMode === 'stack' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              onUpdateInteraction({ architectureMetricsMode: 'stack' });
            }}
          >
            <span>{lang === 'ko' ? '핵심 스택' : 'Core Stack'}</span>
          </button>
        </div>

        {metricsMode === 'kpi' ? (
          <>
            <HudSpotlightDeck
              items={pillarItems}
              activeId={activePillarId}
              onSelect={(id) => {
                const idx = Number(id.replace('pillar-', ''));
                if (Number.isFinite(idx) && idx >= 0 && idx < stack.pillars3d.length) {
                  onUpdateInteraction({ specsFocusedIndex: idx });
                }
              }}
              ariaLabel={stack.heading}
            />

            <div className="hud-arch-stack-strip" aria-label={copy.subtabs.benchMatrix}>
              {stack.cards.map((card, idx) => {
                const isSelected = focusedPillarIdx === idx;
                return (
                  <button
                    key={card.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`hud-arch-stack-chip ${isSelected ? 'is-active' : ''}`}
                    onClick={() => {
                      triggerHaptic('selection');
                      onUpdateInteraction({
                        specsFocusedIndex: idx,
                        architectureMetricsMode: 'stack',
                      });
                    }}
                  >
                    <SiteIcon name={card.icon} size={13} />
                    <span>{card.metric}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <HudSpotlightDeck
            items={stackItems}
            activeId={activeStackId}
            onSelect={(cardId) => {
              const pillar = ARCH_STACK_CARD_TO_PILLAR_INDEX[cardId];
              if (typeof pillar === 'number') {
                onUpdateInteraction({ specsFocusedIndex: pillar });
              }
            }}
            ariaLabel={copy.subtabs.benchMatrix}
          />
        )}
      </div>
    );
  }

  if (interaction.architectureSubtab === 'privacy') {
    const shieldItems: HudSpotlightItem[] = arch.privacyShields.map((shield) => {
      const binding = PRIVACY_SHIELD_TIER_MAP[shield.id];
      return {
        id: shield.id,
        icon: shield.icon,
        title: shield.shortLabel,
        badge: binding ? `${binding.tierNum} ${lang === 'ko' ? binding.labelKo.slice(3) : binding.labelEn.slice(3)}` : undefined,
        badgeTone: 'gold',
        body: (
          <div className="hud-spot-stack">
            <p className="hud-body-copy">{shield.devStatus}</p>
            <p className="hud-sub-meta">{shield.retention}</p>
          </div>
        ),
      };
    });

    return (
      <div className="hud-stack">
        <HudSpotlightDeck
          items={shieldItems}
          activeId={selectedPrivacyShield}
          onSelect={(id) => {
            const match = arch.privacyShields.find((s) => s.id === id);
            if (match) onSelectPrivacyShield(match.id);
          }}
          ariaLabel={arch.privacyHeading}
        />

        <div className="hud-card hud-compare-card">
          <div className="hud-privacy-mode-head">
            <span className="hud-privacy-mode-title">
              {lang === 'ko' ? '기기 내 배경 분리' : 'On-Device Cutout'}
            </span>
            <div
              className="hud-privacy-mode-tabs"
              role="group"
              aria-label={lang === 'ko' ? '배경 분리 보기 방식 전환' : 'Switch cutout view mode'}
            >
              <button
                type="button"
                className={`hud-privacy-mode-btn ${privacyInspectMode === 'exploded' ? 'is-active' : ''}`}
                aria-pressed={privacyInspectMode === 'exploded'}
                onClick={() => {
                  triggerHaptic('selection');
                  setPrivacyInspectMode('exploded');
                }}
              >
                <Box size={11} aria-hidden="true" />
                <span>{lang === 'ko' ? '3D 펼침' : '3D'}</span>
              </button>
              <button
                type="button"
                className={`hud-privacy-mode-btn ${privacyInspectMode === 'parallax' ? 'is-active' : ''}`}
                aria-pressed={privacyInspectMode === 'parallax'}
                onClick={() => {
                  triggerHaptic('selection');
                  setPrivacyInspectMode('parallax');
                }}
              >
                <Layers size={11} aria-hidden="true" />
                <span>2.5D</span>
              </button>
              <button
                type="button"
                className={`hud-privacy-mode-btn ${privacyInspectMode === 'wipe' ? 'is-active' : ''}`}
                aria-pressed={privacyInspectMode === 'wipe'}
                onClick={() => {
                  triggerHaptic('selection');
                  setPrivacyInspectMode('wipe');
                }}
              >
                <SlidersHorizontal size={11} aria-hidden="true" />
                <span>{lang === 'ko' ? '전후 비교' : 'Compare'}</span>
              </button>
            </div>
          </div>

          {privacyInspectMode === 'wipe' ? (
            <div className="site-compare-viewport hud-compare-viewport" data-no-marble="true">
              <div className="site-compare-layer site-compare-after">
                <img
                  src={STUDIO_GARMENT_ASSETS.trenchWebp}
                  alt="Alpha-matted WebP garment cutout"
                  width={480}
                  height={640}
                  decoding="async"
                />
                <span className="site-compare-chip site-compare-chip--right">
                  {copy.interactive.afterLabel}
                </span>
              </div>

              <div
                className="site-compare-layer site-compare-before"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <img
                  src={STUDIO_GARMENT_ASSETS.trenchOriginalJpg}
                  alt="Original garment photograph before background removal"
                  width={480}
                  height={640}
                  decoding="async"
                />
                <span className="site-compare-chip site-compare-chip--left">
                  {copy.interactive.beforeLabel}
                </span>
              </div>

              <div className="site-compare-divider" style={{ left: `${splitPct}%` }} aria-hidden="true">
                <span className="site-compare-knob">
                  <SlidersHorizontal size={13} />
                </span>
              </div>

              <input
                type="range"
                min={12}
                max={88}
                value={splitPct}
                onChange={(e) => setSplitPct(Number(e.target.value))}
                aria-label={copy.interactive.sliderHint}
                className="site-compare-range"
              />
            </div>
          ) : (
            <NanoBananaParallaxViewport
              scene={getParallaxScene('privacy-cutout')}
              lang={lang}
              visualStyle={visualStyle}
              variant="privacy"
              viewMode={privacyInspectMode}
              onViewModeChange={(next) => setPrivacyInspectMode(next)}
              hideModeToggle
            />
          )}

          <div className="hud-compare-meta">
            <span className="hud-mono-val">{copy.interactive.ingestionMeta}</span>
          </div>
        </div>
      </div>
    );
  }

  if (interaction.architectureSubtab === 'live-demo') {
    return (
      <div className="hud-stack">
        <LiveDemoBoundary
          lang={lang}
          onUpdateInteraction={onUpdateInteraction}
          onOpenLiveStudio={onOpenLiveStudio}
        />
      </div>
    );
  }

  // Architecture Subtab 3: Maps / API
  const activeApi = arch.mapsNodes[interaction.googleApiIndex] ?? arch.mapsNodes[0];
  const apiItems: HudSpotlightItem[] = arch.mapsNodes.map((node) => {
    const binding = GOOGLE_API_TIER_MAP[node.id];
    const tierTag = binding ? (lang === 'ko' ? binding.labelKo : binding.labelEn) : '';
    return {
      id: node.id,
      icon: node.icon,
      title: node.apiName,
      badge: node.statusLabel,
      badgeTone: node.status === 'live' ? 'live' : 'todo',
      body: (
        <div className="hud-spot-stack">
          {tierTag && <span className="hud-tier-binding-tag">{tierTag}</span>}
          <p className="hud-body-copy">{node.detail}</p>

          {node.id === 'streetview' && node.coordinates && (
            <div className="hud-media-banner">
              <img
                src={resolveVisualAssetSrc('/assets/journey/clay-cut-03-v1.webp', visualStyle)}
                alt={node.theaterHeadline}
                width={960}
                height={720}
                decoding="async"
                className="hud-banner-img"
              />
              <span className="hud-banner-chip">{node.coordinates}</span>
            </div>
          )}

          {node.id === 'places' && node.nearbyCareSpots && (
            <div className="hud-pill-grid hud-pill-grid--3">
              {node.nearbyCareSpots.map((spot) => (
                <div key={spot.label} className="hud-metric-chip is-emphasis">
                  <span className="hud-metric-chip-label">{spot.label}</span>
                  <strong className="hud-metric-chip-val">{spot.distance}</strong>
                </div>
              ))}
            </div>
          )}

          {node.id === 'calendar' && (
            <div className="hud-media-banner">
              <img
                src={resolveVisualAssetSrc('/assets/journey/clay-cut-04-v1.webp', visualStyle)}
                alt={node.theaterHeadline}
                width={960}
                height={720}
                decoding="async"
                className="hud-banner-img"
              />
            </div>
          )}
        </div>
      ),
    };
  });

  return (
    <div className="hud-stack">
      <HudSpotlightDeck
        items={apiItems}
        activeId={activeApi.id}
        onSelect={(id) => {
          const nextIdx = arch.mapsNodes.findIndex((n) => n.id === id);
          if (nextIdx >= 0) onUpdateInteraction({ googleApiIndex: nextIdx });
        }}
        ariaLabel={arch.mapsHeading}
      />
    </div>
  );
}
