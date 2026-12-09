/**
 * src/a2ui/a2uiCatalogSpec.ts
 * ---------------------------------------------------------------------------
 * Single Source of Truth (SSOT) for the Ainventory Atelier A2UI 1.0 Catalog.
 *
 * Shared between server-side prompt/validation builders and client-side renderers
 * so both sides enforce the exact same component allowlist, function caller rules,
 * and URL security policy.
 */

import {
  ATELIER_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  type AtelierComponentType,
} from './a2uiTypes.ts';

export type A2uiCallerRole = 'agent' | 'renderer';

export interface A2uiFunctionSpec {
  readonly name: string;
  readonly target: 'renderer' | 'agent';
  readonly allowedCallers: readonly A2uiCallerRole[];
  readonly requiresUserActivation: boolean;
  readonly descriptionEn: string;
}

export const ATELIER_APPROVED_CATALOG_IDS: ReadonlySet<string> = new Set([
  ATELIER_CATALOG_ID,
]);

export const ATELIER_COMPONENT_ALLOWLIST: ReadonlySet<AtelierComponentType> = new Set<AtelierComponentType>([
  'Column',
  'Row',
  'Card',
  'Divider',
  'Text',
  'Badge',
  'Button',
  'ChoicePicker',
  'TextField',
  'AtelierGarmentCard',
  'AtelierOutfitCard',
  'DuplicateVerdictCard',
  'AtelierMetricStrip',
  'ChecklistGroup',
  'ApprovalActionCard',
]);

export const ATELIER_FUNCTION_SPECS: Readonly<Record<string, A2uiFunctionSpec>> = Object.freeze({
  // Renderer-side functions (host app UI state & 3D/2D Studio bridges)
  openGarmentDetail: {
    name: 'openGarmentDetail',
    target: 'renderer',
    allowedCallers: ['agent', 'renderer'],
    requiresUserActivation: false,
    descriptionEn: 'Open ItemDetailSheet for a single authorized garmentId.',
  },
  equipOutfitInStudio: {
    name: 'equipOutfitInStudio',
    target: 'renderer',
    allowedCallers: ['agent', 'renderer'],
    requiresUserActivation: false,
    descriptionEn: 'Equip one or more authorized garmentIds on OutfitStudioView and minimize AI dock.',
  },
  previewStoreCandidate: {
    name: 'previewStoreCandidate',
    target: 'renderer',
    allowedCallers: ['agent', 'renderer'],
    requiresUserActivation: false,
    descriptionEn: 'Preview a store candidate paired with authorized owned garmentIds in Fitting Studio.',
  },
  navigateTab: {
    name: 'navigateTab',
    target: 'renderer',
    allowedCallers: ['agent', 'renderer'],
    requiresUserActivation: false,
    descriptionEn: 'Navigate to an allowed top-level tab (outfits, closet, calendar, stats).',
  },
  focusDevHqActor: {
    name: 'focusDevHqActor',
    target: 'renderer',
    allowedCallers: ['agent', 'renderer'],
    requiresUserActivation: false,
    descriptionEn: 'Pan and focus camera on a specific Dev HQ executive/department actor.',
  },
  swapOutfitSlot: {
    name: 'swapOutfitSlot',
    target: 'renderer',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Swap a single Studio outfit slot or travel packing item with an authorized owned garmentId.',
  },
  selectDecisionOption: {
    name: 'selectDecisionOption',
    target: 'renderer',
    allowedCallers: ['renderer'],
    requiresUserActivation: false,
    descriptionEn: 'Select a deterministic filter chip or pairing option inside a Wave 3 decision sheet.',
  },

  // Agent-side functions (server mutations require explicit user click activation)
  saveRecommendedOutfit: {
    name: 'saveRecommendedOutfit',
    target: 'agent',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Persist a recommended garmentId bundle as a saved outfit via POST /api/outfits.',
  },
  logWearToday: {
    name: 'logWearToday',
    target: 'agent',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Log selected garmentIds as worn today via POST /api/calendar.',
  },
  checkDuplicate: {
    name: 'checkDuplicate',
    target: 'agent',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Evaluate a purchase candidate against owned & shared closets.',
  },
  recordShoppingDecision: {
    name: 'recordShoppingDecision',
    target: 'agent',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Record pass/skip saving or wishlist decision via POST /api/shopping/decision.',
  },
  approveDirective: {
    name: 'approveDirective',
    target: 'agent',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Approve an AIN Talk or CBT directive (requires CISA Tier-2 / Admin verification).',
  },
  refineOutfit: {
    name: 'refineOutfit',
    target: 'agent',
    allowedCallers: ['renderer'],
    requiresUserActivation: true,
    descriptionEn: 'Request a targeted swap or weather/TPO variation for an active A2UI surface.',
  },
});

