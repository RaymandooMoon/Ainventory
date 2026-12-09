/**
 * src/a2ui/a2uiSurfaceStore.ts
 * ---------------------------------------------------------------------------
 * Immutable A2UI 1.0 surface state reducer, dynamic data-binding resolver,
 * renderer capability advertiser, and incremental SSE/JSONL stream parser.
 */

import { getByJsonPointer, setByJsonPointerImmutable } from './a2uiPointer.ts';
import {
  ATELIER_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type A2uiAgentToRendererMessage,
  type A2uiComponentNode,
  type A2uiPathBinding,
  type A2uiRendererCapabilities,
  type A2uiSafeError,
  type A2uiStoreState,
  type A2uiSurfaceState,
  type A2uiUserActionMessage,
} from './a2uiTypes.ts';
import { sanitizeA2uiError, validateA2uiMessage } from './a2uiValidator.ts';

const MAX_RECORDED_ERRORS = 20;

export function createInitialA2uiStoreState(): A2uiStoreState {
  return {
    surfaces: {},
    surfaceOrder: [],
    errors: [],
  };
}

export function createAtelierRendererCapabilities(): A2uiRendererCapabilities {
  return {
    '1.0': {
      supportedCatalogIds: [ATELIER_CATALOG_ID],
    },
  };
}

function appendError(state: A2uiStoreState, err: A2uiSafeError): A2uiStoreState {
  return {
    ...state,
    errors: [...state.errors, err].slice(-MAX_RECORDED_ERRORS),
  };
}

function mergeComponents(
  existingById: Readonly<Record<string, A2uiComponentNode>>,
  existingOrder: readonly string[],
  incoming: readonly A2uiComponentNode[]
): {
  readonly componentsById: Readonly<Record<string, A2uiComponentNode>>;
  readonly componentOrder: readonly string[];
  readonly rootId: string;
} {
  const nextById: Record<string, A2uiComponentNode> = { ...existingById };
  const nextOrder = [...existingOrder];
  for (const comp of incoming) {
    if (!Object.prototype.hasOwnProperty.call(nextById, comp.id)) {
      nextOrder.push(comp.id);
    }
    nextById[comp.id] = comp;
  }
  const rootId = Object.prototype.hasOwnProperty.call(nextById, 'root')
    ? 'root'
    : nextOrder[0] || 'root';
  return { componentsById: nextById, componentOrder: nextOrder, rootId };
}

export function applyA2uiMessage(
  state: A2uiStoreState,
  rawMessage: unknown,
  nowMs = Date.now()
): A2uiStoreState {
  const validated = validateA2uiMessage(rawMessage);
  if (!validated.ok || !validated.message) {
    return appendError(state, validated.error || sanitizeA2uiError('Invalid A2UI message'));
  }

  const msg: A2uiAgentToRendererMessage = validated.message;

  if ('createSurface' in msg) {
    const cs = msg.createSurface;
    const merged = mergeComponents({}, [], cs.components || []);
    const nextSurface: A2uiSurfaceState = {
      surfaceId: cs.surfaceId,
      catalogId: cs.catalogId,
      sendDataModel: Boolean(cs.sendDataModel),
      rootId: merged.rootId,
      componentsById: merged.componentsById,
      componentOrder: merged.componentOrder,
      dataModel: cs.dataModel || {},
      metadata: cs['@metadata'] || {},
      updatedAt: nowMs,
    };
    const nextOrder = state.surfaceOrder.includes(cs.surfaceId)
      ? state.surfaceOrder
      : [...state.surfaceOrder, cs.surfaceId];
    return {
      ...state,
      surfaces: { ...state.surfaces, [cs.surfaceId]: nextSurface },
      surfaceOrder: nextOrder,
    };
  }

  if ('updateComponents' in msg) {
    const uc = msg.updateComponents;
    const existing = Object.prototype.hasOwnProperty.call(state.surfaces, uc.surfaceId)
      ? state.surfaces[uc.surfaceId]
      : undefined;
    if (!existing) {
      return appendError(state, {
        code: 'INVALID_COMPONENT_GRAPH',
        surfaceId: uc.surfaceId,
        message: `Cannot updateComponents on unknown surface "${uc.surfaceId}".`,
      });
    }
    const merged = mergeComponents(existing.componentsById, existing.componentOrder, uc.components);
    const updatedSurface: A2uiSurfaceState = {
      ...existing,
      rootId: merged.rootId,
      componentsById: merged.componentsById,
      componentOrder: merged.componentOrder,
      updatedAt: nowMs,
    };
    return {
      ...state,
      surfaces: { ...state.surfaces, [uc.surfaceId]: updatedSurface },
    };
  }

  if ('updateDataModel' in msg) {
    const ud = msg.updateDataModel;
    const existing = Object.prototype.hasOwnProperty.call(state.surfaces, ud.surfaceId)
      ? state.surfaces[ud.surfaceId]
      : undefined;
    if (!existing) {
      return appendError(state, {
        code: 'INVALID_POINTER',
        surfaceId: ud.surfaceId,
        message: `Cannot updateDataModel on unknown surface "${ud.surfaceId}".`,
      });
    }
    const applied = setByJsonPointerImmutable(existing.dataModel, ud.path, ud.value);
    if (!applied.ok) {
      return appendError(state, {
        code: 'INVALID_POINTER',
        surfaceId: ud.surfaceId,
        path: ud.path,
        message: applied.error || 'Failed to update data model.',
      });
    }
    return {
      ...state,
      surfaces: {
        ...state.surfaces,
        [ud.surfaceId]: { ...existing, dataModel: applied.dataModel, updatedAt: nowMs },
      },
    };
  }

  if ('deleteSurface' in msg) {
    const { surfaceId } = msg.deleteSurface;
    if (!Object.prototype.hasOwnProperty.call(state.surfaces, surfaceId)) {
      return state;
    }
    const nextSurfaces = { ...state.surfaces };
    delete nextSurfaces[surfaceId];
    return {
      ...state,
      surfaces: nextSurfaces,
      surfaceOrder: state.surfaceOrder.filter((id) => id !== surfaceId),
    };
  }

  return state;
}

