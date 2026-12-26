import { Component, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { tx } from '../../utils/i18n.ts';
import {
  SYNTHESIS_STACK_REQUIRED,
  type GachaRollOutcome,
  type GuaranteedPrismTier,
} from '../../utils/stageBackgroundCatalog.ts';

const OVERLAY_STYLE: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 9999,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '20px',
  background: 'rgba(10, 10, 12, 0.78)',
  backdropFilter: 'blur(12px)',
  WebkitBackdropFilter: 'blur(12px)',
};

const CARD_STYLE: CSSProperties = {
  width: '100%',
  maxWidth: '420px',
  borderRadius: '20px',
  padding: '24px',
  background: 'var(--bg-surface, #161618)',
  color: 'var(--ink-primary, #f5f5f7)',
  border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.12))',
  display: 'flex',
  flexDirection: 'column',
  gap: '16px',
};

const ACTION_ROW_STYLE: CSSProperties = {
  display: 'flex',
  gap: '10px',
  flexWrap: 'wrap',
};

const BUTTON_STYLE: CSSProperties = {
  flex: '1 1 140px',
  minHeight: '44px',
};

const BATCH_LIST_STYLE: CSSProperties = {
  maxHeight: '180px',
  overflowY: 'auto',
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
};

export function GachaPortalLoadingBackdrop({
  lang = 'ko',
  onClose,
}: {
  lang?: string;
  onClose?: () => void;
}) {
  const node = (
    <div
      style={OVERLAY_STYLE}
      role="status"
      aria-live="polite"
      data-gacha-portal-loading="true"
    >
      <div style={{ ...CARD_STYLE, maxWidth: '280px', textAlign: 'center', padding: '18px 20px' }}>
        <strong style={{ fontSize: '14px', fontWeight: 600 }}>
          {tx(lang, '결과를 불러오는 중입니다', 'Loading reveal')}
        </strong>
        {onClose ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ minHeight: '44px' }}
            onClick={onClose}
          >
            {tx(lang, '닫기', 'Close')}
          </button>
        ) : null}
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}

export interface GachaPortalFallbackProps {
  lang?: string;
  outcome: GachaRollOutcome;
  batchResults?: readonly GachaRollOutcome[] | null;
  craftedPrismsSummary?: Record<GuaranteedPrismTier, number> | null;
  onEquipBackground: (backgroundId: string) => void;
  onKeepInVault: () => void;
}

function formatFallbackOutcomeMeta(
  entry: GachaRollOutcome,
  lang: string,
  compact = false
): string {
  if (entry.craftedPrismTier !== null) {
    return compact
      ? tx(
          lang,
          `${SYNTHESIS_STACK_REQUIRED}/${SYNTHESIS_STACK_REQUIRED} · ${entry.craftedPrismTier} 프리즘 생성`,
          `${SYNTHESIS_STACK_REQUIRED}/${SYNTHESIS_STACK_REQUIRED} · ${entry.craftedPrismTier} Prism`
        )
      : tx(
          lang,
          `${SYNTHESIS_STACK_REQUIRED}/${SYNTHESIS_STACK_REQUIRED} · ${entry.craftedPrismTier}등급 프리즘 생성`,
          `${SYNTHESIS_STACK_REQUIRED}/${SYNTHESIS_STACK_REQUIRED} · ${entry.craftedPrismTier}-Tier Prism Crafted`
        );
  }
  if (entry.isNewUnlock) {
    return compact ? tx(lang, '신규', 'New') : tx(lang, '신규 획득', 'New');
  }
  return compact
    ? tx(lang, `${entry.newStackCount}개`, `×${entry.newStackCount}`)
    : tx(lang, `중복 ${entry.newStackCount}개`, `${entry.newStackCount} owned`);
}

function summarizeCraftedPrisms(
  summary: Record<GuaranteedPrismTier, number> | null | undefined,
  lang: string
): string | null {
  if (!summary) return null;
  const parts: string[] = [];
  for (const tier of ['S', 'A', 'B'] as const) {
    const count = Number(summary[tier] || 0);
    if (count > 0) parts.push(`${tier} ×${count}`);
  }
  if (parts.length === 0) return null;
  return tx(
    lang,
    `확정 프리즘 생성: ${parts.join(', ')}`,
    `Crafted Prisms: ${parts.join(', ')}`
  );
}

