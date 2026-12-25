/**
 * src/a2ui/AtelierOpsCards.tsx
 * ---------------------------------------------------------------------------
 * Wave 2 — Operational A2UI 1.0 Atelier catalog renderers (`AtelierMetricStrip`,
 * `ChecklistGroup`, and `ApprovalActionCard`) faithful to Stitch Variant A
 * (`7273bcbd59564d1dbf2328caa239692b`, Precision Split Command Workbench).
 *
 * Security Invariants:
 *   - `ApprovalActionCard` ALWAYS hard-pins semantic action `'approveDirective'`
 *     (never reads an untrusted `actionName` from JSON).
 *   - All actions pass through `canInvokeAtelierFunction(..., 'renderer', true)`.
 *   - External run URLs are strictly restricted to `https://github.com/...`.
 *   - Strict Apple HIG monochrome palette (color limited solely to risk/delta states).
 */

import type { ReactNode } from 'react';
import { ArrowLeftRight, Check, CheckCircle2, ExternalLink, Rocket } from 'lucide-react';
import { canInvokeAtelierFunction, isSafeSwapSlotKey } from './a2uiCatalogSpec.ts';
import { resolveA2uiValue } from './a2uiSurfaceStore.ts';
import type { A2uiComponentNode } from './a2uiTypes.ts';
import type { A2uiCatalogRenderContext } from './AtelierCatalog.tsx';
import { tx } from '../utils/i18n.ts';
import '../styles/a2uiOps.css';

interface OpsMetricItem {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'low' | 'medium' | 'high' | 'neutral';
}

interface DetailRowItem {
  readonly label: string;
  readonly value: string;
}

const ALLOWED_METRIC_TONES = new Set(['low', 'medium', 'high', 'neutral']);

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_GITHUB_REPO_PREFIX = '/raymandoomoon/ainventory/';

function normalizeSafeGithubHref(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== 'github.com' ||
      parsed.username ||
      parsed.password ||
      (parsed.port && parsed.port !== '443')
    ) {
      return null;
    }
    if (!parsed.pathname.toLowerCase().startsWith(ALLOWED_GITHUB_REPO_PREFIX)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function asOpsMetrics(value: unknown): OpsMetricItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => {
      const rawTone = asString(entry.tone, 'neutral').toLowerCase();
      const tone = ALLOWED_METRIC_TONES.has(rawTone)
        ? (rawTone as OpsMetricItem['tone'])
        : 'neutral';
      return {
        label: asString(entry.label),
        value: asString(entry.value),
        tone,
      };
    })
    .filter((m) => Boolean(m.label && m.value));
}

function asDetailRows(value: unknown): DetailRowItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => ({
      label: asString(entry.label),
      value: asString(entry.value),
    }))
    .filter((row) => Boolean(row.label && row.value));
}

function asSafeFilePaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => asString(v).trim())
    .filter(
      (f) =>
        Boolean(f) &&
        !f.startsWith('/') &&
        !f.includes('..') &&
        !f.includes('\\') &&
        /^[A-Za-z0-9_./-]{1,160}$/.test(f)
    )
    .slice(0, 6);
}

function dispatchPinnedApproval(
  ctx: A2uiCatalogRenderContext,
  sourceComponentId: string,
  payload: Record<string, unknown>
): void {
  const gate = canInvokeAtelierFunction('approveDirective', 'renderer', true);
  if (!gate.ok) return;
  ctx.onAction({
    surfaceId: ctx.surfaceId,
    sourceComponentId,
    name: 'approveDirective',
    userActivated: true,
    payload,
  });
}

function formatApprovalStatusLabel(status: string, lang: 'ko' | 'en'): string {
  switch (status) {
    case 'deployed':
      return tx(lang, '개발 및 배포 완료', 'Deployed');
    case 'completed':
      return tx(lang, '처리 완료 (자가 보고)', 'Completed (self-reported)');
    case 'reported':
      return tx(lang, '보고됨, 확인 전', 'Reported, not checked');
    case 'running':
      return tx(lang, '개발 · 검증 진행 중', 'Running Verification');
    case 'approved_dispatched':
    case 'approved':
      return tx(lang, '승인 완료 · 파이프라인 실행 중', 'Approved · Dispatched');
    case 'approved_pending_token':
      return tx(lang, '승인 기록됨 · 자동 호출 토큰 필요', 'Approved · Token Needed');
    case 'rejected':
      return tx(lang, '보류 처리됨', 'Held');
    case 'failed':
      return tx(lang, '자동 처리 실패 · 재시도 가능', 'Failed · Retryable');
    default:
      return '';
  }
}

