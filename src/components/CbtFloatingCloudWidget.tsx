import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Camera, CameraOff, Check, Plus, ShieldCheck, X } from 'lucide-react';
import { useModalA11y } from '../hooks/useModalA11y.ts';
import {
  getConfiguredApiBaseUrl,
  getStoredToken,
  isLiveAppEmbedSession,
} from '../utils/api.ts';
import {
  CLOUD_POSITION_STORAGE_KEY,
  DEFAULT_CLOUD_MARGINS,
  DEFAULT_CLOUD_POS_RATIO,
  MAX_EXTRA_FEEDBACK_ATTACHMENTS,
  OPEN_FEEDBACK_EVENT,
  TOUCH_HOLD_DELAY_MS,
  type ClampCloudBounds,
  type CloudPosition,
  type CloudPositionRatio,
  captureAppViewportScreenshot,
  clampCloudPosition,
  compressImageFileToDataUrl,
  getRecentDiagnostics,
  installDiagnosticsCollector,
  isDragExceeded,
  isTouchHoldReady,
  isTouchTapRelease,
  migrateLegacyCloudPositionStorage,
  resolveCloudPositionFromRatio,
  snapCloudPositionToNearestEdge,
  snapCloudRatioToEdge,
  setDiagnosticsAccountKey,
  toCloudPositionRatio,
} from '../utils/screenCaptureService.ts';
import BrandLogo from './auth/BrandLogo.tsx';
import WeatherGlassDecorator from './ui/WeatherGlassDecorator.tsx';
import './CbtFloatingCloudWidget.css';

export interface CbtFloatingCloudWidgetProps {
  lang?: 'ko' | 'en';
  theme?: 'light' | 'dark';
  activeTab?: string;
  user?: { id?: string | number; email?: string; displayName?: string; role?: string } | null;
  marginTop?: number;
}

type FeedbackCategory = 'bug' | 'improvement' | 'other';

interface ExtraFeedbackImage {
  readonly id: string;
  readonly dataUrl: string;
  readonly name: string;
}

interface DragSession {
  pointerId: number;
  pointerType: string;
  downAtMs: number;
  holdReady: boolean;
  /** The first move after the hold timer was compared with the time the finger really moved. */
  holdChecked: boolean;
  startClientX: number;
  startClientY: number;
  startPosX: number;
  startPosY: number;
  exceeded: boolean;
}

const MAX_MESSAGE_LENGTH = 600;
const AUTO_CLOSE_DELAY_MS = 1400;
const TOUCH_TAP_FALLBACK_DELAY_MS = 80;
const DEFAULT_BUTTON_SIZE = { width: 88, height: 44 };
const DEFAULT_PHONE_GUIDE_STRIP_H = 96;
const CLOUD_EDGE_INSET_PX = 12;
const MAX_EDGE_STEP_ASIDE_PX = 72;
const APP_VERSION = String(import.meta.env?.VITE_APP_VERSION || '0.1.0-cbt').slice(0, 64);

let legacyPositionCleared = false;

interface ObstacleRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly pad: number;
  /** Never covered, even when the stage has no free spot left. */
  readonly keepClear: boolean;
}

const STAGE_BOTTOM_BAR_SELECTOR = [
  '.studio-angle-scroll-dock:not(.is-hidden)',
  '[data-studio-status-capsule="true"]',
  '[data-uv-suggestion-card="true"]',
].join(',');

const GUIDE_CARD_SELECTOR = '[data-testid="first-guide-bar"]';
const KEEP_CLEAR_SELECTOR = `${GUIDE_CARD_SELECTOR}, #floating-glass-tabbar, #floating-ai-chat-btn`;

const STAGE_CONTROL_OBSTACLE_SELECTOR = [
  '.studio-bottom-left-hud-stack button',
  '.studio-stage-inline-pill-stack button',
  '.studio-top-left-vton-utility-stack button',
  '.studio-top-left-vton-utility-stack a',
  '.studio-worn-slots-dock-shell',
  '.studio-hud-left-slot button',
  '.studio-stage-top-hud button',
  '[data-studio-add-garment-btn="true"]',
  '[data-atelier-weather-capsule="true"]',
  '[data-stage-look-switcher="true"]',
  '.editorial-flatlay-header',
  '#floating-ai-chat-btn',
  '#floating-glass-tabbar',
  '[data-testid="onboarding-resume-banner"]',
].join(',');

// On the closet screen the button may rest over a garment image, never over filters, bars, or names.
const CLOSET_OBSTACLE_SELECTOR = [
  '.hig-closet-screen .hig-top-bar',
  '.hig-closet-screen .sc-mode-segment-wrap',
  '.hig-closet-screen .sc-owner-rail',
  '.hig-closet-screen #wardrobe-search-toolbar',
  '.hig-closet-screen .hig-wardrobe-meta-row',
  '.hig-closet-screen .inv-rarity-filter-bar',
  '.hig-closet-screen .hig-pill-rail',
  '.hig-closet-screen [data-wardrobe-subtree="true"]',
  '.hig-closet-screen .hig-garment-meta',
  '.hig-closet-screen .hig-card-wear-badge',
  '.hig-closet-screen .sc-card-owner-badge',
  '.hig-closet-screen .hig-minimal-empty',
].join(',');

const OTHER_SCREEN_OBSTACLE_SELECTOR = [
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) .hig-top-bar',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) .hig-sub-header-row',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) a[href]',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) input',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) select',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) textarea',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) [role="button"]',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) h1',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) h2',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) h3',
  '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) p',
].join(',');

// Extra non-interactive calendar regions kept clear only when picking the initial spot.
const CALENDAR_START_OBSTACLE_SELECTOR = [
  '.hig-screen-container .cal-ed-dow-grid',
  '.hig-screen-container .cal-ed-day-cell.has-entry',
  '.hig-screen-container [role="tab"]',
  '.hig-screen-container .cal-ed-seg-track',
  '.hig-screen-container .cal-ed-period-meta',
  '.hig-screen-container .cal-ed-kpi-cluster',
  '.hig-screen-container .cal-ed-attendance-info',
  '.hig-screen-container .cal-ed-gcal-details-toggle',
].join(',');

function isCalendarScreenActive(activeTab?: string): boolean {
  if (activeTab === 'calendar') return true;
  if (activeTab !== undefined) return false;
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector(
      '.hig-screen-container .cal-ed-root, .hig-screen-container .cal-ed-dow-grid'
    )
  );
}

function readPersistedRatioState(): { ratio: CloudPositionRatio; userChosen: boolean } {
  if (typeof localStorage === 'undefined') {
    return { ratio: { ...DEFAULT_CLOUD_POS_RATIO }, userChosen: false };
  }
  if (!legacyPositionCleared) {
    legacyPositionCleared = true;
    migrateLegacyCloudPositionStorage(localStorage);
  }
  try {
    const raw = localStorage.getItem(CLOUD_POSITION_STORAGE_KEY);
    if (!raw) return { ratio: { ...DEFAULT_CLOUD_POS_RATIO }, userChosen: false };
    const parsed = JSON.parse(raw) as Partial<CloudPositionRatio> | null;
    if (
      parsed &&
      typeof parsed.xRatio === 'number' &&
      Number.isFinite(parsed.xRatio) &&
      typeof parsed.yRatio === 'number' &&
      Number.isFinite(parsed.yRatio)
    ) {
      const snapped = snapCloudRatioToEdge(parsed);
      if (snapped.xRatio !== parsed.xRatio) {
        persistRatio(snapped);
      }
      return { ratio: snapped, userChosen: true };
    }
  } catch {
    // Ignore malformed or blocked storage reads
  }
  return { ratio: { ...DEFAULT_CLOUD_POS_RATIO }, userChosen: false };
}

