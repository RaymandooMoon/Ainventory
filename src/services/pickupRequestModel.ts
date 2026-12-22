import { tx } from '../utils/i18n.ts';

export const PICKUP_SERVICES = ['laundry', 'care', 'resale', 'donation'] as const;
export type PickupServiceType = (typeof PICKUP_SERVICES)[number];

export const PICKUP_TIME_SLOTS = ['dawn', 'morning', 'afternoon', 'evening', 'night'] as const;
export type PickupTimeSlot = (typeof PICKUP_TIME_SLOTS)[number];

export const PICKUP_PARTNER_STATUSES = [
  'received',
  'scheduled',
  'picked_up',
  'in_progress',
  'completed',
  'cancelled',
] as const;
export type PickupPartnerStatus = (typeof PICKUP_PARTNER_STATUSES)[number];

export type PickupLifecycleStatus = 'draft' | 'submitted' | 'cancelled' | 'completed';
export type PickupStepKey = 'purpose_garments' | 'schedule' | 'consent' | 'contact' | 'confirm';

export interface PickupStepDescriptor {
  key: PickupStepKey;
  labelKo: string;
  labelEn: string;
  ariaLabelKo: string;
  ariaLabelEn: string;
}

export const PICKUP_STEPS: readonly PickupStepDescriptor[] = [
  { key: 'purpose_garments', labelKo: '목적·옷', labelEn: 'Purpose', ariaLabelKo: '1단계 목적과 옷 선택', ariaLabelEn: 'Step 1: Purpose and clothes' },
  { key: 'schedule', labelKo: '날짜·시간', labelEn: 'Date', ariaLabelKo: '2단계 날짜와 시간 선택', ariaLabelEn: 'Step 2: Date and time slot' },
  { key: 'consent', labelKo: '동의', labelEn: 'Consent', ariaLabelKo: '3단계 별도 동의', ariaLabelEn: 'Step 3: Separate consent' },
  { key: 'contact', labelKo: '주소·연락처', labelEn: 'Address', ariaLabelKo: '4단계 주소와 연락처 입력', ariaLabelEn: 'Step 4: Address and phone' },
  { key: 'confirm', labelKo: '확인', labelEn: 'Confirm', ariaLabelKo: '5단계 확인 및 신청', ariaLabelEn: 'Step 5: Review and submit' },
] as const;

export const PICKUP_MIN_DATE_OFFSET_DAYS = 1;
export const PICKUP_MAX_DATE_OFFSET_DAYS = 30;
export const PICKUP_ADDRESS_MIN = 5;
export const PICKUP_ADDRESS_MAX = 200;
export const PICKUP_ACCESS_NOTE_MAX = 200;
export const PICKUP_MAX_GARMENTS = 30;

export const PREVIEW_DUMMY_ADDRESS_KO = '서울특별시 예시구 예시로 1';
export const PREVIEW_DUMMY_ADDRESS_EN = '1 Example-ro, Example-gu, Seoul';
export const PREVIEW_DUMMY_PHONE = '010-0000-0000';

export const PICKUP_PREVIEW_BANNER_KO =
  '미리보기예요. 실제로 신청되지 않고 아무 정보도 저장되지 않아요. 가상의 주소만 넣어 주세요.';
export const PICKUP_PREVIEW_BANNER_EN =
  'This is a preview. Nothing is submitted or saved. Please enter a made-up address only.';

export const PICKUP_CONSENT_PRIMARY_KO =
  '주소, 연락처, 출입 메모는 수거 파트너에게만 전달되고, 수거가 끝나거나 취소된 뒤 30일 안에 지워져요';
export const PICKUP_CONSENT_PRIMARY_EN =
  'Your address, phone number, and entry notes are shared only with the pickup partner and deleted within 30 days after pickup is completed or cancelled.';

export const PICKUP_CONSENT_PAYMENT_KO =
  '앱 안에서 결제하지 않아요. 비용과 배상은 수거 파트너가 맡아요.';
export const PICKUP_CONSENT_PAYMENT_EN =
  'No payment happens in the app. Fees and damage or loss claims are handled by the pickup partner.';

