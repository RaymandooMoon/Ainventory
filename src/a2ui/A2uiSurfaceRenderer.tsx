/**
 * src/a2ui/A2uiSurfaceRenderer.tsx
 * ---------------------------------------------------------------------------
 * Wave 1 — Fail-closed React 19 renderer for A2UI 1.0 declarative surfaces.
 *
 * Features:
 *   - Runs every incoming A2uiMessage through `applyA2uiMessages` (which invokes
 *     `validateA2uiMessage` fail-closed against the Atelier v1 catalog).
 *   - Re-hydrates every garment reference strictly from the caller's authorized
 *     `garmentMap` via `hydrateAuthorizedGarmentsInDataModel`, overwriting any
 *     untrusted image URLs or unowned IDs before a single pixel renders.
 *   - Maintains immutable per-surface interactive patches (saved, loggedToday,
 *     passed, checklist toggles) without mutating incoming message arrays.
 *   - Supports extracting `ChoicePicker` refinement options so the parent bottom
 *     sheet can pin them cleanly above the composer dock (Polished Variant A).
 */

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  applyA2uiMessages,
  createInitialA2uiStoreState,
  resolveA2uiValue,
} from './a2uiSurfaceStore.ts';
import type {
  A2uiAgentToRendererMessage,
  AuthorizedGarmentSummary,
} from './a2uiTypes.ts';
import { hydrateAuthorizedGarmentsInDataModel } from './a2uiValidator.ts';
import {
  renderAtelierComponent,
  type A2uiActionEvent,
  type A2uiActionResult,
  type A2uiLocalPatch,
} from './AtelierCatalog.tsx';
import '../styles/a2uiAtelier.css';

export interface AuthorizedGarmentLookup {
  readonly id: number | string;
  readonly name?: string;
  readonly brand?: string;
  readonly category?: string;
  readonly image_url?: string;
  readonly wear_count?: number;
  readonly rarity?: {
    readonly tier?: string;
    readonly labelKo?: string;
    readonly labelEn?: string;
  };
}

export interface A2uiRefinementChoice {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly surfaceId: string;
}

export interface A2uiSurfaceRendererProps {
  readonly messages: ReadonlyArray<A2uiAgentToRendererMessage>;
  readonly garmentMap: ReadonlyMap<number, AuthorizedGarmentLookup>;
  readonly lang?: 'ko' | 'en';
  readonly busy?: boolean;
  readonly hideChoicePicker?: boolean;
  readonly onAction: (
    event: A2uiActionEvent
  ) => Promise<A2uiActionResult | void> | A2uiActionResult | void;
  readonly onChecklistToggle?: (event: {
    readonly surfaceId: string;
    readonly key: string;
    readonly checked: boolean;
  }) => void;
}

const MAX_RENDER_DEPTH = 12;
const FORBIDDEN_CHECKLIST_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Extracts refinement chips from the latest valid A2UI surface so the sheet
 * can pin them directly above the composer dock (Polished Variant A).
 */
export function extractRefinementChoicesFromMessages(
  messages: ReadonlyArray<A2uiAgentToRendererMessage> | undefined
): A2uiRefinementChoice[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages);
  const surfaceIds = Object.keys(store.surfaces);
  if (surfaceIds.length === 0) return [];

  const surface = store.surfaces[surfaceIds[surfaceIds.length - 1]];
  if (!surface) return [];

  for (const node of Object.values(surface.componentsById)) {
    if (node.component !== 'ChoicePicker') continue;
    const rawOptions = resolveA2uiValue(node.options, surface.dataModel);
    if (!Array.isArray(rawOptions)) continue;
    return rawOptions
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o, idx) => ({
        id: typeof o.id === 'string' && o.id ? o.id : `chip_${idx}`,
        label: typeof o.label === 'string' ? o.label : '',
        prompt:
          typeof o.prompt === 'string' && o.prompt
            ? o.prompt
            : typeof o.label === 'string'
              ? o.label
              : '',
        surfaceId: surface.surfaceId,
      }))
      .filter((c) => Boolean(c.label));
  }
  return [];
}

function toAuthorizedGarmentMap(
  garmentMap: ReadonlyMap<number, AuthorizedGarmentLookup>
): Map<number, AuthorizedGarmentSummary> {
  const allowedMap = new Map<number, AuthorizedGarmentSummary>();
  for (const [id, g] of garmentMap.entries()) {
    allowedMap.set(id, {
      id,
      name: g.name || `#${id}`,
      brand: g.brand,
      category: g.category,
      image_url: g.image_url,
      wear_count: g.wear_count,
      ...(g.rarity ? { rarity: g.rarity } : {}),
    });
  }
  return allowedMap;
}