function collectVisibleCloudObstacles(
  viewportHeight: number,
  includeCalendarStart = false
): ObstacleRect[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];
  const results: ObstacleRect[] = [];
  const pushIfVisible = (el: Element, pad: number, keepClear = el.matches(KEEP_CLEAR_SELECTOR)) => {
    if (!(el instanceof HTMLElement)) return;
    if (el.getAttribute('data-testid') === 'cbt-cloud-fab') return;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    if (Number.parseFloat(style.opacity || '1') <= 0.02) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    if (r.bottom <= 0 || r.top >= viewportHeight) return;
    results.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, pad, keepClear });
  };

  document.querySelectorAll(STAGE_BOTTOM_BAR_SELECTOR).forEach((el) => pushIfVisible(el, 8));
  document.querySelectorAll(STAGE_CONTROL_OBSTACLE_SELECTOR).forEach((el) => pushIfVisible(el, 4));
  document.querySelectorAll(CLOSET_OBSTACLE_SELECTOR).forEach((el) => pushIfVisible(el, 4));
  document.querySelectorAll(OTHER_SCREEN_OBSTACLE_SELECTOR).forEach((el) => pushIfVisible(el, 4));
  if (includeCalendarStart) {
    document.querySelectorAll(CALENDAR_START_OBSTACLE_SELECTOR).forEach((el) => pushIfVisible(el, 4));
  }
  // The guide card has a sentence to read, so the button keeps off it wherever the card stands.
  document.querySelectorAll(GUIDE_CARD_SELECTOR).forEach((el) => pushIfVisible(el, 8));
  return results;
}

function overlapsCloudObstacle(
  x: number,
  y: number,
  bounds: ClampCloudBounds,
  obstacles: readonly ObstacleRect[]
): boolean {
  const bw = bounds.buttonWidth;
  const bh = bounds.buttonHeight;
  for (const obs of obstacles) {
    if (
      x + bw > obs.left - 4 &&
      x < obs.right + 4 &&
      y + bh > obs.top - obs.pad &&
      y < obs.bottom + obs.pad
    ) {
      return true;
    }
  }
  return false;
}

function findLowestFreeYOnEdge(
  edgeX: number,
  startY: number,
  bounds: ClampCloudBounds,
  obstacles: readonly ObstacleRect[]
): number | null {
  const minY = bounds.marginTop ?? DEFAULT_CLOUD_MARGINS.top;
  const maxY = Math.max(
    minY,
    bounds.viewportHeight - (bounds.marginBottom ?? DEFAULT_CLOUD_MARGINS.bottom) - bounds.buttonHeight
  );
  let y = Math.min(startY, maxY);
  const bw = bounds.buttonWidth;
  const bh = bounds.buttonHeight;
  for (let iter = 0; iter < obstacles.length + 2; iter += 1) {
    let blockerTop: number | null = null;
    for (const obs of obstacles) {
      if (
        edgeX + bw > obs.left - 4 &&
        edgeX < obs.right + 4 &&
        y + bh > obs.top - obs.pad &&
        y < obs.bottom + obs.pad
      ) {
        const candidateTop = obs.top - obs.pad;
        if (blockerTop === null || candidateTop < blockerTop) {
          blockerTop = candidateTop;
        }
      }
    }
    if (blockerTop === null) {
      return y >= minY ? Math.round(y) : null;
    }
    y = Math.floor(blockerTop - bh);
    if (y < minY) return null;
  }
  return null;
}

/** With both edges full, a spot next to the edge controls is better than covering one of them. */
function findSpotBesideEdgeControls(
  minX: number,
  maxX: number,
  maxY: number,
  bounds: ClampCloudBounds,
  obstacles: readonly ObstacleRect[],
  maxStepAside: number,
  preferRight = false
): CloudPosition | null {
  const maxInset = Math.min(maxStepAside, (maxX - minX) / 2);
  for (let inset = 0; inset <= maxInset; inset += 8) {
    const edgeXs = preferRight ? [maxX - inset, minX + inset] : [minX + inset, maxX - inset];
    for (const x of edgeXs) {
      const y = findLowestFreeYOnEdge(x, maxY, bounds, obstacles);
      if (y !== null) return { x: Math.round(x), y };
    }
  }
  return null;
}

/**
 * A crowded stage has no free spot at its edges. Then the button steps aside, further if it must,
 * and at last covers a stage control rather than the guide card or the tab bar.
 */
function findCrowdedStagePosition(
  minX: number,
  maxX: number,
  maxY: number,
  bounds: ClampCloudBounds,
  obstacles: readonly ObstacleRect[],
  preferRight = false
): CloudPosition | null {
  const wholeScreen: ClampCloudBounds = {
    ...bounds,
    marginTop: DEFAULT_CLOUD_MARGINS.top,
    marginBottom: DEFAULT_CLOUD_MARGINS.bottom,
  };
  const lowestY = bounds.viewportHeight - DEFAULT_CLOUD_MARGINS.bottom - bounds.buttonHeight;
  return (
    findSpotBesideEdgeControls(minX, maxX, maxY, bounds, obstacles, MAX_EDGE_STEP_ASIDE_PX, preferRight) ??
    findSpotBesideEdgeControls(minX, maxX, maxY, bounds, obstacles, bounds.viewportWidth, preferRight) ??
    findSpotBesideEdgeControls(
      minX,
      maxX,
      lowestY,
      wholeScreen,
      obstacles.filter((o) => o.keepClear),
      bounds.viewportWidth,
      preferRight
    )
  );
}

function resolveObstacleSafeCloudPosition(
  ratio: CloudPositionRatio,
  userChosen: boolean,
  bounds: ClampCloudBounds,
  activeTab?: string
): CloudPosition {
  const isCalendarStart = !userChosen && isCalendarScreenActive(activeTab);
  const desired = resolveCloudPositionFromRatio(ratio, bounds);
  const minX = bounds.marginLeft ?? DEFAULT_CLOUD_MARGINS.left;
  const maxX = Math.max(
    minX,
    bounds.viewportWidth - bounds.buttonWidth - (bounds.marginRight ?? DEFAULT_CLOUD_MARGINS.right)
  );
  const minY = bounds.marginTop ?? DEFAULT_CLOUD_MARGINS.top;
  const maxY = Math.max(
    minY,
    bounds.viewportHeight - (bounds.marginBottom ?? DEFAULT_CLOUD_MARGINS.bottom) - bounds.buttonHeight
  );
  const fallback = isCalendarStart ? { x: Math.round(maxX), y: Math.round(maxY) } : desired;

  const obstacles = collectVisibleCloudObstacles(bounds.viewportHeight, isCalendarStart);
  if (obstacles.length === 0) return fallback;

  if (userChosen) {
    if (!overlapsCloudObstacle(desired.x, desired.y, bounds, obstacles)) {
      return desired;
    }
    const primaryEdge = desired.x - minX <= maxX - desired.x ? minX : maxX;
    const altEdge = primaryEdge === minX ? maxX : minX;
    const primaryY = findLowestFreeYOnEdge(primaryEdge, desired.y, bounds, obstacles);
    if (primaryY !== null) return { x: Math.round(primaryEdge), y: primaryY };
    const altY = findLowestFreeYOnEdge(altEdge, desired.y, bounds, obstacles);
    if (altY !== null) return { x: Math.round(altEdge), y: altY };
    return findCrowdedStagePosition(minX, maxX, maxY, bounds, obstacles) ?? desired;
  }

  const leftY = findLowestFreeYOnEdge(minX, maxY, bounds, obstacles);
  const rightY = findLowestFreeYOnEdge(maxX, maxY, bounds, obstacles);
  if (leftY !== null && rightY !== null) {
    const pickRight = isCalendarStart ? rightY >= leftY : rightY > leftY;
    return pickRight
      ? { x: Math.round(maxX), y: rightY }
      : { x: Math.round(minX), y: leftY };
  }
  if (leftY !== null) return { x: Math.round(minX), y: leftY };
  if (rightY !== null) return { x: Math.round(maxX), y: rightY };
  return findCrowdedStagePosition(minX, maxX, maxY, bounds, obstacles, isCalendarStart) ?? fallback;
}
const SIGNED_OUT_ACCOUNT_KEY = 'signed-out';

function resolveAccountKey(user: CbtFloatingCloudWidgetProps['user']): string {
  if (!user) return SIGNED_OUT_ACCOUNT_KEY;
  const rawId = user.id;
  if (rawId !== null && rawId !== undefined) {
    const cleanId = String(rawId).trim();
    if (cleanId) return `id:${cleanId}`;
  }
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  const role = typeof user.role === 'string' ? user.role.trim().toLowerCase() : '';
  if (email || role) {
    return `identity:${email}:${role}`;
  }
  return SIGNED_OUT_ACCOUNT_KEY;
}