export function GachaPortalFallbackCard({
  lang = 'ko',
  outcome,
  batchResults = null,
  craftedPrismsSummary = null,
  onEquipBackground,
  onKeepInVault,
}: GachaPortalFallbackProps) {
  const bg = outcome.background;
  const bgTitle = lang === 'ko' ? bg.nameKo : bg.nameEn;
  const prismLine = summarizeCraftedPrisms(craftedPrismsSummary, lang);

  const node = (
    <div
      style={OVERLAY_STYLE}
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '배경 획득 결과', 'Backdrop Result')}
      data-gacha-portal-fallback="true"
    >
      <div style={CARD_STYLE}>
        <div>
          <strong style={{ fontSize: '18px', display: 'block', marginBottom: '6px' }}>
            {tx(lang, '배경 획득 결과', 'Backdrop Result')}
          </strong>
          <p style={{ margin: 0, fontSize: '13px', opacity: 0.78, lineHeight: 1.5 }}>
            {tx(
              lang,
              '화면 연출을 불러오지 못해 결과를 바로 보여드립니다.',
              'Showing your result directly because the visual sequence could not load.'
            )}
          </p>
        </div>

        <div
          className="tabular-nums"
          style={{
            padding: '14px',
            borderRadius: '12px',
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.1))',
          }}
        >
          <div style={{ fontSize: '12px', opacity: 0.72, marginBottom: '4px' }}>
            {bg.tier} · {formatFallbackOutcomeMeta(outcome, lang)}
          </div>
          <strong style={{ fontSize: '16px' }}>{bgTitle}</strong>
          {prismLine ? (
            <div style={{ fontSize: '12px', marginTop: '6px', opacity: 0.85 }}>{prismLine}</div>
          ) : null}
        </div>

        {batchResults && batchResults.length > 1 ? (
          <div>
            <div style={{ fontSize: '12px', opacity: 0.72, marginBottom: '6px' }}>
              {tx(lang, `${batchResults.length}회 획득 목록`, `${batchResults.length} Results`)}
            </div>
            <ul style={BATCH_LIST_STYLE} className="tabular-nums">
              {batchResults.map((item, idx) => (
                <li
                  key={`${item.background.id}-${idx}`}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '8px',
                    fontSize: '13px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.04)',
                  }}
                >
                  <span>
                    {item.background.tier} ·{' '}
                    {lang === 'ko' ? item.background.nameKo : item.background.nameEn}
                  </span>
                  <span style={{ opacity: 0.72 }}>
                    {formatFallbackOutcomeMeta(item, lang, true)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div style={ACTION_ROW_STYLE}>
          <button
            type="button"
            className="btn btn-primary"
            style={BUTTON_STYLE}
            data-gacha-fallback-equip="true"
            onClick={() => onEquipBackground(bg.id)}
          >
            {tx(lang, '배경 적용', 'Apply Backdrop')}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={BUTTON_STYLE}
            data-gacha-fallback-keep="true"
            onClick={onKeepInVault}
          >
            {tx(lang, '보관함에 담기', 'Keep in Vault')}
          </button>
        </div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}

interface PortalBoundaryProps extends GachaPortalFallbackProps {
  children: ReactNode;
}

interface PortalBoundaryState {
  failed: boolean;
}

export class GachaPortalErrorBoundary extends Component<
  PortalBoundaryProps,
  PortalBoundaryState
> {
  state: PortalBoundaryState = { failed: false };

  static getDerivedStateFromError(): PortalBoundaryState {
    return { failed: true };
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <GachaPortalFallbackCard
          lang={this.props.lang}
          outcome={this.props.outcome}
          batchResults={this.props.batchResults}
          craftedPrismsSummary={this.props.craftedPrismsSummary}
          onEquipBackground={this.props.onEquipBackground}
          onKeepInVault={this.props.onKeepInVault}
        />
      );
    }
    return this.props.children;
  }
}

interface StageBoundaryProps {
  children: ReactNode;
  fallback: ReactNode;
}

interface StageBoundaryState {
  failed: boolean;
}

export class SilentStageErrorBoundary extends Component<StageBoundaryProps, StageBoundaryState> {
  state: StageBoundaryState = { failed: false };

  static getDerivedStateFromError(): StageBoundaryState {
    return { failed: true };
  }

  render(): ReactNode {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}