export const PICKUP_ACCESS_NOTE_HINT_KO = '공동현관 비밀번호처럼 꼭 필요할 때만 적어 주세요';
export const PICKUP_ACCESS_NOTE_HINT_EN =
  'Only add details like a building entry code when strictly needed.';

export interface PickupConfig {
  enabled: boolean;
  preview: boolean;
}

export interface PickupUser {
  id?: number;
  defaultCloset?: string | null;
  username?: string | null;
  role?: string | null;
  isSampleDemo?: boolean;
  isSiteDemo?: boolean;
  authProvider?: string | null;
}

export function getPickupAccountKey(user?: PickupUser | null): string {
  return JSON.stringify([
    user?.id, user?.username, user?.role, user?.defaultCloset,
    user?.isSampleDemo, user?.isSiteDemo, user?.authProvider,
  ]);
}

export function getPickupSessionKey(
  user: PickupUser | null | undefined,
  garmentId: number | undefined,
  config: PickupConfig
): string | null {
  if (!config.enabled && !config.preview) return null;
  return `${getPickupAccountKey(user)}-${garmentId ?? 'none'}-${config.preview ? 'preview' : 'live'}`;
}

export interface PickupGarmentOption {
  id: number;
  name: string;
  category?: string;
  subcategory?: string;
  color_name?: string;
  image_url?: string;
  closet_owner?: string;
  owner_user_id?: number | null;
  ownership_scope?: string | null;
}

export interface PickupFormState {
  service: PickupServiceType | '';
  garmentIds: number[];
  preferredDate: string;
  preferredTimeSlot: PickupTimeSlot | '';
  consentChecked: boolean;
  addressLine: string;
  phone: string;
  accessNote: string;
}

export interface PickupStepValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface PickupRequestRecord {
  id: string;
  garmentIds: number[];
  service: PickupServiceType;
  preferredDate: string | null;
  preferredTimeSlot: PickupTimeSlot | null;
  status: PickupLifecycleStatus;
  partnerId: string | null;
  partnerRef: string | null;
  partnerStatus: PickupPartnerStatus | null;
  partnerStatusUpdatedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  purgeAfter?: string | null;
}

export interface BrowserPickupSubmitRequest {
  requestId: string;
  service: PickupServiceType;
  garmentIds: number[];
  preferredDate: string;
  preferredTimeSlot: PickupTimeSlot;
  addressLine: string;
  phone: string;
  accessNote?: string | null;
}

export interface BrowserPickupPartnerAdapter {
  id: string;
  submit: (request: BrowserPickupSubmitRequest) => Promise<{ partnerRef: string; status: PickupPartnerStatus }>;
  getStatus: (partnerRef: string) => Promise<{ status: PickupPartnerStatus; updatedAtIso: string }>;
  cancel: (partnerRef: string) => Promise<{ status: PickupPartnerStatus }>;
}

const ISO_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const PHONE_ALLOWED_CHARS_RE = /^[0-9+\s()-]+$/;
const KR_PHONE_RE =
  /^(?:010\d{8}|01[16789]\d{7,8}|02\d{7,8}|0(?:3[1-3]|4[1-4]|5[1-5]|6[1-4]|70)\d{7,8}|050\d{8,9})$/;

export function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addCalendarDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

export function getPickupDateRange(now: Date = new Date()): {
  today: string;
  minDate: string;
  maxDate: string;
} {
  return {
    today: formatLocalIsoDate(now),
    minDate: formatLocalIsoDate(addCalendarDays(now, PICKUP_MIN_DATE_OFFSET_DAYS)),
    maxDate: formatLocalIsoDate(addCalendarDays(now, PICKUP_MAX_DATE_OFFSET_DAYS)),
  };
}

export function isPickupDateInRange(raw: string, now: Date = new Date()): boolean {
  if (typeof raw !== 'string') return false;
  const match = ISO_DATE_RE.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    return false;
  }
  const { minDate, maxDate } = getPickupDateRange(now);
  return raw >= minDate && raw <= maxDate;
}

export function stripUnsafeControlChars(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x1f && code !== 0x7f && !(code >= 0x200b && code <= 0x200f)) {
      out += ch;
    }
  }
  return out;
}