export default function A2uiSurfaceRenderer({
  messages,
  garmentMap,
  lang = 'ko',
  busy = false,
  hideChoicePicker = false,
  onAction,
  onChecklistToggle,
}: A2uiSurfaceRendererProps) {
  const [patchesBySurface, setPatchesBySurface] = useState<Record<string, A2uiLocalPatch>>({});

  const authorizedMap = useMemo(() => toAuthorizedGarmentMap(garmentMap), [garmentMap]);

  const surfaces = useMemo(() => {
    if (!Array.isArray(messages) || messages.length === 0) return [];
    const store = applyA2uiMessages(createInitialA2uiStoreState(), messages);
    return Object.values(store.surfaces).map((surface) => ({
      ...surface,
      dataModel: hydrateAuthorizedGarmentsInDataModel(surface.dataModel, authorizedMap),
    }));
  }, [messages, authorizedMap]);

  const handleAction = useCallback(
    async (event: A2uiActionEvent) => {
      const sid = event.surfaceId;
      setPatchesBySurface((prev) => ({
        ...prev,
        [sid]: { ...prev[sid], busyAction: event.name },
      }));

      try {
        const result = await onAction(event);
        const actionSucceeded = !result || result.ok !== false;
        setPatchesBySurface((prev) => {
          const cur = prev[sid] || {};
          const isApproveDirective = event.name === 'approveDirective';
          const isReject = isApproveDirective && event.payload?.decision === 'reject';
          const isExplicitApprove = isApproveDirective && event.payload?.decision === 'approve';
          const rawMode = event.payload?.approvalMode;
          const statusOverride =
            result && typeof result.approvalStatus === 'string' && result.approvalStatus
              ? result.approvalStatus
              : null;
          const approvedMode =
            isExplicitApprove && !statusOverride && (rawMode === 'auto_deploy' || rawMode === 'pr_only')
              ? rawMode
              : undefined;
          const next: A2uiLocalPatch = {
            ...cur,
            busyAction: null,
            ...(actionSucceeded && event.name === 'saveRecommendedOutfit' ? { saved: true } : {}),
            ...(actionSucceeded && event.name === 'logWearToday' ? { loggedToday: true } : {}),
            ...(actionSucceeded && event.name === 'recordShoppingDecision' ? { passed: true } : {}),
            ...(statusOverride ? { approvalStatusOverride: statusOverride, approvedMode: null, rejected: false } : {}),
            ...(approvedMode ? { approvedMode, approvalStatusOverride: null, rejected: false } : {}),
            ...(isReject ? { rejected: true, approvalStatusOverride: null } : {}),
          };
          return { ...prev, [sid]: next };
        });
      } catch {
        setPatchesBySurface((prev) => {
          const cur = prev[sid] || {};
          return {
            ...prev,
            [sid]: {
              ...cur,
              busyAction: null,
              ...(event.name === 'approveDirective'
                ? { approvalStatusOverride: null, approvedMode: null, rejected: false }
                : {}),
            },
          };
        });
      }
    },
    [onAction]
  );

  const handleToggleChecklistItem = useCallback(
    (surfaceId: string, key: string, checked: boolean) => {
      if (!key || FORBIDDEN_CHECKLIST_KEYS.has(key)) return;
      if (onChecklistToggle) {
        onChecklistToggle({ surfaceId, key, checked });
        return;
      }
      setPatchesBySurface((prev) => {
        const cur = prev[surfaceId] || {};
        return {
          ...prev,
          [surfaceId]: {
            ...cur,
            checkedMap: { ...(cur.checkedMap || {}), [key]: checked },
          },
        };
      });
    },
    [onChecklistToggle]
  );

  if (surfaces.length === 0) return null;

  return (
    <div className="a2ui-surface-stack" data-a2ui-renderer="v1.0">
      {surfaces.map((surface) => {
        const localPatch = Object.prototype.hasOwnProperty.call(patchesBySurface, surface.surfaceId)
          ? patchesBySurface[surface.surfaceId]
          : {};
        const renderNode = (nodeId: string, depth: number, visited: Set<string>): ReactNode => {
          if (depth > MAX_RENDER_DEPTH || visited.has(nodeId)) return null;
          if (!Object.prototype.hasOwnProperty.call(surface.componentsById, nodeId)) return null;
          const node = surface.componentsById[nodeId];
          if (!node) return null;
          const nextVisited = new Set(visited);
          nextVisited.add(nodeId);
          return renderAtelierComponent(node, {
            surfaceId: surface.surfaceId,
            components: surface.componentsById,
            dataModel: surface.dataModel,
            garmentMap: authorizedMap,
            lang,
            busy,
            localPatch,
            hideChoicePicker,
            controlledChecklist: Boolean(onChecklistToggle),
            onAction: (ev) => void handleAction(ev),
            onToggleChecklistItem: (k, c) => handleToggleChecklistItem(surface.surfaceId, k, c),
            renderChild: (cid) => renderNode(cid, depth + 1, nextVisited),
          });
        };

        return (
          <div
            key={surface.surfaceId}
            className="a2ui-surface-root"
            data-a2ui-surface-id={surface.surfaceId}
            data-a2ui-catalog={surface.catalogId}
          >
            {renderNode(surface.rootId, 0, new Set())}
          </div>
        );
      })}
    </div>
  );
}
