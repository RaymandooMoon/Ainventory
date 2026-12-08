/**
 * src/a2ui/AtelierCatalog.tsx
 * ---------------------------------------------------------------------------
 * Wave 1 — Approved Ainventory Atelier A2UI 1.0 Component Catalog (15 types).
 *
 * Implements Polished Variant A (Daylight Atelier `f4579ab192da48c1b2312d5147af4822`
 * & Obsidian OLED Dark `e9fa07a053a34a369edc6e8ba6c16726`):
 *   - Unbroken single-line card titles (`word-break: keep-all`)
 *   - Compact 2x2 studio packshot grid with circular quick-swap (`⇄`) affordance
 *   - 44px single-line high-contrast primary pill CTA (`스튜디오 입혀보기`)
 *   - Tabular numerals (`font-variant-numeric: tabular-nums`) on all counts & prices
 *   - Strict render-time garment allowlist re-hydration, pinned semantic actions,
 *     and constrained CSS token allowlists (fail-closed)
 */

import type { ReactNode } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  CalendarCheck,
  Check,
  ShieldCheck,
  Shirt,
  Sparkles,
} from 'lucide-react';
import { canInvokeAtelierFunction, isSafeA2uiUrl } from './a2uiCatalogSpec.ts';
import { resolveA2uiValue } from './a2uiSurfaceStore.ts';
import type { A2uiComponentNode, AuthorizedGarmentSummary } from './a2uiTypes.ts';
import { tx } from '../utils/i18n.ts';

export interface A2uiActionEvent {
  readonly surfaceId: string;
  readonly sourceComponentId: string;
  readonly name: string;
  readonly userActivated: boolean;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface A2uiLocalPatch {
  readonly saved?: boolean;
  readonly loggedToday?: boolean;
  readonly passed?: boolean;
  readonly checkedMap?: Readonly<Record<string, boolean>>;
  readonly busyAction?: string | null;
}

export interface A2uiCatalogRenderContext {
  readonly surfaceId: string;
  readonly components: Readonly<Record<string, A2uiComponentNode>>;
  readonly dataModel: Readonly<Record<string, unknown>>;
  readonly garmentMap: ReadonlyMap<number, AuthorizedGarmentSummary>;
  readonly lang: 'ko' | 'en';
  readonly busy?: boolean;
  readonly localPatch: A2uiLocalPatch;
  readonly hideChoicePicker?: boolean;
  readonly onAction: (event: A2uiActionEvent) => void;
  readonly onToggleChecklistItem?: (key: string, checked: boolean) => void;
  readonly renderChild: (id: string) => ReactNode;
}

interface HydratedGarmentCardItem {
  id: number;
  name: string;
  brand?: string;
  category?: string;
  wearCount: number;
  imageUrl?: string;
  rarityTier: string;
}

interface MetricPair {
  label: string;
  value: string;
}

interface ChoiceOption {
  id: string;
  label: string;
  prompt?: string;
}

const SAFE_GENERIC_BUTTON_ACTIONS = new Set([
  'openGarmentDetail',
  'equipOutfitInStudio',
  'navigateTab',
  'focusDevHqActor',
]);
const ALLOWED_GAPS = new Set(['sm', 'md', 'lg']);
const ALLOWED_TEXT_VARIANTS = new Set(['body', 'caption', 'title']);
const ALLOWED_VERDICT_TONES = new Set(['skip', 'caution', 'buy']);

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function asAllowedToken(value: unknown, allowed: ReadonlySet<string>, fallback: string): string {
  const token = asString(value, fallback);
  return allowed.has(token) ? token : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => asString(v)).filter(Boolean);
}