export function normalizeKoreanPhoneClient(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 24 ||
    !PHONE_ALLOWED_CHARS_RE.test(trimmed) ||
    trimmed.indexOf('+', 1) !== -1
  ) {
    return null;
  }
  let digits = trimmed.replace(/[\s()-]/g, '');
  if (digits.startsWith('+82')) {
    const rest = digits.slice(3);
    digits = rest.startsWith('0') ? rest : `0${rest}`;
  } else if (digits.startsWith('+')) {
    return null;
  }
  if (!KR_PHONE_RE.test(digits)) return null;
  if (digits.startsWith('02')) {
    if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
    return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  if (digits.startsWith('050') && digits.length === 12) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
}

export function getPreviewDummyContact(lang: string = 'ko'): {
  addressLine: string;
  phone: string;
  accessNote: string;
} {
  return {
    addressLine: lang === 'en' ? PREVIEW_DUMMY_ADDRESS_EN : PREVIEW_DUMMY_ADDRESS_KO,
    phone: PREVIEW_DUMMY_PHONE,
    accessNote: '',
  };
}

export function createInitialPickupFormState(options: {
  initialGarmentId?: number | null;
  preview?: boolean;
  lang?: string;
  now?: Date;
} = {}): PickupFormState {
  const { minDate } = getPickupDateRange(options.now);
  const initialId = Number(options.initialGarmentId);
  const garmentIds = Number.isInteger(initialId) && initialId > 0 ? [initialId] : [];
  const dummy = options.preview
    ? getPreviewDummyContact(options.lang)
    : { addressLine: '', phone: '', accessNote: '' };
  return {
    service: 'laundry',
    garmentIds,
    preferredDate: minDate,
    preferredTimeSlot: 'morning',
    consentChecked: false,
    addressLine: dummy.addressLine,
    phone: dummy.phone,
    accessNote: dummy.accessNote,
  };
}

