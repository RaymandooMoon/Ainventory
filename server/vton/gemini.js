// Gemini / Vertex image request configs and the model fallback chain.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import { AI_CONSENT_REQUIRED_CODE, isAiConsentRequiredError } from '../aiProcessingConsent.js';
import { buildNanoBanana3HttpOptions, getServerGeminiClient, isNanoBanana3Model } from '../geminiClient.js';
import { recordGeminiUsage } from '../geminiUsageTelemetry.js';
import { inspectPngNativeTransparency, transcodePngToAlphaWebp } from '../pngAlphaUtils.js';
import { detectImageMimeType } from './packshot.js';
import { GEMINI_TIMEOUT_MS, LEGACY_GEMINI_VTON_MODEL, MAX_TOTAL_SYNTHESIS_MS } from './constants.js';
import { resolveTurnaroundSheetImageSize, resolveTurnaroundThinkingLevel, resolveVtonNativeAlphaEnabled } from './config.js';

function extractInlineImagePayloadFromGeminiResponse(payload) {
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  for (const candidate of candidates) {
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    for (const part of parts) {
      const inline = part?.inlineData || part?.inline_data;
      const rawData = inline?.data;
      if (typeof rawData !== 'string' || !rawData.trim()) continue;
      const cleanB64 = rawData.replace(/\s+/g, '');
      let buf;
      try {
        buf = Buffer.from(cleanB64, 'base64');
      } catch {
        continue;
      }
      const detectedMime = detectImageMimeType(buf);
      // 매직 바이트가 실제 이미지 형식과 맞지 않으면 응답 MIME 선언과 무관하게 제외한다.
      if (!detectedMime || buf.length === 0) continue;
      const nativeAlpha =
        detectedMime === 'image/png'
          ? Boolean(inspectPngNativeTransparency(buf).isNativeAlphaCutout)
          : false;
      return {
        buffer: buf,
        mimeType: detectedMime,
        dataUrl: `data:${detectedMime};base64,${cleanB64}`,
        nativeAlpha,
      };
    }
  }
  return null;
}

/**
 * Resolves the safe `thinkingLevel` for a specific Gemini image generation model:
 * - Nano Banana 3 (`gemini-nano-banana-3`): supports MINIMAL, MEDIUM, HIGH (maps LOW -> MINIMAL)
 * - Nano Banana 2.1 (`gemini-nano-banana-2.1`): supports MINIMAL, HIGH (rejects LOW/MEDIUM)
 * - Pro image models: passes configured thinkingLevel verbatim
 */
export function resolveEffectiveThinkingLevelForModel(model, rawThinkingLevel) {
  if (!rawThinkingLevel) return null;
  if (isNanoBanana3Model(model)) {
    if (rawThinkingLevel === 'LOW') return 'MINIMAL';
    if (
      rawThinkingLevel === 'MINIMAL' ||
      rawThinkingLevel === 'MEDIUM' ||
      rawThinkingLevel === 'HIGH'
    ) {
      return rawThinkingLevel;
    }
    return 'MINIMAL';
  }
  if (model === LEGACY_GEMINI_VTON_MODEL) {
    return rawThinkingLevel === 'MINIMAL' || rawThinkingLevel === 'HIGH'
      ? rawThinkingLevel
      : null;
  }
  return rawThinkingLevel;
}

/**
 * Builds the ordered list of Gemini `generateContent` image configuration strategies for a given model,
 * prioritizing Nano Banana 3 native RGBA transparency (`background: 'TRANSPARENT'`) and clamping
 * 8K resolution safely to 4K on legacy fallback models.
 */
