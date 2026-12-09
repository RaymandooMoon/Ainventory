/**
 * src/a2ui/a2uiPointer.ts
 * ---------------------------------------------------------------------------
 * Safe RFC 6901 JSON Pointer resolver & immutable updater for A2UI 1.0 Data Models.
 *
 * Security & Spec Invariants:
 *   - Strictly blocks prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 *   - Pure copy-on-write updates (never mutates input objects or arrays).
 *   - Implements A2UI 1.0 explicit-null deletion semantics when updating non-root paths.
 */

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_POINTER_DEPTH = 16;

export interface ParsedJsonPointer {
  readonly ok: boolean;
  readonly segments: readonly string[];
  readonly error?: string;
}

function unescapeSegment(raw: string): string {
  return raw.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function parseJsonPointer(rawPath: string): ParsedJsonPointer {
  if (typeof rawPath !== 'string') {
    return { ok: false, segments: [], error: 'JSON Pointer must be a string.' };
  }
  const trimmed = rawPath.trim();
  if (trimmed === '' || trimmed === '/') {
    return { ok: true, segments: [] };
  }
  if (!trimmed.startsWith('/')) {
    return { ok: false, segments: [], error: 'JSON Pointer must start with "/".' };
  }
  const rawSegments = trimmed.slice(1).split('/');
  if (rawSegments.length > MAX_POINTER_DEPTH) {
    return { ok: false, segments: [], error: 'JSON Pointer exceeds maximum depth.' };
  }
  const segments: string[] = [];
  for (const part of rawSegments) {
    const decoded = unescapeSegment(part);
    if (!decoded || FORBIDDEN_SEGMENTS.has(decoded)) {
      return { ok: false, segments: [], error: 'JSON Pointer contains a forbidden or empty segment.' };
    }
    segments.push(decoded);
  }
  return { ok: true, segments };
}

export function getByJsonPointer(
  root: Readonly<Record<string, unknown>>,
  rawPath: string
): unknown {
  const parsed = parseJsonPointer(rawPath);
  if (!parsed.ok) return undefined;
  let cursor: unknown = root;
  for (const segment of parsed.segments) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return undefined;
    }
    if (Array.isArray(cursor)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cursor.length) return undefined;
      cursor = cursor[idx];
    } else {
      const rec = cursor as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, segment)) return undefined;
      cursor = rec[segment];
    }
  }
  return cursor;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function setRecursive(
  node: unknown,
  segments: readonly string[],
  depth: number,
  value: unknown
): Record<string, unknown> {
  const currentObj: Record<string, unknown> = isPlainObject(node) ? { ...node } : {};
  const key = segments[depth];
  if (depth === segments.length - 1) {
    // A2UI 1.0 spec: explicit null deletes the property from the data model
    if (value === null) {
      delete currentObj[key];
      return currentObj;
    }
    currentObj[key] = value;
    return currentObj;
  }
  const nextChild = Object.prototype.hasOwnProperty.call(currentObj, key)
    ? currentObj[key]
    : undefined;
  currentObj[key] = setRecursive(nextChild, segments, depth + 1, value);
  return currentObj;
}

export function setByJsonPointerImmutable(
  root: Readonly<Record<string, unknown>>,
  rawPath: string,
  value: unknown
): { readonly ok: boolean; readonly dataModel: Readonly<Record<string, unknown>>; readonly error?: string } {
  const parsed = parseJsonPointer(rawPath);
  if (!parsed.ok) {
    return { ok: false, dataModel: root, error: parsed.error };
  }
  if (parsed.segments.length === 0) {
    if (value === null) {
      return { ok: true, dataModel: {} };
    }
    if (!isPlainObject(value)) {
      return {
        ok: false,
        dataModel: root,
        error: 'Root updateDataModel value must be a JSON object or null.',
      };
    }
    return { ok: true, dataModel: sanitizePlainRecord(value) };
  }
  const sanitizedVal = sanitizeUnknownValue(value, 0);
  const updated = setRecursive(root, parsed.segments, 0, sanitizedVal);
  return { ok: true, dataModel: updated };
}

export function sanitizeUnknownValue(val: unknown, depth = 0): unknown {
  if (depth > MAX_POINTER_DEPTH) return null;
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeUnknownValue(item, depth + 1));
  }
  if (isPlainObject(val)) {
    return sanitizePlainRecord(val, depth + 1);
  }
  return val;
}

export function sanitizePlainRecord(
  input: Readonly<Record<string, unknown>>,
  depth = 0
): Record<string, unknown> {
  if (depth > MAX_POINTER_DEPTH) return {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (FORBIDDEN_SEGMENTS.has(key)) continue;
    out[key] = sanitizeUnknownValue(val, depth + 1);
  }
  return out;
}