export function validatePickupStep(
  stepIndex: number,
  state: PickupFormState,
  options: { now?: Date; lang?: string } = {}
): PickupStepValidationResult {
  const lang = options.lang || 'ko';
  const errors: Record<string, string> = {};

  if (stepIndex === 0) {
    if (!PICKUP_SERVICES.includes(state.service as PickupServiceType)) {
      errors.service = tx(lang, '수거 목적을 선택해 주세요.', 'Please choose a pickup purpose.');
    }
    const uniqueValid = Array.from(
      new Set((state.garmentIds || []).filter((id) => Number.isInteger(id) && id > 0))
    );
    if (uniqueValid.length === 0) {
      errors.garmentIds = tx(lang, '수거할 옷을 1벌 이상 선택해 주세요.', 'Please select at least one garment.');
    } else if (uniqueValid.length > PICKUP_MAX_GARMENTS) {
      errors.garmentIds = tx(
        lang,
        `한 번에 최대 ${PICKUP_MAX_GARMENTS}벌까지 신청할 수 있어요.`,
        `You can select up to ${PICKUP_MAX_GARMENTS} items per request.`
      );
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  if (stepIndex === 1) {
    if (!isPickupDateInRange(state.preferredDate, options.now)) {
      errors.preferredDate = tx(
        lang,
        '내일부터 30일 이내의 날짜를 선택해 주세요.',
        'Please pick a date from tomorrow through 30 days ahead.'
      );
    }
    if (!PICKUP_TIME_SLOTS.includes(state.preferredTimeSlot as PickupTimeSlot)) {
      errors.preferredTimeSlot = tx(lang, '희망 시간대를 선택해 주세요.', 'Please choose a preferred time slot.');
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  if (stepIndex === 2) {
    if (state.consentChecked !== true) {
      errors.consent = tx(
        lang,
        '주소와 연락처 전달에 동의해야 다음 단계로 넘어갈 수 있어요.',
        'Please agree before entering your address and phone.'
      );
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  if (stepIndex === 3) {
    const cleanAddress = stripUnsafeControlChars(String(state.addressLine || ''))
      .replace(/\s+/g, ' ')
      .trim();
    const addrLen = [...cleanAddress].length;
    if (addrLen < PICKUP_ADDRESS_MIN || addrLen > PICKUP_ADDRESS_MAX) {
      errors.addressLine = tx(
        lang,
        `수거 주소는 ${PICKUP_ADDRESS_MIN}자 이상 ${PICKUP_ADDRESS_MAX}자 이하로 입력해 주세요.`,
        `Enter an address between ${PICKUP_ADDRESS_MIN} and ${PICKUP_ADDRESS_MAX} characters.`
      );
    }
    if (!normalizeKoreanPhoneClient(state.phone)) {
      errors.phone = tx(lang, '유효한 한국 전화번호를 입력해 주세요.', 'Please enter a valid Korean phone number.');
    }
    const cleanNote = stripUnsafeControlChars(String(state.accessNote || ''))
      .replace(/\s+/g, ' ')
      .trim();
    if ([...cleanNote].length > PICKUP_ACCESS_NOTE_MAX) {
      errors.accessNote = tx(
        lang,
        `출입 안내는 ${PICKUP_ACCESS_NOTE_MAX}자 이하로 입력해 주세요.`,
        `Entry note must be ${PICKUP_ACCESS_NOTE_MAX} characters or fewer.`
      );
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  if (stepIndex === 4) {
    for (let idx = 0; idx < 4; idx += 1) {
      Object.assign(errors, validatePickupStep(idx, state, options).errors);
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  return { valid: false, errors: { step: 'Invalid step' } };
}

export function canAdvancePickupStep(
  stepIndex: number,
  state: PickupFormState,
  options: { now?: Date } = {}
): boolean {
  return validatePickupStep(stepIndex, state, options).valid;
}

export function filterEligiblePickupGarments(
  closetGarments: ReadonlyArray<Partial<PickupGarmentOption>> = [],
  user: { id?: number; defaultCloset?: string | null } | null = null,
  initialGarment: Partial<PickupGarmentOption> | null = null,
  preview: boolean = false
): PickupGarmentOption[] {
  const userId = Number(user?.id || 0);
  const ownDefaultCloset = String(user?.defaultCloset || '').trim();
  const candidates: Array<Partial<PickupGarmentOption>> = [];
  if (initialGarment) candidates.push(initialGarment);
  for (const item of closetGarments || []) {
    if (item) candidates.push(item);
  }

  const seen = new Set<number>();
  const eligible: PickupGarmentOption[] = [];
  for (const item of candidates) {
    const id = Number(item.id);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    const closetOwner = String(item.closet_owner || '').trim();
    if (closetOwner.startsWith('wishlist_u')) continue;
    if (!preview) {
      if (closetOwner === 'sample') continue;
      const rowOwnerId =
        item.owner_user_id !== null && item.owner_user_id !== undefined
          ? Number(item.owner_user_id)
          : null;
      if (rowOwnerId !== null && rowOwnerId > 0) {
        if (userId > 0 && rowOwnerId !== userId) continue;
      } else if (
        item.ownership_scope === 'shared' &&
        ownDefaultCloset &&
        closetOwner &&
        closetOwner !== ownDefaultCloset
      ) {
        continue;
      }
    }
    seen.add(id);
    eligible.push({
      id,
      name: String(item.name || ''),
      category: item.category,
      subcategory: item.subcategory,
      color_name: item.color_name,
      // Only bundled demo images may load in preview. Other URLs use the static seed fallback.
      image_url: preview && !/^\/seed\/[\w-]+\.(?:webp|png|jpe?g)$/i.test(item.image_url || '')
        ? undefined
        : item.image_url,
      closet_owner: item.closet_owner,
      owner_user_id: item.owner_user_id,
      ownership_scope: item.ownership_scope,
    });
  }
  return eligible;
}

export function getPickupServiceMeta(
  service: PickupServiceType,
  lang: string = 'ko'
): { label: string; hint: string } {
  switch (service) {
    case 'laundry':
      return { label: tx(lang, '세탁', 'Laundry'), hint: tx(lang, '드라이클리닝·물세탁', 'Dry clean & wash') };
    case 'care':
      return { label: tx(lang, '케어·수선', 'Care & repair'), hint: tx(lang, '얼룩 제거·보풀·수선', 'Stain care & repair') };
    case 'resale':
      return { label: tx(lang, '중고 판매', 'Resale'), hint: tx(lang, '위탁·리셀 수거', 'Consignment pickup') };
    case 'donation':
      return { label: tx(lang, '기부', 'Donation'), hint: tx(lang, '안 입는 옷 나눔', 'Donate clothes') };
  }
}

export function getPickupTimeSlotMeta(
  slot: PickupTimeSlot,
  lang: string = 'ko'
): { label: string; window: string } {
  switch (slot) {
    case 'dawn':
      return { label: tx(lang, '새벽', 'Dawn'), window: '00:00–07:00' };
    case 'morning':
      return { label: tx(lang, '오전', 'Morning'), window: '07:00–12:00' };
    case 'afternoon':
      return { label: tx(lang, '오후', 'Afternoon'), window: '12:00–18:00' };
    case 'evening':
      return { label: tx(lang, '저녁', 'Evening'), window: '18:00–21:00' };
    case 'night':
      return { label: tx(lang, '심야', 'Night'), window: '21:00–24:00' };
  }
}

export function getPickupStatusDisplay(
  partnerStatus: PickupPartnerStatus | string | null | undefined,
  _fallbackStatus: PickupLifecycleStatus | string | null | undefined,
  lang: string = 'ko'
): { code: string; label: string; tone: 'active' | 'done' | 'cancelled' | 'neutral' } {
  switch (partnerStatus) {
    case 'received':
      return { code: partnerStatus, label: tx(lang, '신청됨', 'Requested'), tone: 'active' };
    case 'scheduled':
      return { code: partnerStatus, label: tx(lang, '방문 예정', 'Scheduled'), tone: 'active' };
    case 'picked_up':
      return { code: partnerStatus, label: tx(lang, '수거 완료', 'Picked up'), tone: 'neutral' };
    case 'in_progress':
      return { code: partnerStatus, label: tx(lang, '진행 중', 'In progress'), tone: 'neutral' };
    case 'completed':
      return { code: partnerStatus, label: tx(lang, '완료', 'Completed'), tone: 'done' };
    case 'cancelled':
      return { code: partnerStatus, label: tx(lang, '취소', 'Cancelled'), tone: 'cancelled' };
    default:
      return { code: 'unknown', label: tx(lang, '상태 확인 중', 'Checking status'), tone: 'neutral' };
  }
}

export function isPickupRequestCancellable(req: Pick<PickupRequestRecord, 'status' | 'partnerStatus'>): boolean {
  if (req.status !== 'submitted') return false;
  return req.partnerStatus === 'received' || req.partnerStatus === 'scheduled';
}

/**
 * In-browser copy of the `test` partner adapter used strictly in preview mode.
 * Keeps state only in this object's memory (never writes to storage, never sends network traffic,
 * never stores or logs address/phone/accessNote).
 */
export function createBrowserPreviewPickupAdapter(
  nowFn: () => number = () => Date.now()
): BrowserPickupPartnerAdapter {
  const jobs = new Map<string, { status: PickupPartnerStatus; updatedAtIso: string }>();
  let seq = 0;

  return {
    id: 'test',

    async submit(request) {
      if (
        !request.requestId ||
        !PICKUP_SERVICES.includes(request.service) ||
        !Array.isArray(request.garmentIds) ||
        request.garmentIds.length === 0 ||
        !request.addressLine.trim() ||
        !request.phone.trim()
      ) {
        throw new Error('Invalid preview pickup request');
      }
      seq += 1;
      const partnerRef = `preview_test_${seq}_${nowFn().toString(36)}`;
      const updatedAtIso = new Date(nowFn()).toISOString();
      jobs.set(partnerRef, { status: 'received', updatedAtIso });
      return { partnerRef, status: 'received' };
    },

    async getStatus(partnerRef) {
      const entry = jobs.get(partnerRef);
      if (!entry) throw new Error('Preview partner reference not found');
      return { status: entry.status, updatedAtIso: entry.updatedAtIso };
    },

    async cancel(partnerRef) {
      const entry = jobs.get(partnerRef);
      if (!entry) throw new Error('Preview partner reference not found');
      if (entry.status === 'cancelled') return { status: 'cancelled' };
      if (entry.status !== 'received' && entry.status !== 'scheduled') {
        throw new Error('Preview pickup request can no longer be cancelled');
      }
      const updatedAtIso = new Date(nowFn()).toISOString();
      jobs.set(partnerRef, { status: 'cancelled', updatedAtIso });
      return { status: 'cancelled' };
    },
  };
}