export function buildGeminiImageRequestConfigs({
  model,
  isTurnaroundSheet = false,
  turnaroundLayout = 'turnaround_4x2',
  sheetImageSize = resolveTurnaroundSheetImageSize(),
  thinkingLevel = resolveTurnaroundThinkingLevel(),
  nativeAlpha = resolveVtonNativeAlphaEnabled(),
}) {
  const isNb3 = isNanoBanana3Model(model);
  const supportsImageSize =
    isNb3 ||
    model === LEGACY_GEMINI_VTON_MODEL ||
    model === 'gemini-3-pro-image' ||
    String(model || '').includes('pro-image');
  const is4x2Sheet = isTurnaroundSheet && turnaroundLayout !== 'turnaround_3x2';
  const aspectRatio = isTurnaroundSheet ? (is4x2Sheet ? '4:3' : '3:2') : '3:4';
  const targetImageSize = isTurnaroundSheet
    ? sheetImageSize === '8K' && !isNb3
      ? '4K'
      : sheetImageSize
    : '1K';
  const effectiveThinkingLevel = supportsImageSize
    ? resolveEffectiveThinkingLevelForModel(model, thinkingLevel)
    : null;
  const thinkingCfgObj = effectiveThinkingLevel
    ? { thinkingConfig: { thinkingLevel: effectiveThinkingLevel } }
    : {};
  const hasThinkingCfg = Boolean(thinkingCfgObj.thinkingConfig);
  const wantNativeAlpha = Boolean(isNb3 && nativeAlpha);

  if (!supportsImageSize) {
    return [
      {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio },
        nativeAlpha: false,
      },
      {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio },
        nativeAlpha: false,
      },
      {
        responseModalities: ['IMAGE'],
        nativeAlpha: false,
      },
      {
        responseModalities: ['TEXT', 'IMAGE'],
        nativeAlpha: false,
      },
    ];
  }

  const transparentStrategies = wantNativeAlpha
    ? [
        ...(hasThinkingCfg
          ? [
              {
                responseModalities: ['IMAGE'],
                imageConfig: {
                  aspectRatio,
                  imageSize: targetImageSize,
                  background: 'TRANSPARENT',
                },
                ...thinkingCfgObj,
                nativeAlpha: true,
              },
              {
                responseModalities: ['TEXT', 'IMAGE'],
                imageConfig: {
                  aspectRatio,
                  imageSize: targetImageSize,
                  background: 'TRANSPARENT',
                },
                ...thinkingCfgObj,
                nativeAlpha: true,
              },
            ]
          : []),
        {
          responseModalities: ['IMAGE'],
          imageConfig: {
            aspectRatio,
            imageSize: targetImageSize,
            background: 'TRANSPARENT',
          },
          nativeAlpha: true,
        },
        {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: {
            aspectRatio,
            imageSize: targetImageSize,
            background: 'TRANSPARENT',
          },
          nativeAlpha: true,
        },
      ]
    : [];

  const opaqueStrategies = [
    ...(hasThinkingCfg
      ? [
          {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio, imageSize: targetImageSize },
            ...thinkingCfgObj,
            nativeAlpha: false,
          },
          {
            responseModalities: ['TEXT', 'IMAGE'],
            imageConfig: { aspectRatio, imageSize: targetImageSize },
            ...thinkingCfgObj,
            nativeAlpha: false,
          },
        ]
      : []),
    {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio, imageSize: targetImageSize },
      nativeAlpha: false,
    },
    {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio, imageSize: targetImageSize },
      nativeAlpha: false,
    },
    {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio },
      nativeAlpha: false,
    },
    {
      responseModalities: ['IMAGE'],
      nativeAlpha: false,
    },
  ];

  return [...transparentStrategies, ...opaqueStrategies];
}

function buildVertexRequestTarget(model, vertexCfg, options = {}) {
  if (vertexCfg?.enabled) {
    const apiVer = isNanoBanana3Model(model) && options?.useBeta ? 'v1beta1' : 'v1';
    const baseUrl = vertexCfg.customEndpoint
      ? vertexCfg.customEndpoint.replace(/\{model\}/g, encodeURIComponent(model))
      : `https://${encodeURIComponent(vertexCfg.location)}-aiplatform.googleapis.com/${apiVer}/projects/${encodeURIComponent(vertexCfg.project)}/locations/${encodeURIComponent(vertexCfg.location)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    const url = vertexCfg.apiKey
      ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}key=${encodeURIComponent(vertexCfg.apiKey)}`
      : baseUrl;
    /** @type {Record<string, string>} */
    const headers = { 'Content-Type': 'application/json' };
    if (vertexCfg.accessToken) {
      headers.Authorization = `Bearer ${vertexCfg.accessToken}`;
    }
    return { url, headers };
  }
  return null;
}

