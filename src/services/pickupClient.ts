import { apiFetch } from '../utils/api.ts';
import {
  PICKUP_PARTNER_STATUSES,
  PICKUP_SERVICES,
  PICKUP_TIME_SLOTS,
  type PickupConfig,
  type PickupLifecycleStatus,
  type PickupPartnerStatus,
  type PickupRequestRecord,
  type PickupServiceType,
  type PickupTimeSlot,
} from './pickupRequestModel.ts';

function toPickupRequestRecord(raw: Record<string, unknown>): PickupRequestRecord {
  const rawService = String(raw.service || 'laundry');
  const service: PickupServiceType = PICKUP_SERVICES.includes(rawService as PickupServiceType)
    ? (rawService as PickupServiceType)
    : 'laundry';
  const rawSlot = raw.preferredTimeSlot ? String(raw.preferredTimeSlot) : null;
  const preferredTimeSlot: PickupTimeSlot | null =
    rawSlot && PICKUP_TIME_SLOTS.includes(rawSlot as PickupTimeSlot)
      ? (rawSlot as PickupTimeSlot)
      : null;
  const rawStatus = String(raw.status || 'draft');
  const status: PickupLifecycleStatus =
    rawStatus === 'submitted' || rawStatus === 'cancelled' || rawStatus === 'completed'
      ? rawStatus
      : 'draft';
  const rawPartnerStatus = raw.partnerStatus ? String(raw.partnerStatus) : null;
  const partnerStatus: PickupPartnerStatus | null =
    rawPartnerStatus && PICKUP_PARTNER_STATUSES.includes(rawPartnerStatus as PickupPartnerStatus)
      ? (rawPartnerStatus as PickupPartnerStatus)
      : null;
  const garmentIds = Array.isArray(raw.garmentIds)
    ? raw.garmentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];

  // Intentionally omit addressLine, phone, and accessNote from list/history state.
  return {
    id: String(raw.id || ''),
    garmentIds,
    service,
    preferredDate: raw.preferredDate ? String(raw.preferredDate) : null,
    preferredTimeSlot,
    status,
    partnerId: raw.partnerId ? String(raw.partnerId) : null,
    partnerRef: raw.partnerRef ? String(raw.partnerRef) : null,
    partnerStatus,
    partnerStatusUpdatedAt: raw.partnerStatusUpdatedAt ? String(raw.partnerStatusUpdatedAt) : null,
    createdAt: raw.createdAt ? String(raw.createdAt) : null,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : null,
    purgeAfter: raw.purgeAfter ? String(raw.purgeAfter) : null,
  };
}

export async function fetchPickupConfig(signal?: AbortSignal): Promise<PickupConfig> {
  try {
    const res = await apiFetch<{ enabled?: boolean; preview?: boolean }>('/pickup/config', {
      method: 'GET',
      signal,
      timeoutMs: 6000,
    });
    return {
      enabled: Boolean(res?.enabled),
      preview: Boolean(res?.preview),
    };
  } catch {
    return { enabled: false, preview: false };
  }
}

export async function listPickupRequestsApi(signal?: AbortSignal): Promise<PickupRequestRecord[]> {
  const res = await apiFetch<{ requests?: Array<Record<string, unknown>> }>('/pickup/requests', {
    method: 'GET',
    signal,
  });
  return Array.isArray(res?.requests) ? res.requests.map(toPickupRequestRecord) : [];
}

export async function submitPickupRequestApi(input: {
  garmentIds: number[];
  service: PickupServiceType;
  preferredDate: string;
  preferredTimeSlot: PickupTimeSlot;
  addressLine: string;
  phone: string;
  accessNote: string | null;
}, signal?: AbortSignal, idempotencyKey?: string): Promise<PickupRequestRecord> {
  await apiFetch('/pickup/consent', {
    method: 'POST',
    signal,
    body: JSON.stringify({ granted: true }),
  });
  signal?.throwIfAborted();
  const cleanKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  const res = await apiFetch<{ request?: Record<string, unknown> }>('/pickup/requests', {
    method: 'POST',
    signal,
    ...(cleanKey ? { headers: { 'X-Idempotency-Key': cleanKey } } : {}),
    body: JSON.stringify({
      garmentIds: input.garmentIds,
      service: input.service,
      preferredDate: input.preferredDate,
      preferredTimeSlot: input.preferredTimeSlot,
      addressLine: input.addressLine,
      phone: input.phone,
      accessNote: input.accessNote || null,
      status: 'submitted',
    }),
  });
  if (!res?.request || !String(res.request.id || '').trim()) {
    throw new Error('Missing pickup request response');
  }
  return toPickupRequestRecord(res.request);
}

export async function cancelPickupRequestApi(id: string, signal?: AbortSignal): Promise<PickupRequestRecord> {
  const res = await apiFetch<{ request?: Record<string, unknown> }>(
    `/pickup/requests/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      signal,
      body: JSON.stringify({ status: 'cancelled' }),
    }
  );
  if (!res?.request) {
    throw new Error('Missing cancelled pickup request response');
  }
  return toPickupRequestRecord(res.request);
}
