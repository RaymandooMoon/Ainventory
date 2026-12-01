import {
  apiFetch,
  getConfiguredApiBaseUrl,
  getStoredToken,
  isStaticStandaloneWithoutApi,
} from './api.ts';

export type ProductEventName =
  | 'signup'
  | 'onboarding_complete'
  | 'first_garment'
  | 'garment_added'
  | 'batch_upload_completed'
  | 'first_outfit'
  | 'outfit_saved'
  | 'first_vton'
  | 'vton_completed'
  | 'first_store_check'
  | 'store_check_completed'
  | 'first_wear_log'
  | 'wear_logged'
  | 'resale_kit_exported'
  | 'ootd_card_shared'
  | 'packing_list_created'
  | 'gap_rec_clicked'
  | 'affiliate_gap_clicked'
  | 'care_pickup_clicked'
  | 'wardrobe_data_exported'
  | 'pro_modal_viewed'
  | 'pro_checkout_started'
  | 'app_session_ping';

interface QueuedTelemetryEvent {
  event_name: ProductEventName;
  props?: Record<string, string | number | boolean>;
}

const SESSION_KEY = 'ainventory_telemetry_sid_v1';
const FLUSH_DELAY_MS = 3800;

let eventQueue: QueuedTelemetryEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let unloadHookBound = false;

function getSessionId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    let existing = window.sessionStorage.getItem(SESSION_KEY);
    if (!existing) {
      existing = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      window.sessionStorage.setItem(SESSION_KEY, existing);
    }
    return existing;
  } catch {
    return 'web';
  }
}

function detectPlatform(): string {
  if (typeof window === 'undefined') return 'web';
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  if (cap?.getPlatform) {
    try {
      return String(cap.getPlatform() || 'web');
    } catch {
      return 'web';
    }
  }
  return 'web';
}

export async function flushProductTelemetry(): Promise<void> {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (eventQueue.length === 0 || isStaticStandaloneWithoutApi()) {
    eventQueue = [];
    return;
  }
  const batch = eventQueue.slice(0, 25);
  eventQueue = eventQueue.slice(25);
  try {
    await apiFetch('/telemetry/events', {
      method: 'POST',
      body: JSON.stringify({
        session_id: getSessionId(),
        platform: detectPlatform(),
        events: batch,
      }),
    });
  } catch {
    // Non-blocking telemetry: silently drop on network failure
  }
}

function bindUnloadFlush() {
  if (unloadHookBound || typeof window === 'undefined') return;
  unloadHookBound = true;
  window.addEventListener('pagehide', () => {
    if (eventQueue.length === 0 || isStaticStandaloneWithoutApi()) return;
    const token = getStoredToken();
    const baseUrl = getConfiguredApiBaseUrl();
    if (!token || !baseUrl || typeof navigator === 'undefined' || !navigator.sendBeacon) return;
    try {
      const payload = JSON.stringify({
        session_id: getSessionId(),
        platform: detectPlatform(),
        events: eventQueue.slice(0, 25),
      });
      eventQueue = [];
      navigator.sendBeacon(
        `${baseUrl}/telemetry/events`,
        new Blob([payload], { type: 'application/json' })
      );
    } catch {
      // ignore
    }
  });
}

export function trackProductEvent(
  eventName: ProductEventName,
  props?: Record<string, string | number | boolean>
): void {
  if (typeof window === 'undefined' || isStaticStandaloneWithoutApi()) return;
  bindUnloadFlush();
  eventQueue.push({ event_name: eventName, ...(props ? { props } : {}) });
  if (eventQueue.length >= 10) {
    void flushProductTelemetry();
    return;
  }
  if (flushTimer === null) {
    flushTimer = setTimeout(() => {
      void flushProductTelemetry();
    }, FLUSH_DELAY_MS);
  }
}