function classifyGeminiHttpError(statusCode, errStatus, errMsg, generationConfig) {
  const combinedErr = `${errStatus} ${errMsg}`.toLowerCase();

  if (
    statusCode === 400 &&
    (combinedErr.includes('api key not valid') ||
      combinedErr.includes('api_key_invalid') ||
      combinedErr.includes('invalid api key'))
  ) {
    return { action: 'return', reason: 'gemini_invalid_api_key' };
  }

  // If a model version rejects `imageConfig` or `thinkingConfig`, retry seamlessly with the next fallback config
  if (statusCode === 400 && (generationConfig?.imageConfig || generationConfig?.thinkingConfig)) {
    return { action: 'continue', reason: null };
  }

  if (statusCode === 401 || statusCode === 403) {
    if (combinedErr.includes('leaked') || combinedErr.includes('blocked')) {
      return { action: 'return', reason: 'gemini_leaked_key' };
    }
    const isBilling =
      combinedErr.includes('billing') ||
      combinedErr.includes('paid') ||
      combinedErr.includes('billing_disabled');
    return {
      action: 'return',
      reason: isBilling ? 'gemini_billing_required' : `gemini_http_${statusCode}`,
    };
  }

  if (statusCode === 429) {
    const isZeroFreeQuota =
      combinedErr.includes('billing') ||
      combinedErr.includes('free_tier') ||
      combinedErr.includes('limit: 0') ||
      combinedErr.includes('limit:0');
    return {
      action: 'break',
      reason: isZeroFreeQuota ? 'gemini_billing_required' : 'gemini_http_429',
    };
  }

  return {
    action: 'break',
    reason: statusCode ? `gemini_http_${statusCode}` : null,
  };
}

function isFatalCredentialReason(reason) {
  return (
    reason === AI_CONSENT_REQUIRED_CODE ||
    reason === 'gemini_api_key_not_configured' ||
    reason === 'gemini_invalid_api_key' ||
    reason === 'gemini_leaked_key' ||
    reason === 'gemini_billing_required' ||
    reason === 'gemini_network_error' ||
    reason === 'gemini_timeout_budget_exceeded' ||
    reason === 'gemini_http_401' ||
    reason === 'gemini_http_403'
  );
}

/**
 * @param {any} partsOrBuilder
 * @param {string} apiKey
 * @param {string[]} modelChain
 * @param {any} [vertexCfg]
 * @param {{ turnaroundSheet?: boolean; turnaroundLayout?: string | null; assertLiveConsent?: (() => unknown) | null; onProviderCall?: (() => void) | null }} [options]
 */
