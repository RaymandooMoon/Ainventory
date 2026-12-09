import { GoogleGenAI } from '@google/genai';

export const GEMINI_TELEMETRY_USER_AGENT = 'aistudio-build';
export const NANO_BANANA_3_MODEL = 'gemini-nano-banana-3';
export const NANO_BANANA_3_API_VERSION = 'v1beta';

let cachedClient = null;
let cachedApiKey = '';

function readTrimmedEnv(name) {
  const val = process.env[name];
  return typeof val === 'string' ? val.trim() : '';
}

/**
 * Returns true when the requested Gemini model ID targets the Nano Banana 3 family.
 */
export function isNanoBanana3Model(model) {
  const clean = String(model || '')
    .trim()
    .toLowerCase();
  return clean === NANO_BANANA_3_MODEL || clean.startsWith(`${NANO_BANANA_3_MODEL}-`);
}

/**
 * Builds per-request httpOptions pinned to `v1beta` for Nano Banana 3 features
 * (`imageConfig.background: 'TRANSPARENT'`, `8K`, `imageConfig.task`) while preserving
 * the `aistudio-build` telemetry User-Agent header.
 */
export function buildNanoBanana3HttpOptions() {
  return {
    apiVersion: NANO_BANANA_3_API_VERSION,
    headers: {
      'User-Agent': GEMINI_TELEMETRY_USER_AGENT,
    },
  };
}

/**
 * Resolves the server-side Gemini API key strictly from server environment variables.
 */
export function getServerGeminiApiKey() {
  return (
    readTrimmedEnv('GEMINI_API_KEY') ||
    readTrimmedEnv('GOOGLE_API_KEY') ||
    readTrimmedEnv('GOOGLE_GENAI_API_KEY') ||
    ''
  );
}

/**
 * Returns a shared server-side GoogleGenAI SDK client configured with telemetry headers.
 */
export function getServerGeminiClient(explicitApiKey = '') {
  const apiKey = String(explicitApiKey || '').trim() || getServerGeminiApiKey();
  if (!apiKey) return null;
  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }
  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': GEMINI_TELEMETRY_USER_AGENT,
      },
    },
  });
  return cachedClient;
}
