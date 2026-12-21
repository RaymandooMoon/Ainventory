// Environment / .env resolution for Gemini + Vertex and turnaround generation knobs.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../db.js';
import { getServerGeminiApiKey } from '../geminiClient.js';
import {
  DEFAULT_GEMINI_VTON_MODEL,
  FALLBACK_GEMINI_VTON_MODEL,
  LEGACY_GEMINI_VTON_MODEL,
  VALID_SHEET_IMAGE_SIZES,
  VALID_THINKING_LEVELS,
} from './constants.js';

export function resolveTurnaroundSheetImageSize() {
  const raw = String(readServerEnvVar('GEMINI_VTON_SHEET_IMAGE_SIZE') || '2K')
    .trim()
    .toUpperCase();
  return VALID_SHEET_IMAGE_SIZES.has(raw) ? raw : '2K';
}

export function resolveVtonNativeAlphaEnabled() {
  const raw = String(readServerEnvVar('GEMINI_VTON_NATIVE_ALPHA') || '')
    .trim()
    .toLowerCase();
  if (!raw) return true;
  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no' || raw === 'disabled') {
    return false;
  }
  return true;
}

export function resolveTurnaroundThinkingLevel() {
  const raw = String(readServerEnvVar('GEMINI_VTON_THINKING_LEVEL') || 'MINIMAL')
    .trim()
    .toUpperCase();
  if (raw === 'OFF' || raw === 'NONE' || raw === 'DISABLED') {
    return null;
  }
  if (raw === 'AUTO' || raw === 'DEFAULT') {
    return 'MINIMAL';
  }
  return VALID_THINKING_LEVELS.has(raw) ? raw : 'MINIMAL';
}

/** @type {Map<string, { mtimeMs: number, values: Record<string, string> }>} */
const dotEnvCache = new Map();

function parseDotEnvContent(content) {
  /** @type {Record<string, string>} */
  const parsed = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = withoutExport.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    } else {
      const commentIdx = val.indexOf(' #');
      if (commentIdx >= 0) {
        val = val.slice(0, commentIdx).trim();
      }
    }
    if (val) {
      parsed[key] = val;
    }
  }
  return parsed;
}

function readLocalDotEnvMap() {
  /** @type {Record<string, string>} */
  const merged = {};
  const candidates = [path.join(ROOT_DIR, '.env'), path.join(ROOT_DIR, '.env.local')];
  for (const filePath of candidates) {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > 256 * 1024) continue;
      const cached = dotEnvCache.get(filePath);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        Object.assign(merged, cached.values);
        continue;
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const values = parseDotEnvContent(raw);
      dotEnvCache.set(filePath, { mtimeMs: stat.mtimeMs, values });
      Object.assign(merged, values);
    } catch {
      // ignore missing or unreadable .env files
    }
  }
  return merged;
}

function readServerEnvVar(key) {
  const direct = process.env[key];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const localMap = readLocalDotEnvMap();
  const fromFile = localMap[key];
  return typeof fromFile === 'string' ? fromFile.trim() : '';
}

export function resolveGeminiApiKey() {
  return getServerGeminiApiKey();
}

export function resolveVertexAiConfig() {
  const customEndpoint = readServerEnvVar('VERTEX_AI_ENDPOINT');
  const project =
    readServerEnvVar('VERTEX_AI_PROJECT') || readServerEnvVar('GOOGLE_CLOUD_PROJECT');
  const location = readServerEnvVar('VERTEX_AI_LOCATION') || 'us-central1';
  const accessToken = readServerEnvVar('VERTEX_AI_ACCESS_TOKEN');
  const apiKey = readServerEnvVar('VERTEX_AI_API_KEY');

  if (customEndpoint && (accessToken || apiKey)) {
    return { enabled: true, customEndpoint, project, location, accessToken, apiKey };
  }
  if (project && (accessToken || apiKey)) {
    return { enabled: true, customEndpoint: '', project, location, accessToken, apiKey };
  }
  return { enabled: false, customEndpoint: '', project: '', location, accessToken: '', apiKey: '' };
}

export function resolveGeminiModelChain(options = {}) {
  const preferFallbackModel = Boolean(options?.preferFallbackModel);
  const envModel = readServerEnvVar('GEMINI_VTON_MODEL');
  const candidates = preferFallbackModel
    ? [
        FALLBACK_GEMINI_VTON_MODEL,
        envModel,
        DEFAULT_GEMINI_VTON_MODEL,
        LEGACY_GEMINI_VTON_MODEL,
      ].filter(Boolean)
    : [
        envModel,
        DEFAULT_GEMINI_VTON_MODEL,
        LEGACY_GEMINI_VTON_MODEL,
        FALLBACK_GEMINI_VTON_MODEL,
      ].filter(Boolean);
  return [...new Set(candidates)];
}