const SAFE_RELATIVE_DIR_PREFIXES = ['/uploads/', '/seed/', '/assets/'];
const SAFE_RELATIVE_ROUTE_PREFIXES = ['/app', '/closet', '/calendar', '/stats', '/dev'];
const FORBIDDEN_SLOT_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * SSOT allowlist of valid Studio outfit slots and packing garment categories
 * permitted in `swapOutfitSlot` actions (prevents prototype-pollution or arbitrary slot injection).
 */
export const ALLOWED_STUDIO_SWAP_SLOTS: ReadonlySet<string> = new Set([
  'outer',
  'outer_mid',
  'top',
  'top_mid',
  'bottom',
  'shoes',
  'acc_bag',
  'acc_head',
  'acc_neck',
  'acc_gloves',
  'acc_belt',
  'socks',
  'acc_umbrella',
]);

export const ALLOWED_SWAP_SLOTS: ReadonlySet<string> = new Set([
  ...ALLOWED_STUDIO_SWAP_SLOTS,
  'accessory',
  'underwear',
  'neckwear',
  'gloves',
]);

export function isSafeSwapSlotKey(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return Boolean(trimmed) && !FORBIDDEN_SLOT_KEYS.has(trimmed) && ALLOWED_SWAP_SLOTS.has(trimmed);
}

function hasControlCharacter(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates URLs referenced inside A2UI components or data models.
 * Blocks `javascript:`, `vbscript:`, `data:text/html`, traversal segments, non-443 ports, and non-HTTPS schemes.
 */
export function isSafeA2uiUrl(rawUrl: unknown, { allowRelative = true }: { allowRelative?: boolean } = {}): boolean {
  if (typeof rawUrl !== 'string') return false;
  if (hasControlCharacter(rawUrl)) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;

  if (trimmed.startsWith('/')) {
    if (
      !allowRelative ||
      trimmed.startsWith('//') ||
      trimmed.includes('..') ||
      trimmed.includes('\\') ||
      /%2e/i.test(trimmed) ||
      /%5c/i.test(trimmed)
    ) {
      return false;
    }
    if (SAFE_RELATIVE_DIR_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
      return true;
    }
    return SAFE_RELATIVE_ROUTE_PREFIXES.some(
      (prefix) =>
        trimmed === prefix ||
        trimmed.startsWith(`${prefix}/`) ||
        trimmed.startsWith(`${prefix}?`) ||
        trimmed.startsWith(`${prefix}#`)
    );
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    return true;
  } catch {
    return false;
  }
}

export function canInvokeAtelierFunction(
  functionName: string,
  caller: A2uiCallerRole,
  userActivated: boolean
): { readonly ok: boolean; readonly code?: 'CALLER_FORBIDDEN' | 'USER_ACTIVATION_REQUIRED'; readonly reason?: string } {
  if (!Object.prototype.hasOwnProperty.call(ATELIER_FUNCTION_SPECS, functionName)) {
    return { ok: false, code: 'CALLER_FORBIDDEN', reason: `Unknown function: ${functionName}` };
  }
  const spec = ATELIER_FUNCTION_SPECS[functionName];
  if (!spec.allowedCallers.includes(caller)) {
    return {
      ok: false,
      code: 'CALLER_FORBIDDEN',
      reason: `Caller "${caller}" is not allowed to invoke "${functionName}".`,
    };
  }
  if (spec.requiresUserActivation && !userActivated) {
    return {
      ok: false,
      code: 'USER_ACTIVATION_REQUIRED',
      reason: `Function "${functionName}" requires explicit user activation.`,
    };
  }
  return { ok: true };
}

export function buildAtelierCatalogPromptDescriptor(): string {
  const components = Array.from(ATELIER_COMPONENT_ALLOWLIST).join(', ');
  const rendererFns = Object.values(ATELIER_FUNCTION_SPECS)
    .filter((f) => f.target === 'renderer')
    .map((f) => f.name)
    .join(', ');
  const agentFns = Object.values(ATELIER_FUNCTION_SPECS)
    .filter((f) => f.target === 'agent')
    .map((f) => f.name)
    .join(', ');

  return [
    `A2UI Protocol Version: ${A2UI_PROTOCOL_VERSION}`,
    `Catalog ID: ${ATELIER_CATALOG_ID}`,
    `Allowed Components: ${components}`,
    `Renderer Functions: ${rendererFns}`,
    `User-Activated Agent Functions: ${agentFns}`,
    'Rules: Output pure A2UI 1.0 JSON only. Never emit HTML, scripts, themes, raw image URLs, or unowned garment IDs.',
  ].join('\n');
}