function isFeedbackSavedResponse(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const data = body as Record<string, unknown>;
  return (
    data.ok === true &&
    typeof data.id === 'number' &&
    Number.isInteger(data.id) &&
    data.id > 0 &&
    typeof data.notifiedImmediately === 'boolean' &&
    typeof data.attachmentCount === 'number' &&
    Number.isInteger(data.attachmentCount) &&
    data.attachmentCount >= 0
  );
}

/** Null without a cryptographic source: such a client sends no key, as older ones do. */
function createFeedbackIdempotencyKey(): string | null {
  if (typeof crypto === 'undefined') return null;
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto.getRandomValues !== 'function') return null;
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function resolveApiUrl(path: string): string {
  const base = String(getConfiguredApiBaseUrl() || '/api').replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function persistRatio(ratio: CloudPositionRatio): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CLOUD_POSITION_STORAGE_KEY, JSON.stringify(ratio));
  } catch {
    // Ignore private-mode / quota storage errors
  }
}

function readPhoneGuideBottomMargin(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return DEFAULT_CLOUD_MARGINS.bottom;
  }
  if (window.innerWidth > 520) {
    return DEFAULT_CLOUD_MARGINS.bottom;
  }
  const shell = document.querySelector<HTMLElement>(
    '.hig-native-shell[data-first-guide-visible="true"]:not([data-first-guide-flow="inline"])'
  );
  if (!shell) {
    return DEFAULT_CLOUD_MARGINS.bottom;
  }
  const raw = window.getComputedStyle(shell).getPropertyValue('--first-guide-strip-h').trim();
  const parsed = Number.parseFloat(raw);
  const stripH = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_PHONE_GUIDE_STRIP_H;
  return Math.round(DEFAULT_CLOUD_MARGINS.bottom + stripH);
}

function getVisibleStageRect(
  viewportWidth: number,
  viewportHeight: number,
  buttonWidth: number
): DOMRect | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const stage = document.getElementById('studio-25d-canvas');
  if (!(stage instanceof HTMLElement)) return null;
  const style = window.getComputedStyle(stage);
  if (style.display === 'none' || style.visibility === 'hidden') return null;
  if (Number.parseFloat(style.opacity || '1') <= 0.02) return null;
  const r = stage.getBoundingClientRect();
  if (r.width < buttonWidth + CLOUD_EDGE_INSET_PX * 2 || r.height <= 0) return null;
  if (r.right <= 0 || r.left >= viewportWidth || r.bottom <= 0 || r.top >= viewportHeight) {
    return null;
  }
  return r;
}

function getContentColumnRect(
  viewportWidth: number,
  buttonWidth: number
): { left: number; right: number } | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const screen = document.querySelector<HTMLElement>('.hig-screen-container');
  if (screen) {
    const style = window.getComputedStyle(screen);
    if (style.display !== 'none' && style.visibility !== 'hidden') {
      const r = screen.getBoundingClientRect();
      if (r.width >= buttonWidth + CLOUD_EDGE_INSET_PX * 2 && r.right > 0 && r.left < viewportWidth) {
        return { left: r.left, right: r.right };
      }
    }
  }
  const viewportEl = document.querySelector<HTMLElement>('.hig-native-viewport');
  if (viewportEl) {
    const style = window.getComputedStyle(viewportEl);
    const r = viewportEl.getBoundingClientRect();
    const padL = Number.parseFloat(style.paddingLeft || '0') || 0;
    const padR = Number.parseFloat(style.paddingRight || '0') || 0;
    const left = r.left + padL;
    const right = r.right - padR;
    if (right - left >= buttonWidth + CLOUD_EDGE_INSET_PX * 2) {
      return { left, right };
    }
  }
  return null;
}

function getViewportBounds(el: HTMLElement | null, marginTop?: number): ClampCloudBounds {
  const rect = el?.getBoundingClientRect();
  const viewportWidth =
    typeof window !== 'undefined' ? window.innerWidth || document.documentElement?.clientWidth || 390 : 390;
  const viewportHeight =
    typeof window !== 'undefined' ? window.innerHeight || document.documentElement?.clientHeight || 844 : 844;
  const buttonWidth = rect && rect.width > 0 ? Math.round(rect.width) : DEFAULT_BUTTON_SIZE.width;
  const buttonHeight = rect && rect.height > 0 ? Math.round(rect.height) : DEFAULT_BUTTON_SIZE.height;
  const baseMarginTop =
    typeof marginTop === 'number' && Number.isFinite(marginTop) ? marginTop : DEFAULT_CLOUD_MARGINS.top;
  const baseMarginBottom = readPhoneGuideBottomMargin();

  const stageRect = getVisibleStageRect(viewportWidth, viewportHeight, buttonWidth);
  const anchorRect = stageRect ?? getContentColumnRect(viewportWidth, buttonWidth);
  const marginLeft = anchorRect
    ? Math.max(CLOUD_EDGE_INSET_PX, Math.round(anchorRect.left + CLOUD_EDGE_INSET_PX))
    : CLOUD_EDGE_INSET_PX;
  const marginRight = anchorRect
    ? Math.max(CLOUD_EDGE_INSET_PX, Math.round(viewportWidth - anchorRect.right + CLOUD_EDGE_INSET_PX))
    : CLOUD_EDGE_INSET_PX;

  let resolvedMarginTop = baseMarginTop;
  let resolvedMarginBottom = baseMarginBottom;
  if (stageRect) {
    const stageTopMargin = Math.max(baseMarginTop, Math.ceil(stageRect.top + CLOUD_EDGE_INSET_PX));
    const stageBottomMargin = Math.max(
      baseMarginBottom,
      Math.ceil(viewportHeight - stageRect.bottom + CLOUD_EDGE_INSET_PX)
    );
    if (viewportHeight - stageTopMargin - stageBottomMargin >= buttonHeight) {
      resolvedMarginTop = stageTopMargin;
      resolvedMarginBottom = stageBottomMargin;
    }
  }

  return {
    viewportWidth,
    viewportHeight,
    buttonWidth,
    buttonHeight,
    marginLeft,
    marginRight,
    marginTop: resolvedMarginTop,
    marginBottom: resolvedMarginBottom,
  };
}

function resolveDocumentTheme(explicitTheme?: 'light' | 'dark'): 'light' | 'dark' {
  if (explicitTheme === 'dark' || explicitTheme === 'light') {
    return explicitTheme;
  }
  if (typeof document !== 'undefined') {
    const attr = document.documentElement?.getAttribute('data-theme');
    if (attr === 'dark') return 'dark';
  }
  return 'light';
}

function buildCurrentRoute(activeTab?: string): string {
  if (typeof window === 'undefined' || !window.location) {
    return activeTab ? `/#${activeTab}` : '/';
  }
  const base = `${window.location.pathname || '/'}${window.location.search || ''}`;
  const suffix = activeTab ? `#${activeTab}` : window.location.hash || '';
  return `${base}${suffix}`.slice(0, 240);
}

function buildDeviceInfoSummary(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = String(navigator.userAgent || '').trim();
  const dpr = typeof window !== 'undefined' ? Math.round((window.devicePixelRatio || 1) * 100) / 100 : 1;
  const touch = typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0 ? 'touch' : 'pointer';
  return `${ua} | dpr=${dpr} | ${touch}`.slice(0, 240);
}

function extractClipboardImageFiles(clipboardData: DataTransfer | null | undefined): File[] {
  if (!clipboardData) return [];
  const found: File[] = [];
  if (clipboardData.items && clipboardData.items.length > 0) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file' && item.type.toLowerCase().startsWith('image/')) {
        const file = item.getAsFile();
        if (file) found.push(file);
      }
    }
  }
  if (found.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    for (const file of Array.from(clipboardData.files)) {
      if (!file.type || file.type.toLowerCase().startsWith('image/')) {
        found.push(file);
      }
    }
  }
  return found;
}

const CATEGORY_OPTIONS: readonly {
  readonly id: FeedbackCategory;
  readonly labelKo: string;
  readonly labelEn: string;
}[] = [
  { id: 'bug', labelKo: '오류 신고', labelEn: 'Bug' },
  { id: 'improvement', labelKo: '개선 제안', labelEn: 'Suggestion' },
  { id: 'other', labelKo: '기타', labelEn: 'Other' },
];

