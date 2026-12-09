/**
 * src/site/hud/SiteArchA2uiLiveDemo.tsx
 * ---------------------------------------------------------------------------
 * Wave 4 Track 4B — Variant B (Editorial Maison Stage Director & Showcase Card,
 * Stitch Screen `1f0bf08ad2084a4287e48becd4d6ffc9`).
 *
 * Lazy-loaded inside `StudioArchitectureHud.tsx` when user opens the
 * `02 Architecture -> Live Demo` subtab so initial Hero FCP/LCP incurs 0 KB.
 * Runs 100% locally with deterministic data (₩0 LLM cost, 0ms edge latency).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import A2uiSurfaceRenderer from '../../a2ui/A2uiSurfaceRenderer.tsx';
import { canInvokeAtelierFunction } from '../../a2ui/a2uiCatalogSpec.ts';
import type { A2uiActionEvent, A2uiActionResult } from '../../a2ui/AtelierCatalog.tsx';
import type { StageInteractionState } from '../../three/ainvtryStageDirector.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import type { SiteLang } from '../siteContent.ts';
import {
  SITE_ARCH_DEMO_PRESETS,
  SITE_DEMO_GARMENTS,
  buildSiteArchDemoA2uiMessages,
  createSiteDemoAuthorizedGarmentMap,
  getSiteArchDemoPreset,
  type SiteArchDemoPresetId,
} from './siteA2uiDemoPresets.ts';
import './SiteArchA2uiLiveDemo.css';

const ALLOWED_SITE_DEMO_ACTIONS = new Set([
  'equipOutfitInStudio',
  'recordShoppingDecision',
  'openGarmentDetail',
]);

export interface SiteArchA2uiLiveDemoProps {
  readonly lang: SiteLang;
  readonly onUpdateInteraction: (patch: Partial<StageInteractionState>) => void;
  readonly onOpenLiveStudio?: () => void;
}

export default function SiteArchA2uiLiveDemo({
  lang,
  onUpdateInteraction,
  onOpenLiveStudio,
}: SiteArchA2uiLiveDemoProps) {
  const isEn = lang === 'en';
  const [presetId, setPresetId] = useState<SiteArchDemoPresetId>('rainy_commute');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const didMountSyncRef = useRef(false);

  const preset = useMemo(() => getSiteArchDemoPreset(presetId), [presetId]);
  const authorizedGarments = useMemo(() => createSiteDemoAuthorizedGarmentMap(lang), [lang]);
  const surfaceMessages = useMemo(
    () => buildSiteArchDemoA2uiMessages(presetId, lang),
    [presetId, lang]
  );
  const previewGarments = useMemo(
    () =>
      preset.previewGarmentIds
        .map((id) => SITE_DEMO_GARMENTS.find((g) => g.id === id))
        .filter((g): g is NonNullable<typeof g> => Boolean(g)),
    [preset.previewGarmentIds]
  );

  // Snap the left 3D tower to default Tier 04 + Rain once on mount when entering Live Demo
  useEffect(() => {
    if (didMountSyncRef.current) return;
    didMountSyncRef.current = true;
    const initial = getSiteArchDemoPreset('rainy_commute');
    onUpdateInteraction({
      architectureTier: initial.tierIndex,
      architectureTechIndex: 0,
      weatherMood: initial.weatherMood,
    });
  }, [onUpdateInteraction]);

  const syncStageForPreset = (targetPresetId: SiteArchDemoPresetId) => {
    const target = getSiteArchDemoPreset(targetPresetId);
    onUpdateInteraction({
      architectureTier: target.tierIndex,
      architectureTechIndex: 0,
      weatherMood: target.weatherMood,
    });
  };

  const handleSelectPreset = (nextId: SiteArchDemoPresetId) => {
    triggerHaptic('selection');
    setPresetId(nextId);
    setSyncMessage(null);
    syncStageForPreset(nextId);
  };

  const handleSurfaceAction = (event: A2uiActionEvent): A2uiActionResult => {
    if (!ALLOWED_SITE_DEMO_ACTIONS.has(event.name)) {
      return { ok: false };
    }
    const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
    if (!gate.ok) return { ok: false };
    triggerHaptic('selection');
    if (event.name === 'equipOutfitInStudio') {
      if (onOpenLiveStudio) {
        onOpenLiveStudio();
      } else if (typeof window !== 'undefined') {
        window.location.assign('/app');
      }
      return { ok: true };
    }
    if (event.name === 'recordShoppingDecision') {
      setSyncMessage(
        isEn
          ? 'Skip preview applied locally (+35 XP · 0 server calls).'
          : '패스 기록을 화면에 반영했어요 (+35 XP · 서버 호출 0회).'
      );
      return { ok: true };
    }
    if (event.name === 'openGarmentDetail') {
      const gid = Number(event.payload?.garmentId ?? 0);
      const matched = SITE_DEMO_GARMENTS.find((g) => g.id === gid);
      syncStageForPreset(presetId);
      setSyncMessage(
        matched
          ? isEn
            ? `Matched in closet: ${matched.nameEn}`
            : `내 옷장 대조 확인: ${matched.nameKo}`
          : isEn
            ? 'Checked against your closet.'
            : '내 옷장 대조를 확인했어요.'
      );
      return { ok: true };
    }
    return { ok: false };
  };

  // Avoid stacking duplicate garment packshots above AtelierOutfitCard on rainy_commute
  const showTopThumbStrip = presetId !== 'rainy_commute';

  return (
    <div className="site-a2ui-demo" data-site-a2ui-live-demo="true">
      {/* Variant B Editorial Header Block */}
      <header className="site-a2ui-header">
        <span className="site-a2ui-kicker">LIVE ARCHITECTURE SHOWCASE</span>
        <h3 className="site-a2ui-headline">
          {isEn ? 'Declarative UI · Live 3D Stage Sync' : '선언형 UI · 3D 무대 실시간 연동'}
        </h3>
        <p className="site-a2ui-subtitle">
          {isEn
            ? 'Wardrobe cards rendered in 0ms with zero remote code execution'
            : '원격 코드 없이 0ms 만에 바로 열리는 옷장 카드'}
        </p>
      </header>

      {/* Scenario Switcher Rail + Live 3D Tier Sync Pill */}
      <div
        className="site-a2ui-rail"
        role="group"
        aria-label={isEn ? 'Live demo scenarios' : '라이브 데모 시나리오'}
      >
        {SITE_ARCH_DEMO_PRESETS.map((item) => {
          const active = item.id === presetId;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              data-site-a2ui-preset={item.id}
              className={`site-a2ui-preset-pill ${active ? 'is-active' : ''}`}
              onClick={() => handleSelectPreset(item.id)}
            >
              {isEn ? item.chipEn : item.chipKo}
            </button>
          );
        })}
        <span className="site-a2ui-tier-badge" data-site-a2ui-tier-badge="true">
          <span className="site-a2ui-tier-dot" aria-hidden="true" />
          <span>{isEn ? preset.tierBadgeEn : preset.tierBadgeKo}</span>
        </span>
      </div>

      {/* Hero Editorial Decision Card */}
      <article className="site-a2ui-showcase-card" data-site-a2ui-showcase-card="true">
        {showTopThumbStrip ? (
          <div className="site-a2ui-thumb-strip" aria-label={isEn ? 'Studio garment previews' : '스튜디오 의류 미리보기'}>
            {previewGarments.map((garment) => (
              <div key={garment.id} className="site-a2ui-thumb-cell">
                <img
                  src={garment.image_url}
                  alt={isEn ? garment.nameEn : garment.nameKo}
                  width={160}
                  height={160}
                  loading="eager"
                  decoding="async"
                />
              </div>
            ))}
          </div>
        ) : null}

        <div className="site-a2ui-card-head">
          <h4 className="site-a2ui-card-title">
            {isEn ? preset.cardTitleEn : preset.cardTitleKo}
          </h4>
          <span className="site-a2ui-match-pill">
            {isEn ? preset.matchBadgeEn : preset.matchBadgeKo}
          </span>
        </div>

        <p className="site-a2ui-card-caption">
          {isEn ? preset.captionEn : preset.captionKo}
        </p>

        {/* 3-Cell Tabular Metric Bar */}
        <div className="site-a2ui-stat-bar" data-site-a2ui-stat-bar="true">
          {preset.metrics.map((m) => (
            <div key={m.labelEn} className="site-a2ui-stat-cell">
              <span className="site-a2ui-stat-label">{isEn ? m.labelEn : m.labelKo}</span>
              <strong className="site-a2ui-stat-val">{isEn ? m.valueEn : m.valueKo}</strong>
            </div>
          ))}
        </div>

        {/* Live Declarative Surface Renderer (₩0 deterministic local surface) */}
        <div className="site-a2ui-live-surface-wrap">
          <A2uiSurfaceRenderer
            messages={surfaceMessages}
            garmentMap={authorizedGarments}
            lang={isEn ? 'en' : 'ko'}
            onAction={handleSurfaceAction}
          />
        </div>

        {syncMessage ? (
          <p className="site-a2ui-sync-feedback" role="status" data-site-a2ui-sync-status="true">
            {syncMessage}
          </p>
        ) : null}
      </article>
    </div>
  );
}