export function renderAtelierMetricStrip(
  node: A2uiComponentNode,
  ctx: A2uiCatalogRenderContext
): ReactNode {
  const metrics = asOpsMetrics(resolveA2uiValue(node.metrics, ctx.dataModel));
  if (metrics.length === 0) return null;
  return (
    <div key={node.id} className="a2ui-metric-strip" data-a2ui-component="AtelierMetricStrip">
      {metrics.map((m) => (
        <div key={m.label} className="a2ui-metric-cell">
          <span className="a2ui-metric-label">{m.label}</span>
          <span
            className={`a2ui-metric-value${
              m.tone && m.tone !== 'neutral' ? ` is-tone-${m.tone}` : ''
            }`}
          >
            {m.value}
          </span>
        </div>
      ))}
    </div>
  );
}

export function renderChecklistGroup(
  node: A2uiComponentNode,
  ctx: A2uiCatalogRenderContext
): ReactNode {
  const title = asString(resolveA2uiValue(node.title, ctx.dataModel));
  const compact = Boolean(node.compact);
  const rawItems = resolveA2uiValue(node.items, ctx.dataModel);
  const items = Array.isArray(rawItems) ? rawItems.slice(0, 60) : [];
  if (items.length === 0) return null;

  const listBody = (
    <div
      className={`a2ui-checklist${compact ? ' is-compact' : ''}`}
      data-a2ui-component="ChecklistGroup"
    >
      {items.map((raw, idx) => {
        if (!raw || typeof raw !== 'object') return null;
        const rec = raw as Record<string, unknown>;
        const rawKey = asString(rec.key, `item_${idx}`);
        const key = FORBIDDEN_KEYS.has(rawKey) ? `item_${idx}` : rawKey;
        const label = asString(rec.label ?? rec.name);
        if (!label) return null;
        const caption = asString(rec.caption ?? rec.sublabel);
        const checkedMap = ctx.localPatch.checkedMap;
        const checked =
          !ctx.controlledChecklist &&
          checkedMap &&
          Object.prototype.hasOwnProperty.call(checkedMap, key)
            ? Boolean(checkedMap[key])
            : Boolean(rec.checked ?? rec.packed);

        // Authorized 1-tap swap button (Variant B circular swap affordance, fail-closed against garmentMap & slot allowlist)
        const swapGarmentId = Number(rec.swapGarmentId ?? 0);
        const authorizedReplacement =
          Number.isSafeInteger(swapGarmentId) && swapGarmentId > 0
            ? ctx.garmentMap.get(swapGarmentId)
            : undefined;
        const rawSlotKey = asString(rec.slotKey);
        const slotKey = isSafeSwapSlotKey(rawSlotKey) ? rawSlotKey : '';
        const rawItemIndex = Number(rec.itemIndex);
        const itemIndex = Number.isInteger(rawItemIndex) && rawItemIndex >= 0 ? rawItemIndex : undefined;
        const canDispatchSwap = Boolean(
          authorizedReplacement && (slotKey || itemIndex !== undefined)
        );
        const swapLabel = asString(
          rec.swapLabel,
          authorizedReplacement
            ? tx(
                ctx.lang,
                `${authorizedReplacement.name} 교체`,
                `Swap to ${authorizedReplacement.name}`
              )
            : tx(ctx.lang, '아이템 교체', 'Swap item')
        );

        const handleSwapClick = () => {
          if (!canDispatchSwap || !authorizedReplacement) return;
          const gate = canInvokeAtelierFunction('swapOutfitSlot', 'renderer', true);
          if (!gate.ok) return;
          ctx.onAction({
            surfaceId: ctx.surfaceId,
            sourceComponentId: node.id,
            name: 'swapOutfitSlot',
            userActivated: true,
            payload: {
              key,
              ...(slotKey ? { slotKey } : {}),
              replacementGarmentId: authorizedReplacement.id,
              replacementName: authorizedReplacement.name,
              ...(itemIndex !== undefined ? { itemIndex } : {}),
            },
          });
        };

        return (
          <div key={key} className="a2ui-checklist-item-shell" data-a2ui-checklist-key={key}>
            <button
              type="button"
              role="checkbox"
              aria-checked={checked}
              className={`a2ui-checklist-row${checked ? ' is-checked' : ''}`}
              onClick={() => ctx.onToggleChecklistItem?.(key, !checked)}
            >
              <span className="a2ui-check-box">
                {checked && <Check size={12} strokeWidth={2.8} aria-hidden="true" />}
              </span>
              <span className="a2ui-checklist-copy">
                <span className="a2ui-checklist-label">{label}</span>
                {caption ? <span className="a2ui-checklist-caption">{caption}</span> : null}
              </span>
            </button>
            {canDispatchSwap && authorizedReplacement ? (
              <button
                type="button"
                className="a2ui-checklist-swap-btn"
                disabled={Boolean(ctx.busy)}
                aria-label={swapLabel}
                title={swapLabel}
                data-a2ui-action="swapOutfitSlot"
                data-a2ui-swap-target={authorizedReplacement.id}
                {...(slotKey ? { 'data-a2ui-swap-slot': slotKey } : {})}
                onClick={handleSwapClick}
              >
                <ArrowLeftRight size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );

  if (compact) {
    return (
      <div key={node.id} className="a2ui-checklist-embedded">
        {title && <span className="a2ui-kicker">{title}</span>}
        {listBody}
      </div>
    );
  }

  return (
    <section key={node.id} className="a2ui-card" data-a2ui-component="ChecklistGroup">
      {title && <h4 className="a2ui-duplicate-headline">{title}</h4>}
      {listBody}
    </section>
  );
}

export function renderApprovalActionCard(
  node: A2uiComponentNode,
  ctx: A2uiCatalogRenderContext
): ReactNode {
  const title = asString(
    resolveA2uiValue(node.title, ctx.dataModel),
    tx(ctx.lang, '승인 대기', 'Pending Approval')
  );
  const badge = asString(resolveA2uiValue(node.badge, ctx.dataModel));
  const summary = asString(resolveA2uiValue(node.summary, ctx.dataModel));
  const directiveId = asString(resolveA2uiValue(node.directiveId, ctx.dataModel));
  const approvalTarget = asString(node.approvalTarget, 'ain_talk');
  const rawServerStatus = asString(
    resolveA2uiValue(node.approvalStatus, ctx.dataModel),
    'pending'
  ).toLowerCase();

  const effectiveStatus = ctx.localPatch.rejected
    ? 'rejected'
    : ctx.localPatch.approvalStatusOverride
      ? ctx.localPatch.approvalStatusOverride
      : ctx.localPatch.approvedMode
        ? 'approved_dispatched'
        : rawServerStatus;

  const isLockedInProgress =
    effectiveStatus === 'approved' ||
    effectiveStatus === 'approved_dispatched' ||
    effectiveStatus === 'running' ||
    effectiveStatus === 'deployed' ||
    effectiveStatus === 'completed';

  const statusText = formatApprovalStatusLabel(effectiveStatus, ctx.lang);
  const metrics = asOpsMetrics(resolveA2uiValue(node.metrics, ctx.dataModel));
  const details = asDetailRows(resolveA2uiValue(node.details, ctx.dataModel));
  const targetFiles = asSafeFilePaths(resolveA2uiValue(node.targetFiles, ctx.dataModel));
  const childIds = Array.isArray(node.children) ? node.children : [];
  const rawRunUrl = resolveA2uiValue(node.runUrl, ctx.dataModel);
  const runHref = normalizeSafeGithubHref(rawRunUrl);

  const approveLabel = asString(
    node.approveLabel,
    tx(ctx.lang, '승인 · 자동 배포', 'Approve · Auto Deploy')
  );
  const prOnlyLabel = asString(
    node.prOnlyLabel,
    tx(ctx.lang, '승인 · PR만 생성', 'Approve · PR Only')
  );
  const rejectLabel = asString(node.rejectLabel, tx(ctx.lang, '보류', 'Hold'));
  const showReject = Boolean(node.showReject);
  const busyAction = ctx.localPatch.busyAction;
  const isCbt = approvalTarget === 'cbt_feedback';

  return (
    <section
      key={node.id}
      className="a2ui-card a2ui-approval-card"
      data-a2ui-component="ApprovalActionCard"
      data-a2ui-approval-target={approvalTarget}
      data-a2ui-approval-status={effectiveStatus}
      aria-label={title}
    >
      <header className="a2ui-approval-head">
        <span className="a2ui-approval-title">
          <span className="a2ui-approval-dot" aria-hidden="true" />
          <span>{title}</span>
        </span>
        {badge && <span className="a2ui-approval-badge">{badge}</span>}
      </header>

      {metrics.length > 0 && (
        <div className="a2ui-metric-strip">
          {metrics.map((m) => (
            <div key={m.label} className="a2ui-metric-cell">
              <span className="a2ui-metric-label">{m.label}</span>
              <span
                className={`a2ui-metric-value${
                  m.tone && m.tone !== 'neutral' ? ` is-tone-${m.tone}` : ''
                }`}
              >
                {m.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {summary && <p className="a2ui-text is-body">{summary}</p>}

      {details.length > 0 && (
        <dl className="a2ui-detail-rows">
          {details.map((row) => (
            <div key={row.label} className="a2ui-detail-row">
              <dt className="a2ui-detail-label">{row.label}</dt>
              <dd className="a2ui-detail-value">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {targetFiles.length > 0 && (
        <div className="a2ui-file-chips">
          {targetFiles.map((file) => (
            <code key={file} className="a2ui-file-chip">
              {file}
            </code>
          ))}
        </div>
      )}

      {childIds.length > 0 && childIds.map((cid) => ctx.renderChild(cid))}

      <footer className="a2ui-approval-footer">
        {statusText && (
          <span className="a2ui-approval-status-chip">
            <CheckCircle2 size={12} aria-hidden="true" />
            <span>{statusText}</span>
          </span>
        )}

        {!isLockedInProgress && (
          <div className="a2ui-approval-actions">
            <div className="a2ui-approval-primary-pair">
              <button
                type="button"
                className="a2ui-btn-primary is-compact"
                disabled={Boolean(ctx.busy) || busyAction === 'approveDirective'}
                data-a2ui-action="approveDirective"
                data-a2ui-approval-mode="auto_deploy"
                {...(isCbt && directiveId ? { 'data-cbt-approve-deploy-btn': directiveId } : {})}
                onClick={() =>
                  dispatchPinnedApproval(ctx, node.id, {
                    directiveId,
                    approvalTarget,
                    approvalMode: 'auto_deploy',
                    decision: 'approve',
                  })
                }
              >
                <Rocket size={13} aria-hidden="true" />
                <span>{approveLabel}</span>
              </button>

              <button
                type="button"
                className="a2ui-btn-secondary"
                disabled={Boolean(ctx.busy) || busyAction === 'approveDirective'}
                data-a2ui-action="approveDirective"
                data-a2ui-approval-mode="pr_only"
                {...(isCbt && directiveId ? { 'data-cbt-approve-pr-btn': directiveId } : {})}
                onClick={() =>
                  dispatchPinnedApproval(ctx, node.id, {
                    directiveId,
                    approvalTarget,
                    approvalMode: 'pr_only',
                    decision: 'approve',
                  })
                }
              >
                <span>{prOnlyLabel}</span>
              </button>
            </div>

            {showReject && (
              <button
                type="button"
                className="a2ui-btn-ghost"
                disabled={Boolean(ctx.busy) || busyAction === 'approveDirective'}
                data-a2ui-action="approveDirective"
                data-a2ui-approval-mode="reject"
                onClick={() =>
                  dispatchPinnedApproval(ctx, node.id, {
                    directiveId,
                    approvalTarget,
                    decision: 'reject',
                  })
                }
              >
                {rejectLabel}
              </button>
            )}
          </div>
        )}

        {runHref && (
          <a
            href={runHref}
            target="_blank"
            rel="noopener noreferrer"
            className="a2ui-btn-secondary a2ui-run-link"
          >
            <ExternalLink size={12} aria-hidden="true" />
            <span>{tx(ctx.lang, '실행 로그 보기', 'View Run Log')}</span>
          </a>
        )}
      </footer>
    </section>
  );
}