export default function CbtFloatingCloudWidget({
  lang = 'ko',
  theme,
  activeTab,
  user = null,
  marginTop,
}: CbtFloatingCloudWidgetProps) {
  const isEn = lang === 'en';
  const explicitTheme = theme === 'dark' || theme === 'light' ? theme : undefined;
  const accountKey = resolveAccountKey(user);

  const [isEmbedded] = useState<boolean>(() => isLiveAppEmbedSession());
  const initialPersistedRef = useRef<{ ratio: CloudPositionRatio; userChosen: boolean } | null>(null);
  if (initialPersistedRef.current === null) {
    initialPersistedRef.current = readPersistedRatioState();
  }
  const [position, setPosition] = useState<CloudPosition>(() =>
    resolveObstacleSafeCloudPosition(
      initialPersistedRef.current!.ratio,
      initialPersistedRef.current!.userChosen,
      getViewportBounds(null, marginTop),
      activeTab
    )
  );
  const [isDragging, setIsDragging] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const [isOpen, setIsOpen] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);
  const [includeScreenshot, setIncludeScreenshot] = useState(false);
  const [expandedPreviewUrl, setExpandedPreviewUrl] = useState<string | null>(null);
  const [expandedPreviewAlt, setExpandedPreviewAlt] = useState<string>('');
  const [extraImages, setExtraImages] = useState<readonly ExtraFeedbackImage[]>([]);
  const [isProcessingImages, setIsProcessingImages] = useState(false);
  const [imageAttachNotice, setImageAttachNotice] = useState<string | null>(null);

  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fabRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const lightboxRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isOpenRef = useRef<boolean>(false);
  const wasOpenRef = useRef<boolean>(false);
  const openedFromFabRef = useRef<boolean>(false);
  const ratioRef = useRef<CloudPositionRatio>(initialPersistedRef.current!.ratio);
  const userChosenRef = useRef<boolean>(initialPersistedRef.current!.userChosen);
  const posRef = useRef<CloudPosition>(position);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const settleTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const tapFallbackTimerRef = useRef<number | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);
  const captureSeqRef = useRef<number>(0);
  const latestAutoShotRef = useRef<string | null>(null);
  const extraImagesRef = useRef<readonly ExtraFeedbackImage[]>([]);
  const extraImageSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const accountKeyRef = useRef<string>(accountKey);
  const accountEpochRef = useRef<number>(0);
  const submitKeyRef = useRef<{ signature: string; key: string | null } | null>(null);

  // 계정이 바뀌면(로그아웃 포함) 이전 회원의 초안, 오류 기록, 진행 중인 요청을 분리합니다.
  useEffect(() => {
    if (!isEmbedded) {
      setDiagnosticsAccountKey(accountKey);
    }
    if (accountKeyRef.current === accountKey) return;
    accountKeyRef.current = accountKey;
    accountEpochRef.current += 1;
    submitKeyRef.current = null;
    captureSeqRef.current += 1;
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    if (tapFallbackTimerRef.current !== null) {
      window.clearTimeout(tapFallbackTimerRef.current);
      tapFallbackTimerRef.current = null;
    }
    isOpenRef.current = false;
    openedFromFabRef.current = false;
    latestAutoShotRef.current = null;
    extraImagesRef.current = [];
    setIsOpen(false);
    setIsCapturing(false);
    setScreenshotDataUrl(null);
    setCaptureWarning(null);
    setIncludeScreenshot(false);
    setExpandedPreviewUrl(null);
    setExpandedPreviewAlt('');
    setExtraImages([]);
    setIsProcessingImages(false);
    setImageAttachNotice(null);
    setCategory('bug');
    setMessage('');
    setSubmitting(false);
    setSubmitted(false);
    setSubmitError(null);
  }, [accountKey, isEmbedded]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
      if (tapFallbackTimerRef.current !== null) {
        window.clearTimeout(tapFallbackTimerRef.current);
        tapFallbackTimerRef.current = null;
      }
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    posRef.current = position;
  }, [position]);

  useEffect(() => {
    extraImagesRef.current = extraImages;
  }, [extraImages]);

  // Install lightweight global error & unhandledrejection ring buffer
  useEffect(() => {
    if (isEmbedded) return undefined;
    return installDiagnosticsCollector();
  }, [isEmbedded]);

  // Re-clamp floating cloud after mount, on viewport resize, and when stage bars or the guide bar change.
  useEffect(() => {
    if (isEmbedded) return undefined;

    let scheduledRaf: number | null = null;
    let scheduledTimer: number | null = null;
    // A late font or picture changes the stage and the guide card without touching the page itself.
    const sizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scheduleSync()) : null;
    const watched = new Set<Element>();
    const watchSizes = () => {
      watched.forEach((el) => {
        if (el.isConnected) return;
        sizeObserver?.unobserve(el);
        watched.delete(el);
      });
      document.querySelectorAll('#studio-25d-canvas, [data-testid="first-guide-bar"]').forEach((el) => {
        if (watched.has(el)) return;
        watched.add(el);
        sizeObserver?.observe(el);
      });
    };
    const syncPositionToViewport = () => {
      watchSizes();
      if (dragSessionRef.current?.exceeded) return;
      const next = resolveObstacleSafeCloudPosition(
        ratioRef.current,
        userChosenRef.current,
        getViewportBounds(fabRef.current, marginTop),
        activeTab
      );
      if (
        Math.abs(next.x - posRef.current.x) >= 1 ||
        Math.abs(next.y - posRef.current.y) >= 1
      ) {
        posRef.current = next;
        setPosition(next);
      }
    };

    const cancelScheduledSync = () => {
      if (scheduledRaf !== null) {
        window.cancelAnimationFrame(scheduledRaf);
        scheduledRaf = null;
      }
      if (scheduledTimer !== null) {
        window.clearTimeout(scheduledTimer);
        scheduledTimer = null;
      }
    };

    const scheduleSync = () => {
      if (scheduledRaf !== null || scheduledTimer !== null) return;
      scheduledRaf = window.requestAnimationFrame(() => {
        scheduledRaf = null;
        if (scheduledTimer !== null) {
          window.clearTimeout(scheduledTimer);
          scheduledTimer = null;
        }
        syncPositionToViewport();
      });
      scheduledTimer = window.setTimeout(() => {
        scheduledTimer = null;
        if (scheduledRaf !== null) {
          window.cancelAnimationFrame(scheduledRaf);
          scheduledRaf = null;
        }
        syncPositionToViewport();
      }, 200);
    };

    scheduleSync();
    // The card can also move or fade in with no change that an observer reports.
    const guideTimer = window.setInterval(() => {
      if (document.querySelector(GUIDE_CARD_SELECTOR)) scheduleSync();
    }, 1000);
    window.addEventListener('resize', scheduleSync, { passive: true });
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('orientationchange', scheduleSync);

    let shellObserver: MutationObserver | null = null;
    let bodyObserver: MutationObserver | null = null;
    let observedShell: HTMLElement | null = null;
    const attachShellObserver = (shell: HTMLElement) => {
      observedShell = shell;
      shellObserver?.disconnect();
      shellObserver = new MutationObserver(scheduleSync);
      shellObserver.observe(shell, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          'data-first-guide-visible',
          'data-first-guide-flow',
          'data-angle-dock-visible',
          'data-stage-view',
          'data-equipped-count',
          'class',
          'style',
        ],
      });
    };

    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      const existingShell = document.querySelector<HTMLElement>('.hig-native-shell');
      if (existingShell) attachShellObserver(existingShell);
      // The shell is built anew when the sample or an account opens, so it is looked up again.
      bodyObserver = new MutationObserver(() => {
        if (observedShell?.isConnected) return;
        const shell = document.querySelector<HTMLElement>('.hig-native-shell');
        if (!shell) return;
        attachShellObserver(shell);
        scheduleSync();
      });
      bodyObserver.observe(document.body, { childList: true, subtree: true });
    }

    return () => {
      cancelScheduledSync();
      window.clearInterval(guideTimer);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('orientationchange', scheduleSync);
      shellObserver?.disconnect();
      bodyObserver?.disconnect();
      sizeObserver?.disconnect();
    };
  }, [isEmbedded, lang, marginTop, activeTab]);

  const openPreviewLightbox = useCallback((url: string, altText: string) => {
    setExpandedPreviewUrl(url);
    setExpandedPreviewAlt(altText);
  }, []);

  const closePreviewLightbox = useCallback(() => {
    setExpandedPreviewUrl(null);
    setExpandedPreviewAlt('');
  }, []);

  const closeSheet = useCallback(() => {
    captureSeqRef.current += 1;
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    latestAutoShotRef.current = null;
    setExpandedPreviewUrl(null);
    setExpandedPreviewAlt('');
    setImageAttachNotice(null);
    setIncludeScreenshot(false);
    setIsCapturing(false);
    setScreenshotDataUrl(null);
    setCaptureWarning(null);
    isOpenRef.current = false;
    setIsOpen(false);
    setSubmitted(false);
    setSubmitError(null);
  }, []);

  const appendImageFiles = useCallback(
    async (rawFiles: readonly Blob[]) => {
      if (!rawFiles || rawFiles.length === 0) return;

      const remaining = MAX_EXTRA_FEEDBACK_ATTACHMENTS - extraImagesRef.current.length;
      if (remaining <= 0) {
        setImageAttachNotice(
          isEn
            ? `You can add up to ${MAX_EXTRA_FEEDBACK_ATTACHMENTS} extra images.`
            : `이미지는 최대 ${MAX_EXTRA_FEEDBACK_ATTACHMENTS}장까지 올릴 수 있어요.`
        );
        return;
      }

      const imageCandidates = rawFiles.filter(
        (blob) => !blob.type || blob.type.toLowerCase().startsWith('image/')
      );
      if (imageCandidates.length === 0) {
        setImageAttachNotice(
          isEn
            ? 'Only image files can be added.'
            : '이미지 파일만 올릴 수 있어요.'
        );
        return;
      }

      const clipped = imageCandidates.length > remaining;
      const batch = imageCandidates.slice(0, remaining);

      const epoch = accountEpochRef.current;
      setIsProcessingImages(true);
      setImageAttachNotice(null);

      try {
        const compressed = await Promise.all(
          batch.map(async (blob) => {
            const dataUrl = await compressImageFileToDataUrl(blob);
            if (!dataUrl) return null;
            const fileName =
              typeof File !== 'undefined' && blob instanceof File && blob.name
                ? blob.name
                : `image-${extraImageSeqRef.current + 1}`;
            extraImageSeqRef.current += 1;
            return {
              id: `extra-${extraImageSeqRef.current}`,
              dataUrl,
              name: fileName,
            } satisfies ExtraFeedbackImage;
          })
        );

        if (!mountedRef.current || accountEpochRef.current !== epoch) return;
        const validItems = compressed.filter((item): item is ExtraFeedbackImage => item !== null);
        if (validItems.length > 0) {
          submitKeyRef.current = null;
          setExtraImages((prev) => {
            const next = [...prev, ...validItems].slice(0, MAX_EXTRA_FEEDBACK_ATTACHMENTS);
            extraImagesRef.current = next;
            return next;
          });
        }

        if (validItems.length === 0) {
          setImageAttachNotice(
            isEn
              ? "Couldn't read that image. Try another photo."
              : '이미지를 불러오지 못했어요. 다른 사진으로 시도해 주세요.'
          );
        } else if (clipped) {
          setImageAttachNotice(
            isEn
              ? `Kept up to ${MAX_EXTRA_FEEDBACK_ATTACHMENTS} extra images.`
              : `최대 ${MAX_EXTRA_FEEDBACK_ATTACHMENTS}장까지만 담겼어요.`
          );
        }
      } finally {
        if (mountedRef.current && accountEpochRef.current === epoch) {
          setIsProcessingImages(false);
        }
      }
    },
    [isEn]
  );

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selected.length > 0) {
      void appendImageFiles(selected);
    }
  };

  const handleRemoveExtraImage = (imageId: string) => {
    const removed = extraImagesRef.current.find((item) => item.id === imageId);
    if (removed) {
      submitKeyRef.current = null;
    }
    if (removed && expandedPreviewUrl === removed.dataUrl) {
      closePreviewLightbox();
    }
    setExtraImages((prev) => {
      const next = prev.filter((item) => item.id !== imageId);
      extraImagesRef.current = next;
      return next;
    });
    setImageAttachNotice(null);
  };

  const handleSheetPaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (submitted || submitting) return;
    const imageFiles = extractClipboardImageFiles(event.clipboardData);
    if (imageFiles.length === 0) return;
    event.preventDefault();
    void appendImageFiles(imageFiles);
  };

  // 사용자가 스위치를 켰을 때만 현재 화면을 캡처합니다.
  const triggerViewportCapture = useCallback(() => {
    const seq = ++captureSeqRef.current;
    const epoch = accountEpochRef.current;
    setCaptureWarning(null);
    setIsCapturing(true);

    const startCapture = () => {
      if (!mountedRef.current || captureSeqRef.current !== seq || accountEpochRef.current !== epoch) return;
      let receivedInstantPreview = false;

      const capturePromise = captureAppViewportScreenshot({
        onInstantPreview: (instant) => {
          if (!mountedRef.current || captureSeqRef.current !== seq || accountEpochRef.current !== epoch) return;
          if (instant.dataUrl) {
            receivedInstantPreview = true;
            if (latestAutoShotRef.current !== instant.dataUrl) {
              submitKeyRef.current = null;
            }
            latestAutoShotRef.current = instant.dataUrl;
            setScreenshotDataUrl(instant.dataUrl);
            setCaptureWarning(null);
            setIsCapturing(false);
          }
        },
        shouldAbort: () =>
          !mountedRef.current || captureSeqRef.current !== seq || accountEpochRef.current !== epoch,
      });

      void capturePromise.then((result) => {
        if (!mountedRef.current || captureSeqRef.current !== seq || accountEpochRef.current !== epoch) return;
        setIsCapturing(false);
        if (result.dataUrl) {
          const previousAutoShot = latestAutoShotRef.current;
          if (previousAutoShot !== result.dataUrl) {
            submitKeyRef.current = null;
          }
          latestAutoShotRef.current = result.dataUrl;
          setScreenshotDataUrl(result.dataUrl);
          if (previousAutoShot) {
            setExpandedPreviewUrl((current) => (current === previousAutoShot ? result.dataUrl : current));
          }
          setCaptureWarning(null);
        } else if (!receivedInstantPreview) {
          latestAutoShotRef.current = null;
          setScreenshotDataUrl(null);
          setCaptureWarning(result.warning || 'capture_unavailable');
          setIncludeScreenshot(false);
        }
      });
    };

    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(startCapture, 16);
    } else {
      startCapture();
    }
  }, []);

  const handleToggleIncludeScreenshot = useCallback(() => {
    submitKeyRef.current = null;
    if (includeScreenshot) {
      captureSeqRef.current += 1;
      setIsCapturing(false);
      setIncludeScreenshot(false);
      return;
    }
    setIncludeScreenshot(true);
    if (!screenshotDataUrl && !isCapturing) {
      triggerViewportCapture();
    }
  }, [includeScreenshot, isCapturing, screenshotDataUrl, triggerViewportCapture]);

  const openFeedbackSheet = useCallback((initialCategory?: FeedbackCategory) => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    if (tapFallbackTimerRef.current !== null) {
      window.clearTimeout(tapFallbackTimerRef.current);
      tapFallbackTimerRef.current = null;
    }

    captureSeqRef.current += 1;

    if (
      initialCategory === 'bug' ||
      initialCategory === 'improvement' ||
      initialCategory === 'other'
    ) {
      setCategory((prev) => {
        if (prev !== initialCategory) {
          submitKeyRef.current = null;
        }
        return initialCategory;
      });
    }
    latestAutoShotRef.current = null;
    setSubmitted(false);
    setSubmitError(null);
    setExpandedPreviewUrl(null);
    setExpandedPreviewAlt('');
    setImageAttachNotice(null);
    setCaptureWarning(null);
    // 시트가 열릴 때는 캡처 스위치를 꺼 두고 바로 캡처하지 않습니다.
    setIncludeScreenshot(false);
    setScreenshotDataUrl(null);
    setIsCapturing(false);
    isOpenRef.current = true;
    setIsOpen(true);
  }, []);

  // Listen for programmatic `ainvtry:open-feedback` events
  useEffect(() => {
    if (isEmbedded || typeof window === 'undefined') return undefined;

    const handleProgrammaticOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ category?: FeedbackCategory }> | undefined)?.detail;
      if (!isOpenRef.current) {
        openedFromFabRef.current = false;
      }
      openFeedbackSheet(detail?.category);
    };

    window.addEventListener(OPEN_FEEDBACK_EVENT, handleProgrammaticOpen);
    return () => {
      window.removeEventListener(OPEN_FEEDBACK_EVENT, handleProgrammaticOpen);
    };
  }, [isEmbedded, openFeedbackSheet]);

  useModalA11y({
    open: isOpen,
    containerRef: sheetRef,
    onClose: closeSheet,
    closeDisabled: submitting,
    paused: Boolean(expandedPreviewUrl),
  });

  useModalA11y({
    open: Boolean(expandedPreviewUrl),
    containerRef: lightboxRef,
    onClose: closePreviewLightbox,
    initialFocusRef: lightboxCloseRef,
  });

  // The floating button unmounts while the sheet is open, so useModalA11y cannot restore focus to it directly.
  useEffect(() => {
    isOpenRef.current = isOpen;
    if (wasOpenRef.current && !isOpen && openedFromFabRef.current) {
      openedFromFabRef.current = false;
      fabRef.current?.focus({ preventScroll: true });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  // Catch window-level clipboard image paste while the sheet is open
  useEffect(() => {
    if (!isOpen) return undefined;

    const handleWindowPaste = (event: ClipboardEvent) => {
      if (submitted || submitting) return;
      if (
        sheetRef.current &&
        event.target instanceof Node &&
        sheetRef.current.contains(event.target)
      ) {
        return;
      }
      const imageFiles = extractClipboardImageFiles(event.clipboardData);
      if (imageFiles.length === 0) return;
      event.preventDefault();
      void appendImageFiles(imageFiles);
    };

    window.addEventListener('paste', handleWindowPaste);
    return () => {
      window.removeEventListener('paste', handleWindowPaste);
    };
  }, [isOpen, submitted, submitting, appendImageFiles]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const clearTapFallbackTimer = () => {
    if (tapFallbackTimerRef.current !== null) {
      window.clearTimeout(tapFallbackTimerRef.current);
      tapFallbackTimerRef.current = null;
    }
  };

  const scheduleTapFallback = () => {
    clearTapFallbackTimer();
    // Do not open in pointerup: the click that normally follows would hit the new backdrop and close the sheet.
    tapFallbackTimerRef.current = window.setTimeout(() => {
      tapFallbackTimerRef.current = null;
      if (!mountedRef.current || isOpenRef.current) return;
      if (Date.now() < suppressClickUntilRef.current) return;
      openedFromFabRef.current = true;
      openFeedbackSheet();
    }, TOUCH_TAP_FALLBACK_DELAY_MS);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    clearHoldTimer();
    clearTapFallbackTimer();
    // The pause after a drag is for that drag's own click. A new press is a new wish.
    suppressClickUntilRef.current = 0;
    const isTouch = event.pointerType === 'touch';

    if (!isTouch) {
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore synthetic events without active pointer id
      }
    }

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
      setIsSettling(false);
    }

    const pointerId = event.pointerId;
    dragSessionRef.current = {
      pointerId,
      pointerType: event.pointerType,
      downAtMs: event.timeStamp,
      holdReady: !isTouch,
      holdChecked: !isTouch,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPosX: posRef.current.x,
      startPosY: posRef.current.y,
      exceeded: false,
    };

    if (isTouch) {
      const targetEl = event.currentTarget;
      holdTimerRef.current = window.setTimeout(() => {
        holdTimerRef.current = null;
        const active = dragSessionRef.current;
        if (!active || active.pointerId !== pointerId) return;
        active.holdReady = true;
        active.exceeded = true;
        try {
          targetEl.setPointerCapture?.(pointerId);
        } catch {
          // Ignore capture failures if touch ended just before timer fired
        }
        setIsDragging(true);
      }, TOUCH_HOLD_DELAY_MS);
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;

    if (session.pointerType === 'touch' && !session.holdReady) {
      if (isDragExceeded(session.startClientX, session.startClientY, event.clientX, event.clientY)) {
        suppressClickUntilRef.current = Date.now() + 280;
        clearHoldTimer();
        dragSessionRef.current = null;
      }
      return;
    }

    // On a slow phone the hold timer can run before a move that came earlier. That was a swipe.
    if (!session.holdChecked) {
      session.holdChecked = true;
      if (
        !isTouchHoldReady(session.downAtMs, event.timeStamp) &&
        isDragExceeded(session.startClientX, session.startClientY, event.clientX, event.clientY)
      ) {
        suppressClickUntilRef.current = Date.now() + 280;
        dragSessionRef.current = null;
        setIsDragging(false);
        return;
      }
    }

    if (
      !session.exceeded &&
      isDragExceeded(session.startClientX, session.startClientY, event.clientX, event.clientY)
    ) {
      session.exceeded = true;
      setIsDragging(true);
    }

    if (!session.exceeded) return;

    const dx = event.clientX - session.startClientX;
    const dy = event.clientY - session.startClientY;
    const bounds = getViewportBounds(fabRef.current, marginTop);
    const clamped = clampCloudPosition(session.startPosX + dx, session.startPosY + dy, bounds);
    posRef.current = clamped;
    setPosition(clamped);
  };

  const finishDragSession = (event: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;

    clearHoldTimer();
    dragSessionRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
    } catch {
      // Ignore pointer capture release errors
    }

    const isTapRelease =
      event.type === 'pointerup' &&
      session.pointerType === 'touch' &&
      isTouchTapRelease(
        { atMs: session.downAtMs, x: session.startClientX, y: session.startClientY },
        { atMs: event.timeStamp, x: event.clientX, y: event.clientY }
      );

    // On a slow phone the hold timer can run before a release that came earlier. That was a tap.
    if (
      session.pointerType === 'touch' &&
      session.holdReady &&
      !isTouchHoldReady(session.downAtMs, event.timeStamp)
    ) {
      const back = { x: session.startPosX, y: session.startPosY };
      posRef.current = back;
      setPosition(back);
      setIsDragging(false);
      if (isTapRelease) scheduleTapFallback();
      return;
    }

    if (session.exceeded) {
      suppressClickUntilRef.current = Date.now() + 280;
      const bounds = getViewportBounds(fabRef.current, marginTop);
      const snapped = snapCloudPositionToNearestEdge(posRef.current, bounds);
      posRef.current = snapped;
      setPosition(snapped);
      const nextRatio = snapCloudRatioToEdge(toCloudPositionRatio(snapped, bounds));
      ratioRef.current = nextRatio;
      userChosenRef.current = true;
      persistRatio(nextRatio);

      setIsDragging(false);
      setIsSettling(true);
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        if (mountedRef.current) {
          setIsSettling(false);
        }
      }, 440);
    } else if (isTapRelease) {
      scheduleTapFallback();
    }
  };

  const handleCloudClick = () => {
    clearTapFallbackTimer();
    if (isOpenRef.current || Date.now() < suppressClickUntilRef.current) {
      return;
    }
    openedFromFabRef.current = true;
    openFeedbackSheet();
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || submitted || isProcessingImages) return;

    const trimmedMessage = message.trim();
    if (!trimmedMessage) return;

    const epoch = accountEpochRef.current;
    // What is sent now is final: a capture that is still running no longer changes the draft or its key.
    captureSeqRef.current += 1;
    setIsCapturing(false);
    setSubmitting(true);
    setSubmitError(null);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const effectiveScreenshot = includeScreenshot && screenshotDataUrl ? screenshotDataUrl : null;
    const draftSignature = JSON.stringify([
      accountKey,
      category,
      trimmedMessage,
      effectiveScreenshot || '',
      extraImages.map((item) => item.id),
    ]);
    // Keep the same key across retries until the member changes the draft or receives confirmation.
    if (!submitKeyRef.current || submitKeyRef.current.signature !== draftSignature) {
      submitKeyRef.current = {
        signature: draftSignature,
        key: createFeedbackIdempotencyKey(),
      };
    }

    const payload = {
      idempotencyKey: submitKeyRef.current.key ?? undefined,
      category,
      message: trimmedMessage,
      screenshotDataUrl: effectiveScreenshot,
      attachments: extraImages.map((item) => item.dataUrl),
      route: buildCurrentRoute(activeTab),
      viewport:
        typeof window !== 'undefined'
          ? `${window.innerWidth}x${window.innerHeight}`
          : '',
      deviceInfo: buildDeviceInfoSummary(),
      appVersion: APP_VERSION,
      userEmail: user?.email || undefined,
      userDisplayName: user?.displayName || undefined,
      diagnostics: {
        activeTab: activeTab || undefined,
        lang: isEn ? 'en' : 'ko',
        theme: resolveDocumentTheme(theme),
        captureWarning: captureWarning || undefined,
        recentErrors: getRecentDiagnostics(accountKey),
      },
    };

    try {
      const response = await fetch(resolveApiUrl('/cbt/feedback'), {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(payload),
      });

      if (!mountedRef.current || accountEpochRef.current !== epoch) return;

      if (!response.ok) {
        if (response.status === 429) {
          setSubmitError(
            isEn
              ? 'Too many notes sent recently. Please try again in a moment.'
              : '잠시 뒤에 다시 보내 주세요.'
          );
          return;
        }
        setSubmitError(
          isEn
            ? "Couldn't send your feedback right now. Please try again."
            : '지금은 의견을 보내지 못했어요. 잠시 후 다시 눌러 주세요.'
        );
        return;
      }

      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!mountedRef.current || accountEpochRef.current !== epoch) return;

      if (!isFeedbackSavedResponse(body)) {
        setSubmitError(
          isEn
            ? "Couldn't send your feedback right now. Please try again."
            : '지금은 의견을 보내지 못했어요. 잠시 후 다시 눌러 주세요.'
        );
        return;
      }

      submitKeyRef.current = null;
      extraImagesRef.current = [];
      setSubmitted(true);
      setMessage('');
      setExtraImages([]);
      setImageAttachNotice(null);
      closePreviewLightbox();
      autoCloseTimerRef.current = window.setTimeout(() => {
        autoCloseTimerRef.current = null;
        if (mountedRef.current && accountEpochRef.current === epoch) {
          closeSheet();
        }
      }, AUTO_CLOSE_DELAY_MS);
    } catch {
      if (!mountedRef.current || accountEpochRef.current !== epoch) return;
      setSubmitError(
        isEn
          ? "Couldn't send your feedback right now. Please try again."
          : '지금은 의견을 보내지 못했어요. 잠시 후 다시 눌러 주세요.'
      );
    } finally {
      if (mountedRef.current && accountEpochRef.current === epoch) {
        setSubmitting(false);
      }
    }
  };

  if (isEmbedded) {
    return null;
  }

  const previewLabel =
    expandedPreviewAlt || (isEn ? 'Enlarged image preview' : '확대된 이미지 미리보기');

  const screenshotSubLabel = isCapturing
    ? isEn
      ? 'Capturing your screen...'
      : '지금 화면을 담고 있어요'
    : captureWarning
      ? isEn
        ? 'Could not capture screen; sending note only'
        : '화면을 담지 못해 글만 보낼게요'
      : includeScreenshot
        ? isEn
          ? 'Includes what is on your screen'
          : '지금 보고 있는 화면이 함께 담겨요'
        : isEn
          ? 'Sending your note without a screenshot'
          : '화면 없이 글만 보낼게요';

  return (
    <div
      className="cbt-cloud-widget-root"
      data-theme={explicitTheme}
      data-feedback-capture-ignore="true"
    >
      {!isOpen && (
        <div
          className="cbt-cloud-fab-anchor"
          data-feedback-capture-ignore="true"
          style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }}
        >
          <button
            ref={fabRef}
            type="button"
            draggable={false}
            className={`cbt-cloud-fab${isDragging ? ' is-dragging' : ''}${isSettling ? ' is-settling' : ''}`}
            data-testid="cbt-cloud-fab"
            data-feedback-capture-ignore="true"
            aria-label={
              isEn
                ? 'Send feedback (drag to move)'
                : '의견 보내기 (드래그해서 옮길 수 있어요)'
            }
            title={isEn ? 'Send feedback' : '의견 보내기'}
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDragSession}
            onPointerCancel={finishDragSession}
            onClick={handleCloudClick}
          >
            <WeatherGlassDecorator compact />
            <span className="cbt-cloud-icon-wrap" aria-hidden="true">
              <svg className="cbt-cloud-svg" viewBox="0 0 28 22" fill="none">
                <path
                  className="cbt-cloud-body"
                  d="M8.5 18.2 H20.2 C22.9 18.2 25 16.2 25 13.7 C25 11.4 23.3 9.5 21 9.2 C20.4 6.0 17.6 3.8 14.3 3.8 C11.3 3.8 8.8 5.6 7.9 8.2 C5.2 8.5 3.1 10.6 3.1 13.3 C3.1 16.1 5.5 18.2 8.5 18.2 Z"
                />
                <circle className="cbt-cloud-eye" cx="11.2" cy="12.1" r="1.05" />
                <circle className="cbt-cloud-eye" cx="16.8" cy="12.1" r="1.05" />
                <path className="cbt-cloud-smile" d="M12.2 14.3 Q14 15.8 15.8 14.3" />
              </svg>
              <span className="cbt-cloud-status-dot" />
            </span>
            <span className="cbt-cloud-label">{isEn ? 'Note' : '의견'}</span>
          </button>
        </div>
      )}

      {isOpen && (
        <div
          className="cbt-feedback-backdrop"
          data-theme={explicitTheme}
          data-cbt-feedback-sheet="true"
          data-feedback-capture-ignore="true"
          onClick={(event) => {
            if (event.target === event.currentTarget && !submitting) {
              closeSheet();
            }
          }}
        >
          <div
            ref={sheetRef}
            className="cbt-feedback-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cbt-feedback-sheet-title"
            tabIndex={-1}
            data-testid="cbt-feedback-sheet"
            data-cbt-feedback-sheet="true"
            data-feedback-capture-ignore="true"
            onPaste={handleSheetPaste}
          >
            <div className="cbt-sheet-handle" aria-hidden="true" />

            <div className="cbt-sheet-header">
              <div className="cbt-sheet-title-row">
                <h2 id="cbt-feedback-sheet-title" className="cbt-sheet-title">
                  {isEn ? 'Send feedback' : '의견 보내기'}
                </h2>
                <BrandLogo
                  effectiveTheme={resolveDocumentTheme(theme)}
                  className="cbt-sheet-logo"
                  alt="iNVTRY"
                />
              </div>
              <button
                type="button"
                className="cbt-sheet-close"
                aria-label={isEn ? 'Close' : '닫기'}
                disabled={submitting}
                onClick={closeSheet}
              >
                <X size={18} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </div>

            {submitted ? (
              <div className="cbt-success-box" role="status" aria-live="polite">
                <div className="cbt-success-icon" aria-hidden="true">
                  <Check size={24} strokeWidth={2.4} />
                </div>
                <p className="cbt-success-text">
                  {isEn
                    ? "Got it. We'll take a close look."
                    : '의견을 잘 받았어요. 꼼꼼히 확인해 볼게요.'}
                </p>
              </div>
            ) : (
              <form className="cbt-sheet-form" onSubmit={(e) => void handleSubmit(e)}>
                <div className="cbt-shot-card">
                  <div className="cbt-shot-thumb-wrap">
                    {isCapturing ? (
                      <div
                        className="cbt-shot-shimmer"
                        aria-label={isEn ? 'Capturing screen' : '화면 캡처 중'}
                      />
                    ) : screenshotDataUrl ? (
                      <button
                        type="button"
                        className={`cbt-shot-thumb-btn${includeScreenshot ? '' : ' is-dimmed'}`}
                        aria-label={isEn ? 'Preview captured screen' : '캡처된 화면 크게 보기'}
                        onClick={() =>
                          openPreviewLightbox(
                            screenshotDataUrl,
                            isEn ? 'Enlarged screen capture preview' : '확대된 화면 캡처 미리보기'
                          )
                        }
                      >
                        <img
                          className="cbt-shot-thumb-img"
                          src={screenshotDataUrl}
                          alt={isEn ? 'Captured screen preview' : '캡처된 현재 화면'}
                        />
                        <span className="cbt-shot-thumb-badge" aria-hidden="true">
                          <Camera size={11} strokeWidth={2.2} />
                        </span>
                      </button>
                    ) : (
                      <div className="cbt-shot-fallback" aria-hidden="true">
                        <CameraOff size={18} strokeWidth={1.8} />
                      </div>
                    )}
                  </div>

                  <div className="cbt-shot-meta">
                    <span className="cbt-shot-title">
                      {isEn ? 'Include screen capture' : '화면 캡처 함께 보내기'}
                    </span>
                    <span className="cbt-shot-sub">{screenshotSubLabel}</span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    className="cbt-switch-btn"
                    aria-checked={includeScreenshot}
                    aria-label={isEn ? 'Include screen capture' : '화면 캡처 함께 보내기'}
                    disabled={submitting}
                    onClick={handleToggleIncludeScreenshot}
                  >
                    <span className="cbt-switch-knob" aria-hidden="true" />
                  </button>
                </div>

                <div className="cbt-extra-images-card" data-testid="cbt-extra-images-section">
                  <div className="cbt-extra-images-head">
                    <div className="cbt-extra-images-titles">
                      <span className="cbt-extra-images-title">
                        {isEn
                          ? `Add extra images (up to ${MAX_EXTRA_FEEDBACK_ATTACHMENTS})`
                          : `다른 이미지 추가 (최대 ${MAX_EXTRA_FEEDBACK_ATTACHMENTS}장)`}
                      </span>
                      <span className="cbt-extra-images-tip">
                        {isEn ? 'Paste supported' : '클립보드 붙여넣기 가능'}
                      </span>
                    </div>
                    <span className="cbt-extra-images-count" aria-live="polite">
                      {extraImages.length}/{MAX_EXTRA_FEEDBACK_ATTACHMENTS}
                    </span>
                  </div>

                  <div className="cbt-extra-images-strip">
                    {extraImages.map((item, idx) => (
                      <div key={item.id} className="cbt-extra-thumb-item">
                        <button
                          type="button"
                          className="cbt-extra-thumb-btn"
                          aria-label={
                            isEn
                              ? `Preview added image ${idx + 1}`
                              : `추가 이미지 ${idx + 1} 크게 보기`
                          }
                          onClick={() =>
                            openPreviewLightbox(
                              item.dataUrl,
                              isEn
                                ? `Added image ${idx + 1} preview`
                                : `추가 이미지 ${idx + 1} 미리보기`
                            )
                          }
                        >
                          <img
                            className="cbt-extra-thumb-img"
                            src={item.dataUrl}
                            alt={
                              isEn ? `Added image ${idx + 1}` : `추가 이미지 ${idx + 1}`
                            }
                          />
                        </button>
                        <button
                          type="button"
                          className="cbt-extra-thumb-remove"
                          aria-label={
                            isEn ? `Remove image ${idx + 1}` : `추가 이미지 ${idx + 1} 삭제`
                          }
                          disabled={submitting}
                          onClick={() => handleRemoveExtraImage(item.id)}
                        >
                          <X size={12} strokeWidth={2.4} aria-hidden="true" />
                        </button>
                      </div>
                    ))}

                    {extraImages.length < MAX_EXTRA_FEEDBACK_ATTACHMENTS && (
                      <button
                        type="button"
                        className="cbt-extra-add-btn"
                        data-testid="cbt-extra-add-btn"
                        disabled={submitting || isProcessingImages}
                        aria-label={isEn ? 'Add extra images' : '다른 이미지 추가'}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
                        <span>
                          {isProcessingImages
                            ? isEn
                              ? 'Preparing...'
                              : '정리 중...'
                            : isEn
                              ? 'Add'
                              : '사진 추가'}
                        </span>
                      </button>
                    )}

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="cbt-sr-only-input"
                      aria-label={isEn ? 'Choose extra image files' : '추가 이미지 파일 선택'}
                      onChange={handleFileInputChange}
                    />
                  </div>

                  {imageAttachNotice && (
                    <p className="cbt-extra-images-notice" role="status" aria-live="polite">
                      {imageAttachNotice}
                    </p>
                  )}
                </div>

                <div
                  className="cbt-category-group"
                  role="radiogroup"
                  aria-label={isEn ? 'Feedback category' : '의견 분류'}
                >
                  {CATEGORY_OPTIONS.map((option) => {
                    const active = category === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`cbt-category-pill${active ? ' is-active' : ''}`}
                        onClick={() => {
                          if (category !== option.id) {
                            submitKeyRef.current = null;
                          }
                          setCategory(option.id);
                        }}
                      >
                        {isEn ? option.labelEn : option.labelKo}
                      </button>
                    );
                  })}
                </div>

                <div className="cbt-textarea-wrap">
                  <textarea
                    className="cbt-textarea"
                    rows={4}
                    maxLength={MAX_MESSAGE_LENGTH}
                    value={message}
                    disabled={submitting}
                    onChange={(event) => {
                      if (event.target.value !== message) {
                        submitKeyRef.current = null;
                      }
                      setMessage(event.target.value);
                      if (submitError) setSubmitError(null);
                    }}
                    placeholder={
                      isEn
                        ? "Tell us what felt off or what you'd like improved."
                        : '불편하거나 어색한 점을 편하게 적어 주세요.'
                    }
                    aria-label={isEn ? 'Feedback message' : '의견 내용'}
                  />
                  <span className="cbt-char-counter" aria-live="off">
                    {message.length}/{MAX_MESSAGE_LENGTH}
                  </span>
                </div>

                <div className="cbt-caption-row">
                  <ShieldCheck
                    size={15}
                    strokeWidth={1.9}
                    className="cbt-caption-icon"
                    aria-hidden="true"
                  />
                  <span>
                    {accountKey !== SIGNED_OUT_ACCOUNT_KEY
                      ? includeScreenshot
                        ? isEn
                          ? 'Your account email and name, current route, screen capture, viewport, device info, app version, and up to 20 recent error lines are sent.'
                          : '계정 이메일·이름, 현재 경로, 화면 캡처, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 함께 전달돼요.'
                        : isEn
                          ? 'Your account email and name, current route, viewport, device info, app version, and up to 20 recent error lines are sent. Screen capture is added only when the switch above is on.'
                          : '계정 이메일·이름, 현재 경로, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 전달돼요. 화면 캡처는 위 스위치를 켤 때만 담겨요.'
                      : includeScreenshot
                        ? isEn
                          ? 'Without signing in, your email and name are not sent. Current route, screen capture, viewport, device info, app version, and up to 20 recent error lines are sent.'
                          : '로그인하지 않은 상태라 이메일과 이름은 보내지 않아요. 현재 경로, 화면 캡처, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 함께 전달돼요.'
                        : isEn
                          ? 'Without signing in, your email and name are not sent. Current route, viewport, device info, app version, and up to 20 recent error lines are sent. Screen capture is added only when the switch above is on.'
                          : '로그인하지 않은 상태라 이메일과 이름은 보내지 않아요. 현재 경로, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 전달돼요. 화면 캡처는 위 스위치를 켤 때만 담겨요.'}
                  </span>
                </div>

                {submitError && (
                  <p className="cbt-error-banner" role="alert">
                    {submitError}
                  </p>
                )}

                <button
                  type="submit"
                  className="cbt-submit-btn"
                  disabled={submitting || isProcessingImages || message.trim().length === 0}
                >
                  <span>
                    {submitting
                      ? isEn
                        ? 'Sending...'
                        : '보내는 중...'
                      : isEn
                        ? 'Send feedback'
                        : '의견 보내기'}
                  </span>
                  {!submitting && <ArrowRight size={17} strokeWidth={2.2} aria-hidden="true" />}
                </button>
              </form>
            )}
          </div>

          {expandedPreviewUrl && (
            <div
              ref={lightboxRef}
              className="cbt-preview-lightbox"
              role="dialog"
              aria-modal="true"
              aria-label={previewLabel}
              tabIndex={-1}
              data-cbt-feedback-sheet="true"
              data-feedback-capture-ignore="true"
              onClick={closePreviewLightbox}
            >
              <div
                className="cbt-preview-lightbox-inner"
                onClick={(event) => event.stopPropagation()}
              >
                <img
                  className="cbt-preview-lightbox-img"
                  src={expandedPreviewUrl}
                  alt={previewLabel}
                />
                <button
                  ref={lightboxCloseRef}
                  type="button"
                  className="cbt-preview-lightbox-close"
                  onClick={closePreviewLightbox}
                >
                  {isEn ? 'Close preview' : '미리보기 닫기'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