export function applyA2uiMessages(
  state: A2uiStoreState,
  messages: ReadonlyArray<unknown>,
  nowMs = Date.now()
): A2uiStoreState {
  let cursor = state;
  for (const msg of messages) {
    cursor = applyA2uiMessage(cursor, msg, nowMs);
  }
  return cursor;
}

export function isPathBinding(value: unknown): value is A2uiPathBinding {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>)['@path'] === 'string'
  );
}

export function resolveA2uiValue<T = unknown>(
  value: unknown,
  dataModel: Readonly<Record<string, unknown>>
): T {
  if (isPathBinding(value)) {
    return getByJsonPointer(dataModel, value['@path']) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveA2uiValue(item, dataModel)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = resolveA2uiValue(v, dataModel);
    }
    return out as T;
  }
  return value as T;
}

export function buildA2uiUserActionMessage(params: {
  readonly surface: A2uiSurfaceState;
  readonly sourceComponentId: string;
  readonly actionName: string;
  readonly rawContext?: Readonly<Record<string, unknown>>;
  readonly timestamp?: string;
}): A2uiUserActionMessage {
  const resolvedContext = params.rawContext
    ? resolveA2uiValue<Record<string, unknown>>(params.rawContext, params.surface.dataModel)
    : {};
  return {
    version: A2UI_PROTOCOL_VERSION,
    action: {
      name: params.actionName,
      surfaceId: params.surface.surfaceId,
      sourceComponentId: params.sourceComponentId,
      timestamp: params.timestamp || new Date().toISOString(),
      context: resolvedContext,
    },
  };
}

export interface ParsedA2uiStreamResult {
  readonly remainder: string;
  readonly events: readonly Record<string, unknown>[];
  readonly parseErrors: readonly A2uiSafeError[];
}

/**
 * Incremental parser supporting both SSE (`data: {...}\n\n`) and raw JSONL (`{...}\n`) chunks.
 * Ignores SSE comment keepalives (`: ping`) and `[DONE]` markers cleanly.
 */
export function parseA2uiStreamChunk(
  previousBuffer: string,
  incomingChunk: string
): ParsedA2uiStreamResult {
  const combined = previousBuffer + incomingChunk;
  const lines = combined.split(/\r?\n/);
  const remainder = lines.pop() ?? '';
  const events: Record<string, unknown>[] = [];
  const parseErrors: A2uiSafeError[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('event:') || trimmed.startsWith('id:')) {
      continue;
    }
    const jsonText = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!jsonText || jsonText === '[DONE]') continue;
    try {
      const parsed = JSON.parse(jsonText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        events.push(parsed as Record<string, unknown>);
      }
    } catch (err) {
      parseErrors.push(sanitizeA2uiError(err));
    }
  }

  return { remainder, events, parseErrors };
}
