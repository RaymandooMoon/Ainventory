/**
 * src/components/shopping/StoreQuickCheckA2uiAccordion.tsx
 * ---------------------------------------------------------------------------
 * Wave 3 Track 3A — Variant B Editorial Maison Story Report add-on for
 * StoreQuickCheckModal (`UPM-CLOSET-04`):
 *   - 2-cell or 3-cell tabular KPI bar (`10회 예상 CPW`, `패스 시 절약 / 호환 보유 옷`, optional awarded XP)
 *   - Shared closet partner couple-look insight callout (`partnerInsight`)
 *   - Collapsible Decision Accordion embedding `<A2uiSurfaceRenderer />` (₩0 LLM cost)
 *     synchronized live with selectedPairingIdx and skip-decision confirmation status
 */

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Users } from 'lucide-react';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../../a2ui/A2uiSurfaceRenderer.tsx';
import { canInvokeAtelierFunction } from '../../a2ui/a2uiCatalogSpec.ts';
import type { A2uiAgentToRendererMessage } from '../../a2ui/a2uiTypes.ts';
import type { A2uiActionEvent, A2uiActionResult } from '../../a2ui/AtelierCatalog.tsx';
import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import { buildStoreQuickCheckA2uiMessages } from '../../services/a2uiDecisionSurfaces.ts';
import { formatKRW } from '../../utils/api.ts';
import { tx } from '../../utils/i18n.ts';
import '../../styles/a2uiEditorialDecision.css';

export interface StoreQuickCheckA2uiAccordionProps {
  readonly checkId?: number | null;
  readonly serverMessages?: ReadonlyArray<A2uiAgentToRendererMessage>;
  readonly candidateName: string;
  readonly category: string;
  readonly subcategory: string;
  readonly colorName: string;
  readonly colorHex: string;
  readonly price: number;
  readonly verdict: string;
  readonly similarCount: number;
  readonly maxSimilarity: number;
  readonly compatibleCount?: number;
  readonly estimatedCpw10Wears?: number | null;
  readonly partnerInsight?: string | null;
  readonly similarItems: ReadonlyArray<{
    readonly id: number;
    readonly name: string;
    readonly wear_count?: number;
    readonly similarity?: number;
  }>;
  readonly selectedPairingIdx?: number;
  readonly selectedPairingLabel?: string;
  readonly selectedPairingGarmentIds?: ReadonlyArray<number>;
  readonly decisionPassed?: boolean;
  readonly awardedXp?: number | null;
  readonly garments: ReadonlyArray<GarmentRecord>;
  readonly lang: 'ko' | 'en';
  readonly busy?: boolean;
  readonly onSkipDecision: () => Promise<boolean> | boolean;
  readonly onTrySelectedPairing?: () => void;
  readonly onHighlightSimilarGarment?: (garmentId: number) => void;
}

