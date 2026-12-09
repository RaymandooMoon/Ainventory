/**
 * src/a2ui/a2uiValidator.ts
 * ---------------------------------------------------------------------------
 * Fail-closed A2UI 1.0 message validator, authorized garment hydrator, and
 * stack-trace-free error sanitizer.
 *
 * Security Invariants:
 *   - Rejects unknown protocol versions, unapproved catalogs, unapproved components,
 *     v0.9 deprecated `theme`/`primaryColor` keys, unsafe URLs, and oversized graphs.
 *   - Hydrates garment references strictly from the authenticated user's authorized
 *     closet map so LLMs cannot forge image URLs or reference foreign closet items.
 *   - Strips V8 stack traces and internal paths from emitted A2UI errors.
 */

import {
  ATELIER_APPROVED_CATALOG_IDS,
  ATELIER_COMPONENT_ALLOWLIST,
  canInvokeAtelierFunction,
  isSafeA2uiUrl,
} from './a2uiCatalogSpec.ts';
import { parseJsonPointer, sanitizePlainRecord, sanitizeUnknownValue } from './a2uiPointer.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiAgentToRendererMessage,
  type A2uiComponentNode,
  type A2uiSafeError,
  type AtelierComponentType,
  type AuthorizedGarmentSummary,
} from './a2uiTypes.ts';

const VALID_ID_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const FORBIDDEN_ID_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_COMPONENTS_PER_MESSAGE = 80;
const MAX_STRING_LEN = 2000;
const URL_PROP_KEYS = new Set(['href', 'url', 'src', 'imageUrl', 'image_url', 'runUrl']);

function isValidA2uiId(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return VALID_ID_RE.test(trimmed) && !FORBIDDEN_ID_KEYS.has(trimmed);
}