function asAuthorizedIds(
  value: unknown,
  garmentMap: ReadonlyMap<number, AuthorizedGarmentSummary>
): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const v of value) {
    const n = Number(v);
    if (Number.isSafeInteger(n) && n > 0 && garmentMap.has(n) && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/**
 * Render-time fail-closed garment re-hydration: drops any garment ID absent from
 * `garmentMap` and overwrites every display field & image URL strictly from the
 * authenticated user's authorized closet map (prevents inline/custom-path bypass).
 */
function asAuthorizedGarmentList(
  value: unknown,
  garmentMap: ReadonlyMap<number, AuthorizedGarmentSummary>
): HydratedGarmentCardItem[] {
  if (!Array.isArray(value)) return [];
  const out: HydratedGarmentCardItem[] = [];
  const seen = new Set<number>();
  for (const item of value) {
    let id = NaN;
    if (typeof item === 'number' || typeof item === 'string') {
      id = Number(item);
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      id = Number(rec.id ?? rec.garmentId);
    }
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    const authorized = garmentMap.get(id);
    if (!authorized) continue;
    seen.add(id);
    const rawUrl = asString(authorized.image_url);
    out.push({
      id,
      name: asString(authorized.name, `#${id}`),
      brand: asString(authorized.brand),
      category: asString(authorized.category),
      wearCount: Math.max(0, Number(authorized.wear_count ?? 0) || 0),
      imageUrl: rawUrl && isSafeA2uiUrl(rawUrl) ? rawUrl : '',
      rarityTier: asString(authorized.rarity?.tier, 'normal').toLowerCase(),
    });
  }
  return out;
}

function asMetrics(value: unknown): MetricPair[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .map((v) => ({
      label: asString(v.label),
      value: asString(v.value),
    }))
    .filter((m) => m.label && m.value);
}

function asChoices(value: unknown): ChoiceOption[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .map((v, idx) => ({
      id: asString(v.id, `opt_${idx}`),
      label: asString(v.label),
      prompt: asString(v.prompt || v.label),
    }))
    .filter((c) => Boolean(c.label));
}

function dispatchGuardedAction(
  ctx: A2uiCatalogRenderContext,
  sourceComponentId: string,
  actionName: string,
  payload: Record<string, unknown>
): void {
  const gate = canInvokeAtelierFunction(actionName, 'renderer', true);
  if (!gate.ok) return;
  ctx.onAction({
    surfaceId: ctx.surfaceId,
    sourceComponentId,
    name: actionName,
    userActivated: true,
    payload,
  });
}

function renderGarmentTile(
  item: HydratedGarmentCardItem,
  nodeId: string,
  swapEnabled: boolean,
  ctx: A2uiCatalogRenderContext
): ReactNode {
  const fullLabel = [item.brand, item.name].filter(Boolean).join(' ').trim() || item.name;
  const wearLabel =
    ctx.lang === 'en' ? `${item.wearCount} wears` : `${item.wearCount}회 착용`;

  return (
    <div
      key={String(item.id)}
      className="a2ui-garment-tile"
      data-a2ui-garment-id={item.id}
      data-rarity-tier={item.rarityTier || 'normal'}
    >
      <div className="a2ui-garment-media-wrap">
        <button
          type="button"
          className="a2ui-garment-media-btn"
          aria-label={tx(ctx.lang, `${fullLabel} 상세 보기`, `View details for ${fullLabel}`)}
          onClick={() =>
            dispatchGuardedAction(ctx, nodeId, 'openGarmentDetail', { garmentId: item.id })
          }
        >
          {item.imageUrl ? (
            <img
              src={item.imageUrl}
              alt={fullLabel}
              className="a2ui-garment-img"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <div className="a2ui-garment-placeholder" aria-hidden="true">
              <Shirt size={22} strokeWidth={1.6} />
            </div>
          )}
        </button>

        {swapEnabled && (
          <button
            type="button"
            className="a2ui-garment-swap-btn"
            disabled={Boolean(ctx.busy)}
            aria-label={tx(ctx.lang, `${fullLabel}만 교체`, `Swap ${fullLabel}`)}
            title={tx(ctx.lang, '이 아이템만 교체', 'Swap this item')}
            data-a2ui-swap-garment={item.id}
            onClick={(e) => {
              e.stopPropagation();
              dispatchGuardedAction(ctx, nodeId, 'refineOutfit', {
                swapGarmentId: item.id,
                garmentName: fullLabel,
                category: item.category || '',
              });
            }}
          >
            <ArrowLeftRight size={12} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
      </div>

      <button
        type="button"
        className="a2ui-garment-caption-btn"
        onClick={() =>
          dispatchGuardedAction(ctx, nodeId, 'openGarmentDetail', { garmentId: item.id })
        }
      >
        <span className="a2ui-garment-name">{fullLabel}</span>
        <span className="a2ui-garment-wear">{wearLabel}</span>
      </button>
    </div>
  );
}

function renderOutfitCard(node: A2uiComponentNode, ctx: A2uiCatalogRenderContext): ReactNode {
  const title = asString(resolveA2uiValue(node.title, ctx.dataModel));
  const metaChips = asStringArray(resolveA2uiValue(node.metaChips, ctx.dataModel));
  const garments = asAuthorizedGarmentList(
    resolveA2uiValue(node.garments, ctx.dataModel),
    ctx.garmentMap
  );
  const garmentIds = asAuthorizedIds(
    resolveA2uiValue(node.garmentIds, ctx.dataModel),
    ctx.garmentMap
  );
  const resolvedIds = garmentIds.length > 0 ? garmentIds : garments.map((g) => g.id);

  const saved = Boolean(
    ctx.localPatch.saved ?? resolveA2uiValue(node.saved, ctx.dataModel)
  );
  const loggedToday = Boolean(
    ctx.localPatch.loggedToday ?? resolveA2uiValue(node.loggedToday, ctx.dataModel)
  );
  const swapEnabled = node.swapEnabled !== false;
  const primarySpec = node.primaryAction as { label?: string } | undefined;
  const saveSpec = node.saveAction as { label?: string } | undefined;
  const logSpec = node.logWearAction as { label?: string } | undefined;
  const busyAction = ctx.localPatch.busyAction;

  return (
    <section
      key={node.id}
      className="a2ui-card a2ui-outfit-card"
      data-a2ui-component="AtelierOutfitCard"
      aria-label={title || tx(ctx.lang, '추천 코디 카드', 'Recommended Outfit Card')}
    >
      <header className="a2ui-outfit-header">
        {title && <h3 className="a2ui-outfit-title">{title}</h3>}
        {metaChips.length > 0 && (
          <div className="a2ui-meta-row" role="list">
            <span className="a2ui-meta-pill" role="listitem">
              {metaChips.join(' · ')}
            </span>
          </div>
        )}
      </header>

      {garments.length > 0 && (
        <div
          className={`a2ui-outfit-grid-2x2${garments.length === 1 ? ' is-single' : ''}`}
          data-a2ui-outfit-grid="true"
        >
          {garments.slice(0, 4).map((item) =>
            renderGarmentTile(item, node.id, swapEnabled, ctx)
          )}
        </div>
      )}

      <footer className="a2ui-outfit-actions">
        {resolvedIds.length > 0 && (
          <button
            type="button"
            className="a2ui-btn-primary"
            disabled={Boolean(ctx.busy)}
            data-a2ui-action="equipOutfitInStudio"
            onClick={() =>
              dispatchGuardedAction(ctx, node.id, 'equipOutfitInStudio', {
                garmentIds: resolvedIds,
                title,
              })
            }
          >
            <Shirt size={15} strokeWidth={2} aria-hidden="true" />
            <span>
              {asString(
                primarySpec?.label,
                tx(ctx.lang, '스튜디오 입혀보기', 'Try On in Studio')
              )}
            </span>
          </button>
        )}

        <div className="a2ui-outfit-sub-actions">
          <button
            type="button"
            className={`a2ui-btn-secondary${saved ? ' is-done' : ''}`}
            disabled={Boolean(ctx.busy) || saved || busyAction === 'saveRecommendedOutfit'}
            data-a2ui-action="saveRecommendedOutfit"
            onClick={() =>
              dispatchGuardedAction(ctx, node.id, 'saveRecommendedOutfit', {
                garmentIds: resolvedIds,
                title,
              })
            }
          >
            {saved ? (
              <Check size={14} strokeWidth={2.4} aria-hidden="true" />
            ) : (
              <Bookmark size={14} strokeWidth={2} aria-hidden="true" />
            )}
            <span>
              {saved
                ? tx(ctx.lang, '저장됨', 'Saved')
                : asString(saveSpec?.label, tx(ctx.lang, '코디 저장', 'Save Outfit'))}
            </span>
          </button>

          <button
            type="button"
            className={`a2ui-btn-secondary${loggedToday ? ' is-done' : ''}`}
            disabled={Boolean(ctx.busy) || loggedToday || busyAction === 'logWearToday'}
            data-a2ui-action="logWearToday"
            onClick={() =>
              dispatchGuardedAction(ctx, node.id, 'logWearToday', {
                garmentIds: resolvedIds,
                title,
              })
            }
          >
            {loggedToday ? (
              <Check size={14} strokeWidth={2.4} aria-hidden="true" />
            ) : (
              <CalendarCheck size={14} strokeWidth={2} aria-hidden="true" />
            )}
            <span>
              {loggedToday
                ? tx(ctx.lang, '착용 기록됨', 'Logged')
                : asString(logSpec?.label, tx(ctx.lang, '오늘 착용 기록', 'Log Wear Today'))}
            </span>
          </button>
        </div>
      </footer>
    </section>
  );
}

function renderDuplicateVerdictCard(
  node: A2uiComponentNode,
  ctx: A2uiCatalogRenderContext
): ReactNode {
  const kicker = asString(
    resolveA2uiValue(node.kicker, ctx.dataModel),
    tx(ctx.lang, '중복 구매 확인', 'Duplicate Check')
  );
  const verdictBadge = asString(resolveA2uiValue(node.verdictBadge, ctx.dataModel));
  const verdictTone = asAllowedToken(
    resolveA2uiValue(node.verdictTone, ctx.dataModel),
    ALLOWED_VERDICT_TONES,
    'skip'
  );
  const headline = asString(resolveA2uiValue(node.headline, ctx.dataModel));
  const metrics = asMetrics(resolveA2uiValue(node.metrics, ctx.dataModel));
  const rawSimilarId = Number(resolveA2uiValue(node.topSimilarGarmentId, ctx.dataModel) || 0);
  const topSimilarGarmentId =
    Number.isSafeInteger(rawSimilarId) && ctx.garmentMap.has(rawSimilarId) ? rawSimilarId : 0;
  const candidateName = asString(resolveA2uiValue(node.candidateName, ctx.dataModel));
  const category = asString(resolveA2uiValue(node.category, ctx.dataModel), 'outer');
  const subcategory = asString(resolveA2uiValue(node.subcategory, ctx.dataModel), 'coat');
  const colorName = asString(resolveA2uiValue(node.colorName, ctx.dataModel), '블랙');
  const colorHex = asString(resolveA2uiValue(node.colorHex, ctx.dataModel), '#1C1C1E');
  const estimatedSavingKrw = Number(
    resolveA2uiValue(node.estimatedSavingKrw, ctx.dataModel) || 0
  );
  const passed = Boolean(
    ctx.localPatch.passed ?? resolveA2uiValue(node.passed, ctx.dataModel)
  );
  const primarySpec = node.primaryAction as { label?: string } | undefined;
  const secondarySpec = node.secondaryAction as { label?: string } | null | undefined;

  return (
    <section
      key={node.id}
      className="a2ui-card a2ui-duplicate-card"
      data-a2ui-component="DuplicateVerdictCard"
      data-a2ui-verdict-tone={verdictTone}
      aria-label={headline || kicker}
    >
      <div className="a2ui-duplicate-head">
        <span className="a2ui-kicker">{kicker}</span>
        {verdictBadge && (
          <span className={`a2ui-status-badge is-${verdictTone}`}>
            <ShieldCheck size={12} aria-hidden="true" />
            <span>{verdictBadge}</span>
          </span>
        )}
      </div>

      {headline && <h4 className="a2ui-duplicate-headline">{headline}</h4>}

      {metrics.length > 0 && (
        <div className="a2ui-metric-strip">
          {metrics.map((m) => (
            <div key={m.label} className="a2ui-metric-cell">
              <span className="a2ui-metric-label">{m.label}</span>
              <span className="a2ui-metric-value">{m.value}</span>
            </div>
          ))}
        </div>
      )}

      <div className="a2ui-duplicate-actions">
        <button
          type="button"
          className={`a2ui-btn-primary is-compact${passed ? ' is-done' : ''}`}
          disabled={Boolean(ctx.busy) || passed}
          data-a2ui-action="recordShoppingDecision"
          onClick={() =>
            dispatchGuardedAction(ctx, node.id, 'recordShoppingDecision', {
              decision: 'skipped',
              candidateName,
              category,
              subcategory,
              colorName,
              colorHex,
              estimatedSavingKrw,
            })
          }
        >
          {passed && <Check size={13} strokeWidth={2.5} aria-hidden="true" />}
          <span>
            {passed
              ? tx(ctx.lang, '패스 기록됨', 'Pass Logged')
              : asString(
                  primarySpec?.label,
                  tx(ctx.lang, '패스하고 절약 기록', 'Pass & Log Savings')
                )}
          </span>
        </button>

        {secondarySpec && topSimilarGarmentId > 0 && (
          <button
            type="button"
            className="a2ui-btn-secondary"
            data-a2ui-action="openGarmentDetail"
            onClick={() =>
              dispatchGuardedAction(ctx, node.id, 'openGarmentDetail', {
                garmentId: topSimilarGarmentId,
              })
            }
          >
            <span>
              {asString(secondarySpec.label, tx(ctx.lang, '보유 옷 보기', 'Compare Owned'))}
            </span>
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Renders a single allowlisted A2UI 1.0 component node using Ainventory's
 * Atelier monochrome catalog. Unknown component types fail closed (return null).
 */
export function renderAtelierComponent(
  node: A2uiComponentNode,
  ctx: A2uiCatalogRenderContext
): ReactNode {
  switch (node.component) {
    case 'Column': {
      const childIds = Array.isArray(node.children) ? node.children : [];
      const gap = asAllowedToken(node.gap, ALLOWED_GAPS, 'md');
      return (
        <div
          key={node.id}
          className={`a2ui-col gap-${gap}`}
          data-a2ui-component="Column"
        >
          {childIds.map((cid) => ctx.renderChild(cid))}
        </div>
      );
    }

    case 'Row': {
      const childIds = Array.isArray(node.children) ? node.children : [];
      const gap = asAllowedToken(node.gap, ALLOWED_GAPS, 'sm');
      return (
        <div
          key={node.id}
          className={`a2ui-row gap-${gap}`}
          data-a2ui-component="Row"
        >
          {childIds.map((cid) => ctx.renderChild(cid))}
        </div>
      );
    }

    case 'Card': {
      const childIds = Array.isArray(node.children) ? node.children : [];
      return (
        <div key={node.id} className="a2ui-card" data-a2ui-component="Card">
          {childIds.map((cid) => ctx.renderChild(cid))}
        </div>
      );
    }

    case 'Divider':
      return <hr key={node.id} className="a2ui-divider" data-a2ui-component="Divider" />;

    case 'Text': {
      const text = asString(resolveA2uiValue(node.text, ctx.dataModel));
      if (!text) return null;
      const variant = asAllowedToken(node.variant, ALLOWED_TEXT_VARIANTS, 'body');
      return (
        <p key={node.id} className={`a2ui-text is-${variant}`} data-a2ui-component="Text">
          {text}
        </p>
      );
    }

    case 'Badge': {
      const label = asString(resolveA2uiValue(node.label ?? node.text, ctx.dataModel));
      if (!label) return null;
      return (
        <span key={node.id} className="a2ui-meta-pill" data-a2ui-component="Badge">
          {label}
        </span>
      );
    }

    case 'Button': {
      const label = asString(resolveA2uiValue(node.label, ctx.dataModel));
      const actionName = asString(node.actionName);
      // Generic Button is restricted strictly to non-mutating renderer navigation/view actions.
      if (!label || !SAFE_GENERIC_BUTTON_ACTIONS.has(actionName)) return null;
      const variant = asString(node.variant, 'secondary');
      const payload =
        node.payload && typeof node.payload === 'object'
          ? (node.payload as Record<string, unknown>)
          : {};
      return (
        <button
          key={node.id}
          type="button"
          className={variant === 'primary' ? 'a2ui-btn-primary' : 'a2ui-btn-secondary'}
          disabled={Boolean(ctx.busy)}
          data-a2ui-component="Button"
          onClick={() => dispatchGuardedAction(ctx, node.id, actionName, payload)}
        >
          <span>{label}</span>
        </button>
      );
    }

    case 'ChoicePicker': {
      if (ctx.hideChoicePicker) return null;
      const options = asChoices(resolveA2uiValue(node.options, ctx.dataModel));
      if (options.length === 0) return null;
      return (
        <div
          key={node.id}
          className="a2ui-choice-rail"
          role="list"
          data-a2ui-component="ChoicePicker"
        >
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="a2ui-choice-chip"
              disabled={Boolean(ctx.busy)}
              onClick={() =>
                dispatchGuardedAction(ctx, node.id, 'refineOutfit', {
                  choiceId: opt.id,
                  label: opt.label,
                  prompt: opt.prompt || opt.label,
                })
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
      );
    }

    case 'TextField': {
      const label = asString(resolveA2uiValue(node.label, ctx.dataModel));
      const value = asString(resolveA2uiValue(node.value, ctx.dataModel));
      return (
        <div key={node.id} className="a2ui-text-field" data-a2ui-component="TextField">
          {label && <span className="a2ui-kicker">{label}</span>}
          <span className="a2ui-text is-body">{value}</span>
        </div>
      );
    }

    case 'AtelierGarmentCard': {
      const resolved = resolveA2uiValue(node.garment ?? node, ctx.dataModel);
      const list = asAuthorizedGarmentList([resolved], ctx.garmentMap);
      if (list.length === 0) return null;
      return renderGarmentTile(list[0], node.id, node.swapEnabled !== false, ctx);
    }

    case 'AtelierOutfitCard':
      return renderOutfitCard(node, ctx);

    case 'DuplicateVerdictCard':
      return renderDuplicateVerdictCard(node, ctx);

    case 'AtelierMetricStrip': {
      const metrics = asMetrics(resolveA2uiValue(node.metrics, ctx.dataModel));
      if (metrics.length === 0) return null;
      return (
        <div key={node.id} className="a2ui-metric-strip" data-a2ui-component="AtelierMetricStrip">
          {metrics.map((m) => (
            <div key={m.label} className="a2ui-metric-cell">
              <span className="a2ui-metric-label">{m.label}</span>
              <span className="a2ui-metric-value">{m.value}</span>
            </div>
          ))}
        </div>
      );
    }

    case 'ChecklistGroup': {
      const title = asString(resolveA2uiValue(node.title, ctx.dataModel));
      const rawItems = resolveA2uiValue(node.items, ctx.dataModel);
      const items = Array.isArray(rawItems) ? rawItems : [];
      return (
        <section key={node.id} className="a2ui-card" data-a2ui-component="ChecklistGroup">
          {title && <h4 className="a2ui-duplicate-headline">{title}</h4>}
          <div className="a2ui-checklist">
            {items.map((raw, idx) => {
              if (!raw || typeof raw !== 'object') return null;
              const rec = raw as Record<string, unknown>;
              const key = asString(rec.key, `item_${idx}`);
              const label = asString(rec.label ?? rec.name);
              if (!label) return null;
              const checked =
                ctx.localPatch.checkedMap?.[key] ?? Boolean(rec.checked ?? rec.packed);
              return (
                <button
                  key={key}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  className={`a2ui-checklist-row${checked ? ' is-checked' : ''}`}
                  onClick={() => ctx.onToggleChecklistItem?.(key, !checked)}
                >
                  <span className="a2ui-check-box">
                    {checked && <Check size={12} strokeWidth={2.8} aria-hidden="true" />}
                  </span>
                  <span className="a2ui-checklist-label">{label}</span>
                </button>
              );
            })}
          </div>
        </section>
      );
    }

    case 'ApprovalActionCard': {
      const title = asString(resolveA2uiValue(node.title, ctx.dataModel));
      const summary = asString(resolveA2uiValue(node.summary, ctx.dataModel));
      const approveLabel = asString(
        node.approveLabel,
        tx(ctx.lang, '승인', 'Approve')
      );
      return (
        <section key={node.id} className="a2ui-card" data-a2ui-component="ApprovalActionCard">
          <div className="a2ui-duplicate-head">
            <span className="a2ui-kicker">
              <Sparkles size={11} aria-hidden="true" /> {title}
            </span>
          </div>
          {summary && <p className="a2ui-text is-body">{summary}</p>}
          <button
            type="button"
            className="a2ui-btn-primary is-compact"
            disabled={Boolean(ctx.busy)}
            onClick={() =>
              dispatchGuardedAction(ctx, node.id, 'approveDirective', {
                directiveId: asString(resolveA2uiValue(node.directiveId, ctx.dataModel)),
              })
            }
          >
            <span>{approveLabel}</span>
          </button>
        </section>
      );
    }

    default:
      return null;
  }
}