async function generateWithGeminiModelChain(
  partsOrBuilder,
  apiKey,
  modelChain,
  vertexCfg = null,
  options = {}
) {
  const startedAt = Date.now();
  let lastReason = 'gemini_no_image_generated';
  const isTurnaroundSheet = Boolean(options?.turnaroundSheet);
  const geminiClient = apiKey ? getServerGeminiClient(apiKey) : null;
  const sheetImageSize = resolveTurnaroundSheetImageSize();
  const isUltraHighRes = isTurnaroundSheet && (sheetImageSize === '4K' || sheetImageSize === '8K');
  const maxTotalBudgetMs = isUltraHighRes
    ? Math.max(MAX_TOTAL_SYNTHESIS_MS, 300_000)
    : MAX_TOTAL_SYNTHESIS_MS;
  const perAttemptBudgetMs = isUltraHighRes
    ? Math.max(GEMINI_TIMEOUT_MS, 240_000)
    : GEMINI_TIMEOUT_MS;
  const partsCache = new Map();
  const resolveParts = (model, useNativeAlpha) => {
    if (typeof partsOrBuilder !== 'function') {
      return partsOrBuilder;
    }
    const lowResBlueprint = isNanoBanana3Model(model);
    const key = `${lowResBlueprint ? 'nb3' : 'legacy'}:${useNativeAlpha ? 'alpha' : 'opaque'}`;
    if (!partsCache.has(key)) {
      partsCache.set(
        key,
        partsOrBuilder({ model, nativeAlpha: useNativeAlpha, lowResBlueprint })
      );
    }
    return partsCache.get(key);
  };

  for (const model of modelChain) {
    const elapsed = Date.now() - startedAt;
    if (elapsed >= maxTotalBudgetMs) {
      lastReason = 'gemini_timeout_budget_exceeded';
      break;
    }
    const remainingTimeoutMs = Math.min(
      perAttemptBudgetMs,
      Math.max(5000, maxTotalBudgetMs - elapsed)
    );
    const isNb3 = isNanoBanana3Model(model);
    const requestConfigs = buildGeminiImageRequestConfigs({
      model,
      isTurnaroundSheet,
      turnaroundLayout: options?.turnaroundLayout,
      sheetImageSize,
      thinkingLevel: resolveTurnaroundThinkingLevel(),
      nativeAlpha: resolveVtonNativeAlphaEnabled(),
    });
    const vertexTarget = !geminiClient
      ? buildVertexRequestTarget(model, vertexCfg, {
          useBeta: isNb3 && (resolveVtonNativeAlphaEnabled() || sheetImageSize === '8K'),
        })
      : null;
    if (!geminiClient && !vertexTarget) {
      lastReason = 'gemini_api_key_not_configured';
      break;
    }

    for (let stratIdx = 0; stratIdx < requestConfigs.length; stratIdx += 1) {
      const strategy = requestConfigs[stratIdx];
      const { nativeAlpha: strategyNativeAlpha, ...generationConfig } = strategy;
      const responseModalities = generationConfig.responseModalities;
      const innerElapsed = Date.now() - startedAt;
      if (innerElapsed >= maxTotalBudgetMs) {
        lastReason = 'gemini_timeout_budget_exceeded';
        break;
      }
      const attemptTimeoutMs = Math.min(
        remainingTimeoutMs,
        Math.max(5000, maxTotalBudgetMs - innerElapsed)
      );
      const parts = resolveParts(model, Boolean(strategyNativeAlpha));

      // 외부 AI 요청 직전에 실시간 처리 동의를 다시 확인한다.
      if (typeof options?.assertLiveConsent === 'function') {
        await options.assertLiveConsent();
      }

      try {
        let json = null;

        if (geminiClient) {
          if (typeof options?.onProviderCall === 'function') {
            options.onProviderCall();
          }
          json = await geminiClient.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              ...(isNb3 ? { httpOptions: buildNanoBanana3HttpOptions() } : {}),
              responseModalities,
              ...(generationConfig.imageConfig
                ? { imageConfig: generationConfig.imageConfig }
                : {}),
              ...(generationConfig.thinkingConfig
                ? { thinkingConfig: generationConfig.thinkingConfig }
                : {}),
              abortSignal: AbortSignal.timeout(attemptTimeoutMs),
            },
          });
        } else if (vertexTarget) {
          if (typeof options?.onProviderCall === 'function') {
            options.onProviderCall();
          }
          const res = await fetch(vertexTarget.url, {
            method: 'POST',
            headers: vertexTarget.headers,
            signal: AbortSignal.timeout(attemptTimeoutMs),
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig,
            }),
          });

          if (!res.ok) {
            const errPayload = await res.json().catch(() => null);
            const errMsg = String(errPayload?.error?.message || '');
            const errStatus = String(errPayload?.error?.status || '');
            console.warn(
              `[VTON Gemini] ${model} HTTP ${res.status} (${errStatus || 'ERR'}): ${errMsg.slice(0, 180)}`
            );
            const decision = classifyGeminiHttpError(
              res.status,
              errStatus,
              errMsg,
              generationConfig
            );
            if (decision.action === 'return') {
              return { ok: false, model: null, dataUrl: null, nativeAlpha: false, reason: decision.reason };
            }
            if (decision.action === 'continue') {
              continue;
            }
            if (
              decision.reason &&
              (decision.reason === 'gemini_billing_required' ||
                decision.reason === 'gemini_http_429' ||
                (lastReason !== 'gemini_billing_required' && lastReason !== 'gemini_http_429'))
            ) {
              lastReason = decision.reason;
            }
            break;
          }
          json = await res.json();
        }

        recordGeminiUsage({ feature: 'vton_generate', model, response: json });
        const extracted = extractInlineImagePayloadFromGeminiResponse(json);
        if (extracted?.dataUrl) {
          let finalDataUrl = extracted.dataUrl;
          if (extracted.mimeType === 'image/png' && Buffer.isBuffer(extracted.buffer)) {
            const transcoded = await transcodePngToAlphaWebp(extracted.buffer);
            if (transcoded.transcoded) {
              finalDataUrl = `data:${transcoded.mimeType};base64,${transcoded.buffer.toString('base64')}`;
            }
          }
          return {
            ok: true,
            model,
            dataUrl: finalDataUrl,
            nativeAlpha: Boolean(extracted.nativeAlpha),
            reason: null,
            latencyMs: Date.now() - startedAt,
          };
        }

        const finishReason = String(
          json?.candidates?.[0]?.finishReason ||
            json?.promptFeedback?.blockReason ||
            ''
        ).trim();
        lastReason = finishReason
          ? `gemini_empty_image_${finishReason.toLowerCase()}`
          : 'gemini_empty_image_part';

        console.warn(
          `[VTON Gemini] ${model} returned 200 without image part (${lastReason}, modalities=${responseModalities.join(',')})`
        );

        // Retry with ['IMAGE']-only modality if ['TEXT','IMAGE'] returned a plain text STOP
        if (responseModalities.includes('TEXT') && finishReason.toUpperCase() === 'STOP') {
          const nextImageOnlyIdx = requestConfigs.findIndex(
            (cfg, idx) => idx > stratIdx && !cfg.responseModalities.includes('TEXT')
          );
          if (nextImageOnlyIdx >= 0) {
            stratIdx = nextImageOnlyIdx - 1;
            continue;
          }
        }
        break;
      } catch (err) {
        // 동의 거부 오류는 폴백 루프에서 삼키지 않고 그대로 전달한다.
        if (isAiConsentRequiredError(err)) {
          throw err;
        }
        const statusCode = Number(err?.status ?? err?.statusCode ?? 0) || 0;
        const errMsg = String(err?.message || '');
        if (statusCode >= 400) {
          console.warn(`[VTON Gemini] ${model} SDK HTTP ${statusCode}: ${errMsg.slice(0, 180)}`);
          const decision = classifyGeminiHttpError(statusCode, '', errMsg, generationConfig);
          if (decision.action === 'return') {
            return { ok: false, model: null, dataUrl: null, nativeAlpha: false, reason: decision.reason };
          }
          if (decision.action === 'continue') {
            continue;
          }
          if (
            decision.reason &&
            (decision.reason === 'gemini_billing_required' ||
              decision.reason === 'gemini_http_429' ||
              (lastReason !== 'gemini_billing_required' && lastReason !== 'gemini_http_429'))
          ) {
            lastReason = decision.reason;
          }
          break;
        }
        const isAbort =
          err?.name === 'TimeoutError' ||
          err?.name === 'AbortError' ||
          errMsg.toLowerCase().includes('timeout');
        lastReason = isAbort ? 'gemini_timeout' : 'gemini_network_error';
        console.warn(`[VTON Gemini] ${model} exception (${lastReason}):`, errMsg || err);
        break; // try next faster model in modelChain if budget remains
      }
    }
  }

  return { ok: false, model: null, dataUrl: null, nativeAlpha: false, reason: lastReason };
}

// Internal to the VTON modules (not re-exported by server/vtonService.js).
export {
  extractInlineImagePayloadFromGeminiResponse,
  generateWithGeminiModelChain,
  isFatalCredentialReason,
};