function validateDataModelUrls(
  val: unknown,
  surfaceId: string,
  propPath: string,
  keyName: string,
  depth = 0
): A2uiSafeError | null {
  if (depth > 10) {
    return makeError('INVALID_COMPONENT_GRAPH', 'Data model nesting exceeds limit.', {
      surfaceId,
      path: propPath,
    });
  }
  if (typeof val === 'string') {
    if (URL_PROP_KEYS.has(keyName) && val.trim() && !isSafeA2uiUrl(val)) {
      return makeError('UNSAFE_URL', `Unsafe URL rejected in dataModel for "${keyName}".`, {
        surfaceId,
        path: propPath,
      });
    }
    return null;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) {
      const err = validateDataModelUrls(val[i], surfaceId, `${propPath}/${i}`, keyName, depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (isRecord(val)) {
    for (const [k, v] of Object.entries(val)) {
      const err = validateDataModelUrls(v, surfaceId, `${propPath}/${k}`, k, depth + 1);
      if (err) return err;
    }
  }
  return null;
}

export interface A2uiValidationResult {
  readonly ok: boolean;
  readonly message?: A2uiAgentToRendererMessage;
  readonly error?: A2uiSafeError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function makeError(
  code: A2uiSafeError['code'],
  message: string,
  extra?: { readonly surfaceId?: string; readonly path?: string }
): A2uiSafeError {
  return {
    code,
    message: String(message || 'Validation failed').slice(0, 240),
    ...(extra?.surfaceId ? { surfaceId: extra.surfaceId } : {}),
    ...(extra?.path ? { path: extra.path } : {}),
  };
}

/**
 * Strips V8 stack traces and local file paths from errors before surfacing or logging
 * (guards against upstream A2UI SDK stack-trace disclosure patterns).
 */
export function sanitizeA2uiError(err: unknown, surfaceId?: string): A2uiSafeError {
  if (isRecord(err) && typeof err.code === 'string' && typeof err.message === 'string') {
    const cleanMsg = err.message.replace(/\s+at\s+[^\n]+/g, '').replace(/(?:file:\/\/)?\/[^\s)]+/g, '[path]');
    return makeError(err.code as A2uiSafeError['code'], cleanMsg, {
      surfaceId: typeof err.surfaceId === 'string' ? err.surfaceId : surfaceId,
      path: typeof err.path === 'string' ? err.path : undefined,
    });
  }
  const raw = err instanceof Error ? err.message : String(err || 'Unexpected A2UI error');
  const scrubbed = raw
    .split(/\r?\n/)[0]
    .replace(/(?:file:\/\/)?\/[^\s)]+/g, '[path]')
    .trim();
  return makeError('RUNTIME_ERROR', scrubbed || 'Unexpected A2UI error', { surfaceId });
}

function validateComponentNode(
  raw: unknown,
  surfaceId: string,
  index: number
): { readonly ok: boolean; readonly node?: A2uiComponentNode; readonly error?: A2uiSafeError } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      error: makeError('VALIDATION_FAILED', 'Component entry must be an object.', {
        surfaceId,
        path: `/components/${index}`,
      }),
    };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!isValidA2uiId(id)) {
    return {
      ok: false,
      error: makeError('INVALID_COMPONENT_GRAPH', `Invalid component id at index ${index}.`, {
        surfaceId,
        path: `/components/${index}/id`,
      }),
    };
  }
  const componentName = typeof raw.component === 'string' ? raw.component.trim() : '';
  if (!ATELIER_COMPONENT_ALLOWLIST.has(componentName as AtelierComponentType)) {
    return {
      ok: false,
      error: makeError('UNAPPROVED_COMPONENT', `Component "${componentName}" is not in Atelier catalog.`, {
        surfaceId,
        path: `/components/${index}/component`,
      }),
    };
  }

  const validateNested = (
    val: unknown,
    propPath: string,
    keyName: string,
    depth: number
  ): A2uiSafeError | null => {
    if (depth > 8) {
      return makeError('INVALID_COMPONENT_GRAPH', 'Component property nesting exceeds limit.', {
        surfaceId,
        path: propPath,
      });
    }
    if (typeof val === 'string') {
      if (URL_PROP_KEYS.has(keyName) && val.trim() && !isSafeA2uiUrl(val)) {
        return makeError('UNSAFE_URL', `Unsafe URL rejected for property "${keyName}".`, {
          surfaceId,
          path: propPath,
        });
      }
      if (val.length > MAX_STRING_LEN) {
        return makeError('VALIDATION_FAILED', `Property "${keyName}" exceeds max length.`, {
          surfaceId,
          path: propPath,
        });
      }
      return null;
    }
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i += 1) {
        const err = validateNested(val[i], `${propPath}/${i}`, keyName, depth + 1);
        if (err) return err;
      }
      return null;
    }
    if (isRecord(val)) {
      for (const [childKey, childVal] of Object.entries(val)) {
        const err = validateNested(childVal, `${propPath}/${childKey}`, childKey, depth + 1);
        if (err) return err;
      }
    }
    return null;
  };

  for (const [key, val] of Object.entries(raw)) {
    const nestedErr = validateNested(val, `/components/${index}/${key}`, key, 0);
    if (nestedErr) return { ok: false, error: nestedErr };
  }

  const sanitized = sanitizePlainRecord(raw);
  return { ok: true, node: { ...sanitized, id, component: componentName as AtelierComponentType } };
}

function validateComponentsList(
  rawList: unknown,
  surfaceId: string
): { readonly ok: boolean; readonly components?: readonly A2uiComponentNode[]; readonly error?: A2uiSafeError } {
  if (!Array.isArray(rawList)) {
    return {
      ok: false,
      error: makeError('VALIDATION_FAILED', 'components must be an array.', { surfaceId }),
    };
  }
  if (rawList.length > MAX_COMPONENTS_PER_MESSAGE) {
    return {
      ok: false,
      error: makeError('INVALID_COMPONENT_GRAPH', 'Component list exceeds maximum count (80).', {
        surfaceId,
      }),
    };
  }
  const out: A2uiComponentNode[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const res = validateComponentNode(rawList[i], surfaceId, i);
    if (!res.ok || !res.node) return { ok: false, error: res.error };
    out.push(res.node);
  }
  return { ok: true, components: out };
}