function normalizeAwardedXp(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

function isXpBonusMetric(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const rec = entry as Record<string, unknown>;
  const label = typeof rec.label === 'string' ? rec.label : '';
  const value = typeof rec.value === 'string' ? rec.value : '';
  return (
    /\bXP\b/i.test(value) ||
    label === '절약 보너스' ||
    label === '패스 보너스' ||
    label === 'Skip Bonus'
  );
}

function stripUnverifiedXpMetrics(
  messages: ReadonlyArray<A2uiAgentToRendererMessage>
): A2uiAgentToRendererMessage[] {
  return messages.map((msg) => {
    if (!('createSurface' in msg) || !msg.createSurface?.dataModel) return msg;
    const rawMetrics = msg.createSurface.dataModel.metrics;
    if (!Array.isArray(rawMetrics)) return msg;
    const filtered = rawMetrics.filter((entry) => !isXpBonusMetric(entry));
    if (filtered.length === rawMetrics.length) return msg;
    return {
      ...msg,
      createSurface: {
        ...msg.createSurface,
        dataModel: {
          ...msg.createSurface.dataModel,
          metrics: filtered,
        },
      },
    };
  });
}

export default function StoreQuickCheckA2uiAccordion({
  checkId = null,
  serverMessages,
  candidateName,
  category,
  subcategory,
  colorName,
  colorHex,
  price,
  verdict,
  similarCount,
  maxSimilarity,
  compatibleCount = 0,
  estimatedCpw10Wears = null,
  partnerInsight = null,
  similarItems,
  selectedPairingIdx = 0,
  selectedPairingLabel,
  selectedPairingGarmentIds = [],
  decisionPassed = false,
  awardedXp = null,
  garments,
  lang,
  busy = false,
  onSkipDecision,
  onTrySelectedPairing,
  onHighlightSimilarGarment,
}: StoreQuickCheckA2uiAccordionProps) {
  const [drawerOpen, setDrawerOpen] = useState(true);
  const verdictLower = String(verdict || 'consider').toLowerCase();
  const isUnknownVerdict = verdictLower === 'unknown';
  const verifiedAwardedXp = isUnknownVerdict ? null : normalizeAwardedXp(awardedXp);
  const isBuyFresh =
    !isUnknownVerdict && (verdictLower === 'buy' || (similarCount === 0 && maxSimilarity < 40));
  const cpw10 =
    estimatedCpw10Wears !== null && estimatedCpw10Wears !== undefined
      ? Math.max(0, Math.round(Number(estimatedCpw10Wears) || 0))
      : price > 0
        ? Math.round(price / 10)
        : 0;

  const garmentMap = useMemo(() => {
    const map = new Map<number, AuthorizedGarmentLookup>();
    for (const g of garments) {
      const id = Number(g.id);
      if (Number.isSafeInteger(id) && id > 0) {
        map.set(id, {
          id,
          name: g.name,
          brand: g.brand,
          category: g.category,
          image_url: g.image_url,
          wear_count: g.wear_count,
        });
      }
    }
    return map;
  }, [garments]);

  const surfaceMessages = useMemo<A2uiAgentToRendererMessage[]>(() => {
    // Use server-emitted surface on initial pairing when not yet skipped, stripping any
    // unverified XP bonus metric until the server confirms XP was awarded for this check.
    if (
      !isUnknownVerdict &&
      selectedPairingIdx === 0 &&
      !decisionPassed &&
      verifiedAwardedXp === null &&
      Array.isArray(serverMessages) &&
      serverMessages.length > 0
    ) {
      return stripUnverifiedXpMetrics(serverMessages);
    }
    return buildStoreQuickCheckA2uiMessages({
      checkId,
      candidateName,
      category,
      subcategory,
      colorName,
      colorHex,
      price,
      verdict,
      similarCount,
      maxSimilarity,
      compatibleCount,
      estimatedCpw10Wears: cpw10,
      partnerInsight,
      similarItems,
      selectedPairingLabel,
      selectedPairingGarmentIds,
      passed: decisionPassed,
      awardedXp: verifiedAwardedXp,
      lang,
    });
  }, [
    serverMessages,
    isUnknownVerdict,
    selectedPairingIdx,
    decisionPassed,
    verifiedAwardedXp,
    checkId,
    candidateName,
    category,
    subcategory,
    colorName,
    colorHex,
    price,
    verdict,
    similarCount,
    maxSimilarity,
    compatibleCount,
    cpw10,
    partnerInsight,
    similarItems,
    selectedPairingLabel,
    selectedPairingGarmentIds,
    lang,
  ]);

  const handleSurfaceAction = async (event: A2uiActionEvent): Promise<A2uiActionResult | void> => {
    const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
    if (!gate.ok) return { ok: false };

    if (event.name === 'recordShoppingDecision') {
      const ok = await onSkipDecision();
      return { ok: Boolean(ok) };
    }
    if (event.name === 'equipOutfitInStudio' || event.name === 'previewStoreCandidate') {
      onTrySelectedPairing?.();
      return { ok: true };
    }
    if (event.name === 'openGarmentDetail') {
      const gid = Number(event.payload?.garmentId || 0);
      if (Number.isSafeInteger(gid) && gid > 0 && garmentMap.has(gid)) {
        onHighlightSimilarGarment?.(gid);
      }
      return { ok: true };
    }
    return { ok: false };
  };

  return (
    <div className="editorial-showcase-caption" data-store-check-editorial-brief="true">
      {/* Variant B Tabular Stat Bar */}
      <div
        className="editorial-stat-bar"
        data-store-check-kpi-strip="true"
        style={
          verifiedAwardedXp === null
            ? { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }
            : undefined
        }
      >
        <div className="editorial-stat-cell">
          <span className="editorial-stat-label">
            {tx(lang, '10회 예상 CPW', '10-Wear CPW')}
          </span>
          <span className="editorial-stat-value">
            {cpw10 > 0 ? formatKRW(cpw10) : tx(lang, '가격 미입력', 'Add Price')}
          </span>
        </div>
        <div className="editorial-stat-cell">
          <span className="editorial-stat-label">
            {isUnknownVerdict
              ? tx(lang, '비교 상태', 'Comparison')
              : isBuyFresh
                ? tx(lang, '호환 보유 옷', 'Closet Matches')
                : tx(lang, '패스 시 절약', 'Skip Savings')}
          </span>
          <span className={isUnknownVerdict ? 'editorial-stat-value' : 'editorial-stat-value is-positive'}>
            {isUnknownVerdict
              ? tx(lang, '비교하지 못함', 'Not compared')
              : isBuyFresh
                ? tx(lang, `${compatibleCount}벌`, `${compatibleCount} pcs`)
                : price > 0
                  ? formatKRW(price)
                  : tx(lang, '중복 방지', 'Saved')}
          </span>
        </div>
        {verifiedAwardedXp !== null ? (
          <div className="editorial-stat-cell" data-store-check-xp-cell="true">
            <span className="editorial-stat-label">
              {tx(lang, '패스 보너스', 'Skip Bonus')}
            </span>
            <span className="editorial-stat-value">{`+${verifiedAwardedXp} XP`}</span>
          </div>
        ) : null}
      </div>

      {/* Partner Shared Closet Insight Banner */}
      {partnerInsight ? (
        <div className="editorial-notice-callout" data-store-check-partner-insight="true">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Users size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>{partnerInsight}</span>
          </span>
        </div>
      ) : null}

      {/* Variant B Collapsible Decision Accordion Stack */}
      <div className="editorial-accordion-stack">
        <div className="editorial-accordion-item">
          <button
            type="button"
            className="editorial-accordion-trigger"
            aria-expanded={drawerOpen}
            data-store-check-accordion-toggle="true"
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            <span className="editorial-accordion-title">
              {tx(lang, '구매 전 체크 & 비교 리포트', 'Pre-Purchase Checklist & Brief')}
            </span>
            {drawerOpen ? (
              <ChevronUp size={18} aria-hidden="true" />
            ) : (
              <ChevronDown size={18} aria-hidden="true" />
            )}
          </button>
          {drawerOpen ? (
            <div className="editorial-accordion-body">
              <A2uiSurfaceRenderer
                messages={surfaceMessages}
                garmentMap={garmentMap}
                lang={lang}
                busy={busy}
                onAction={handleSurfaceAction}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