export function validateA2uiMessage(
  raw: unknown,
  options: { readonly approvedCatalogIds?: ReadonlySet<string> } = {}
): A2uiValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, error: makeError('INVALID_ENVELOPE', 'A2UI message must be a JSON object.') };
  }
  if (raw.version !== A2UI_PROTOCOL_VERSION) {
    return {
      ok: false,
      error: makeError(
        'UNSUPPORTED_VERSION',
        `Expected A2UI protocol version "${A2UI_PROTOCOL_VERSION}".`
      ),
    };
  }

  const allowedCatalogs = options.approvedCatalogIds || ATELIER_APPROVED_CATALOG_IDS;

  if (isRecord(raw.createSurface)) {
    const cs = raw.createSurface;
    const surfaceId = typeof cs.surfaceId === 'string' ? cs.surfaceId.trim() : '';
    const catalogId = typeof cs.catalogId === 'string' ? cs.catalogId.trim() : '';
    if (!isValidA2uiId(surfaceId)) {
      return { ok: false, error: makeError('INVALID_ENVELOPE', 'Invalid createSurface.surfaceId.') };
    }
    if (!allowedCatalogs.has(catalogId)) {
      return {
        ok: false,
        error: makeError('UNAPPROVED_CATALOG', `Catalog "${catalogId}" is not approved.`, {
          surfaceId,
        }),
      };
    }
    // A2UI 1.0 strictly removes v0.9 theme & primaryColor injection
    if ('theme' in cs || 'primaryColor' in cs) {
      return {
        ok: false,
        error: makeError('VALIDATION_FAILED', 'A2UI 1.0 forbids external theme/primaryColor overrides.', {
          surfaceId,
        }),
      };
    }

    let components: readonly A2uiComponentNode[] | undefined;
    if (cs.components !== undefined) {
      const compRes = validateComponentsList(cs.components, surfaceId);
      if (!compRes.ok) return { ok: false, error: compRes.error };
      components = compRes.components;
    }
    const dataModel = isRecord(cs.dataModel) ? sanitizePlainRecord(cs.dataModel) : undefined;
    if (dataModel) {
      const urlErr = validateDataModelUrls(dataModel, surfaceId, '/dataModel', '', 0);
      if (urlErr) return { ok: false, error: urlErr };
    }
    const metadata = isRecord(cs['@metadata']) ? sanitizePlainRecord(cs['@metadata']) : undefined;

    return {
      ok: true,
      message: {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId,
          catalogId,
          sendDataModel: Boolean(cs.sendDataModel),
          ...(components ? { components } : {}),
          ...(dataModel ? { dataModel } : {}),
          ...(metadata ? { '@metadata': metadata } : {}),
        },
      },
    };
  }

  if (isRecord(raw.updateComponents)) {
    const uc = raw.updateComponents;
    const surfaceId = typeof uc.surfaceId === 'string' ? uc.surfaceId.trim() : '';
    if (!isValidA2uiId(surfaceId)) {
      return { ok: false, error: makeError('INVALID_ENVELOPE', 'Invalid updateComponents.surfaceId.') };
    }
    const compRes = validateComponentsList(uc.components, surfaceId);
    if (!compRes.ok || !compRes.components) return { ok: false, error: compRes.error };
    return {
      ok: true,
      message: {
        version: A2UI_PROTOCOL_VERSION,
        updateComponents: { surfaceId, components: compRes.components },
      },
    };
  }

  if (isRecord(raw.updateDataModel)) {
    const ud = raw.updateDataModel;
    const surfaceId = typeof ud.surfaceId === 'string' ? ud.surfaceId.trim() : '';
    if (!isValidA2uiId(surfaceId)) {
      return { ok: false, error: makeError('INVALID_ENVELOPE', 'Invalid updateDataModel.surfaceId.') };
    }
    const rawPath = typeof ud.path === 'string' ? ud.path : '';
    const parsedPtr = rawPath ? parseJsonPointer(rawPath) : { ok: false, segments: [] as string[] };
    if (!parsedPtr.ok) {
      return {
        ok: false,
        error: makeError('INVALID_POINTER', 'Invalid JSON Pointer in updateDataModel.path.', {
          surfaceId,
        }),
      };
    }
    if (!Object.prototype.hasOwnProperty.call(ud, 'value')) {
      return {
        ok: false,
        error: makeError('VALIDATION_FAILED', 'A2UI 1.0 requires an explicit value field on updateDataModel.', {
          surfaceId,
          path: rawPath,
        }),
      };
    }
    const cleanVal = sanitizeUnknownValue(ud.value, 0);
    const leafKey = parsedPtr.segments.length > 0 ? parsedPtr.segments[parsedPtr.segments.length - 1] : '';
    const urlErr = validateDataModelUrls(cleanVal, surfaceId, rawPath, leafKey, 0);
    if (urlErr) return { ok: false, error: urlErr };
    return {
      ok: true,
      message: {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: { surfaceId, path: rawPath, value: cleanVal },
      },
    };
  }

  if (isRecord(raw.deleteSurface)) {
    const surfaceId = typeof raw.deleteSurface.surfaceId === 'string' ? raw.deleteSurface.surfaceId.trim() : '';
    if (!isValidA2uiId(surfaceId)) {
      return { ok: false, error: makeError('INVALID_ENVELOPE', 'Invalid deleteSurface.surfaceId.') };
    }
    return {
      ok: true,
      message: { version: A2UI_PROTOCOL_VERSION, deleteSurface: { surfaceId } },
    };
  }

  if (isRecord(raw.callRendererFunction)) {
    const call = raw.callRendererFunction;
    const surfaceId = typeof call.surfaceId === 'string' ? call.surfaceId.trim() : '';
    const functionCallId = typeof call.functionCallId === 'string' ? call.functionCallId.trim() : '';
    const fnExpr = isRecord(call.callFunction) ? call.callFunction : null;
    const fnName = fnExpr && typeof fnExpr['@call'] === 'string' ? fnExpr['@call'].trim() : '';
    if (!isValidA2uiId(surfaceId) || !functionCallId || !fnName) {
      return {
        ok: false,
        error: makeError('INVALID_ENVELOPE', 'Malformed callRendererFunction message.', { surfaceId }),
      };
    }
    const perm = canInvokeAtelierFunction(fnName, 'agent', false);
    if (!perm.ok) {
      return {
        ok: false,
        error: makeError(perm.code || 'CALLER_FORBIDDEN', perm.reason || 'Function call forbidden.', {
          surfaceId,
        }),
      };
    }
    return {
      ok: true,
      message: {
        version: A2UI_PROTOCOL_VERSION,
        callRendererFunction: {
          surfaceId,
          functionCallId,
          callFunction: {
            '@call': fnName,
            ...(typeof fnExpr?.catalogId === 'string' ? { catalogId: fnExpr.catalogId } : {}),
            ...(isRecord(fnExpr?.args) ? { args: sanitizePlainRecord(fnExpr.args) } : {}),
          },
        },
      },
    };
  }

  if (isRecord(raw.agentFunctionResponse)) {
    const resp = raw.agentFunctionResponse;
    const surfaceId = typeof resp.surfaceId === 'string' ? resp.surfaceId.trim() : '';
    const functionCallId = typeof resp.functionCallId === 'string' ? resp.functionCallId.trim() : '';
    if (!isValidA2uiId(surfaceId) || !functionCallId) {
      return { ok: false, error: makeError('INVALID_ENVELOPE', 'Malformed agentFunctionResponse.') };
    }
    return {
      ok: true,
      message: {
        version: A2UI_PROTOCOL_VERSION,
        agentFunctionResponse: {
          surfaceId,
          functionCallId,
          ...(resp.result !== undefined ? { result: sanitizeUnknownValue(resp.result, 0) } : {}),
          ...(resp.error !== undefined ? { error: sanitizeA2uiError(resp.error, surfaceId) } : {}),
        },
      },
    };
  }

  return {
    ok: false,
    error: makeError('INVALID_ENVELOPE', 'Unrecognized A2UI 1.0 message payload.'),
  };
}

/**
 * Hydrates authorized garment summaries strictly from `allowedGarments` (user's owned/shared closet).
 * Any garment ID not in `allowedGarments` is dropped and any LLM-invented `image_url` is overwritten.
 */
export function hydrateAuthorizedGarmentsInDataModel(
  dataModel: Readonly<Record<string, unknown>>,
  allowedGarments: ReadonlyMap<number, AuthorizedGarmentSummary>
): Record<string, unknown> {
  const clean = sanitizePlainRecord(dataModel);

  const hydrateList = (rawIds: unknown): AuthorizedGarmentSummary[] => {
    if (!Array.isArray(rawIds)) return [];
    const seen = new Set<number>();
    const out: AuthorizedGarmentSummary[] = [];
    for (const entry of rawIds) {
      const idNum =
        typeof entry === 'number' || typeof entry === 'string'
          ? Number(entry)
          : isRecord(entry)
            ? Number(entry.id ?? entry.garmentId)
            : NaN;
      if (!Number.isSafeInteger(idNum) || idNum <= 0 || seen.has(idNum)) continue;
      const found = allowedGarments.get(idNum);
      if (!found) continue;
      seen.add(idNum);
      out.push({
        id: found.id,
        name: found.name,
        brand: found.brand || '',
        category: found.category || 'top',
        subcategory: found.subcategory || '',
        color_name: found.color_name || '',
        image_url: found.image_url && isSafeA2uiUrl(found.image_url) ? found.image_url : null,
        wear_count: Math.max(0, Number(found.wear_count || 0)),
        price: Math.max(0, Number(found.price || 0)),
        ...(found.rarity ? { rarity: { ...found.rarity } } : {}),
        ...({ rarityTier: String(found.rarity?.tier || 'normal').toLowerCase() } as Record<string, unknown>),
      });
    }
    return out;
  };

  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!isRecord(node)) return node;
    const dropUnauthorizedSwap =
      Object.prototype.hasOwnProperty.call(node, 'swapGarmentId') &&
      hydrateList([node.swapGarmentId]).length === 0;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === 'garmentIds' || k === 'suggestedGarmentIds') {
        const hydrated = hydrateList(v);
        next[k] = hydrated.map((g) => g.id);
        next.garments = hydrated;
      } else if (k === 'garmentId') {
        const hydrated = hydrateList([v]);
        if (hydrated.length > 0) {
          next.garmentId = hydrated[0].id;
          next.garment = hydrated[0];
        }
      } else if (k === 'topSimilarGarmentId') {
        const hydrated = hydrateList([v]);
        next.topSimilarGarmentId = hydrated.length > 0 ? hydrated[0].id : null;
      } else if (k === 'swapGarmentId') {
        const hydrated = hydrateList([v]);
        if (hydrated.length > 0) {
          next.swapGarmentId = hydrated[0].id;
        }
      } else if (k === 'swapLabel' && dropUnauthorizedSwap) {
        continue;
      } else if (k === 'garment' && isRecord(v)) {
        const hydrated = hydrateList([v]);
        next.garment = hydrated.length > 0 ? hydrated[0] : null;
      } else if (k === 'garments' && Array.isArray(v)) {
        next.garments = hydrateList(v);
      } else {
        next[k] = walk(v);
      }
    }
    return next;
  };

  return walk(clean) as Record<string, unknown>;
}
