/**
 * Pure field-whitelisting and formatting helpers for resale listing purchase proof
 * and garment care history. Strictly strips card, order, contact, address, and barcode data.
 */

const MIN_YEAR = 1990;
const MAX_YEAR = 2100;
const MAX_PRICE_KRW = 1_000_000_000;
const MAX_COUNT = 999;
const MAX_STORE_LEN = 24;

/** @type {Readonly<Record<string, string>>} */
const ACQ_CHANNEL = Object.freeze({
  new_online_url: 'official_online',
  new_online_capture: 'official_online',
  new_offline_tag: 'in_store',
});

/** @type {Readonly<Record<string, { ko: string; en: string }>>} */
const CHANNEL_LABELS = Object.freeze({
  official_online: { ko: '공식 온라인', en: 'Official online' },
  in_store: { ko: '오프라인 매장', en: 'In-store' },
});

/** @type {Readonly<Record<string, string>>} */
const CLEAN_MAP = Object.freeze({
  dry_clean: 'dry_clean', dry_clean_only: 'dry_clean', dryclean: 'dry_clean', 'dry-clean': 'dry_clean', 드라이클리닝: 'dry_clean', 드라이: 'dry_clean',
  hand_wash: 'hand_wash', handwash: 'hand_wash', 'hand-wash': 'hand_wash', 손세탁: 'hand_wash',
  wool_delicate: 'wool_delicate', delicate: 'wool_delicate', wool: 'wool_delicate', 울세탁: 'wool_delicate',
  spot_clean: 'specialty_care', leather_care: 'specialty_care', specialty_care: 'specialty_care', 전문케어: 'specialty_care', 가죽케어: 'specialty_care',
  machine_normal: 'wash', laundry: 'wash', wash: 'wash', washed: 'wash', clean: 'wash', cleaned: 'wash', 세탁: 'wash', 물세탁: 'wash',
});

const CLEAN_PRIORITY = ['dry_clean', 'specialty_care', 'hand_wash', 'wool_delicate', 'wash'];
const REPAIR_TYPES = new Set(['repair', 'repairs', 'alteration', 'alterations', 'tailor', 'tailoring', 'mend', 'mending', '수선']);

/** @type {Readonly<Record<string, { ko: string; enPast: string; enLast: string; enSg: string; enPl: string; koLbl: string; enLbl: string }>>} */
const CLEAN_LABELS = Object.freeze({
  dry_clean: { ko: '드라이클리닝', enPast: 'Dry cleaned', enLast: 'Last dry cleaned', enSg: 'dry cleaning', enPl: 'dry cleanings', koLbl: '드라이클리닝 전용', enLbl: 'Dry clean only' },
  hand_wash: { ko: '손세탁', enPast: 'Hand washed', enLast: 'Last hand washed', enSg: 'hand wash', enPl: 'hand washes', koLbl: '단독 손세탁', enLbl: 'Hand wash' },
  wool_delicate: { ko: '울·니트 세탁', enPast: 'Delicate washed', enLast: 'Last delicate washed', enSg: 'delicate wash', enPl: 'delicate washes', koLbl: '울·니트 코스', enLbl: 'Wool / delicate' },
  specialty_care: { ko: '전문 케어', enPast: 'Specialty care', enLast: 'Last specialty care', enSg: 'specialty care session', enPl: 'specialty care sessions', koLbl: '전문 케어', enLbl: 'Specialty care' },
  wash: { ko: '세탁', enPast: 'Cleaned', enLast: 'Last cleaned', enSg: 'wash', enPl: 'washes', koLbl: '일반 물세탁', enLbl: 'Machine wash' },
});

/** @param {unknown} raw @returns {Record<string, any> | null} */
function asObj(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return /** @type {Record<string, any>} */ (raw);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object' && !Array.isArray(p)) return /** @type {Record<string, any>} */ (p);
    } catch { return null; }
  }
  return null;
}

/** @param {number} y @param {number} m @returns {string | null} */
function fmtYm(y, m) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || y < MIN_YEAR || y > MAX_YEAR || m < 1 || m > 12) return null;
  return `${y}-${String(m).padStart(2, '0')}`;
}

/** @param {unknown} raw @returns {string | null} */
export function normalizeYearMonth(raw) {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : fmtYm(raw.getUTCFullYear(), raw.getUTCMonth() + 1);
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m =
    /^(\d{4})[-./](\d{1,2})(?:[-./]\d{1,2})?(?:[T\s].*)?$/.exec(s) ||
    /^(\d{4})\s*년\s*(\d{1,2})\s*월(?:\s*\d{1,2}\s*일)?/.exec(s) ||
    /^(\d{4})(\d{2})(?:\d{2})?$/.exec(s);
  return m ? fmtYm(Number(m[1]), Number(m[2])) : null;
}

/** @param {...unknown} vals @returns {string | null} */
function latestYm(...vals) {
  let best = null;
  for (const v of vals) {
    const ym = normalizeYearMonth(v);
    if (ym && (!best || ym > best)) best = ym;
  }
  return best;
}

/** @param {unknown} raw @returns {number | null} */
export function parseSafePriceKrw(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  let n = NaN;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t || !/^[\s₩원,0-9.]+$/.test(t)) return null;
    const c = t.replace(/[₩원,\s]/g, '');
    if (!c || (c.match(/\./g) || []).length > 1) return null;
    n = Number(c);
  }
  return Number.isFinite(n) && n > 0 && n <= MAX_PRICE_KRW ? Math.round(n) : null;
}

/** @param {unknown} amount @param {string} [lang='ko'] @returns {string} */
export function formatResalePriceKrw(amount, lang = 'ko') {
  const rounded = parseSafePriceKrw(amount);
  return rounded === null ? '' : `₩${rounded.toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR')}`;
}

/** @param {unknown} raw @returns {number} */
function safeCount(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_COUNT, Math.round(n)) : 0;
}

/** @param {unknown} raw @returns {string | null} */
export function sanitizeStoreOrChannel(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (!s) return null;
  s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, ' ');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  s = s.replace(
    /(?:주문\s*번호|영수증\s*번호|승인\s*번호|카드\s*번호|카드사|바코드|우편\s*번호|전화\s*번호|연락처|구매자|주문자|수령인|배송지|주소|\border\s*(?:no\.?|num(?:ber)?|id|#)|\breceipt\s*(?:no\.?|num(?:ber)?|id|#)|\bapproval\s*(?:no\.?|code|num(?:ber)?|#)|\bauth\s*code|\bcard\s*(?:no\.?|num(?:ber)?|issuer|#)|\bbarcode\b|\bpostal\s*code\b|\bzip\s*code\b|\bphone\b|\bmobile\b|\btel\b|\bbuyer\b|\bcustomer\b)\s*[:#=-]?\s*[^\s,;/()]+/gi,
    ' '
  );
  s = s.replace(/(?:(?:\d{2,4}|[*xX•]{2,4})[\s-]){2,3}(?:\d{2,4}|[*xX•]{2,4})/g, ' ');
  s = s.replace(/(?:[*xX•]{2,}[\s-]?\d{2,4}|\d{2,4}[\s-]?[*xX•]{2,})/g, ' ');
  s = s.replace(/(?:\+?\d{1,3}[\s.-])?(?:\(?\d{2,4}\)?[\s.-])\d{3,4}[\s.-]\d{4}/g, ' ');
  s = s.replace(/\b0(?:1[016789]|2|[3-6]\d|70)\d{7,8}\b/g, ' ');
  s = s.replace(/\b1[568]\d{2}[\s.-]?\d{4}\b/g, ' ');
  s = s.replace(
    /(?:서울(?:특별시|시)?|부산(?:광역시|시)?|대구(?:광역시|시)?|인천(?:광역시|시)?|광주(?:광역시|시)?|대전(?:광역시|시)?|울산(?:광역시|시)?|세종(?:특별자치시|시)?|경기(?:도)?|강원(?:특별자치도|도)?|충청?[북남](?:도)?|전라?[북남](?:도)?|전북(?:특별자치도)?|경상?[북남](?:도)?|제주(?:특별자치도|도)?)\s+[가-힣0-9]+(?:구|군|시)(?=\s|$).*$/,
    ' '
  );
  // Road-name addresses without a city prefix ("테헤란로 123", "성수이로7길 15").
  s = s.replace(/(?:^|\s)[가-힣0-9]+(?:로|길)\s*\d+(?:-\d+)?.*$/, ' ');
  s = s.replace(/(?:^|\s)[가-힣0-9]+(?:동|읍|면)\s+\d+(?:-\d+)?.*$/, ' ');
  s = s.replace(
    /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Court|Ct\.?|Suite|Ste\.?|Apt\.?)\b.*$/i,
    ' '
  );
  s = s.replace(/\b\d{5,}\b/g, ' ');
  s = s.replace(/\(\s*[,;/|\-:·\s]*\)|\[\s*[,;/|\-:·\s]*\]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim().replace(/^[,;/|\-:·()\s]+|[,;/|\-:·()\s]+$/g, '').trim();
  if (!s || !/[A-Za-z가-힣]/.test(s)) return null;
  if (s.length > MAX_STORE_LEN || s.split(/\s+/).length > 4) return null;
  if (/\d{3,}/.test(s) || s.includes('@')) return null;
  if (/(?:https?:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}(?:\/|\s|$))/i.test(s)) return null;
  if (
    /(?:^|\s)(?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청?[북남]|전라?[북남]|전북|경상?[북남]|제주)(?:특별시|광역시|특별자치시|특별자치도|시|도)|[가-힣]{2,}(?:구|읍|면)|[가-힣0-9]+(?:로|길)\s*\d+|[가-힣0-9]+\d+(?:로|길)|[가-힣0-9]+동\s*\d+|\d+층|\d+호|지하\s*\d|번지|우편번호|배송지|주소|아파트|오피스텔)(?:\s|$)/.test(s) ||
    /\b(?:street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|drive|dr\.?|lane|ln\.?|way|court|ct\.?|suite|ste\.?|apt\.?|apartment|floor|fl\.?|unit|bldg|building|zip|postal|address)\b/i.test(s)
  ) {
    return null;
  }
  if (
    /\b(?:order|ord|card|visa|master(?:card)?|amex|ending|last4|receipt|rcpt|approval|appr|auth|invoice|txn|transaction|payment|paid|billing|shipping|tracking|barcode|phone|mobile|tel|email|buyer|customer|recipient|account)\b/i.test(s) ||
    /(?:주문|카드|승인|영수증|결제|송장|운송장|배송|수령인|구매자|고객|전화|연락처|휴대폰|바코드|계좌|할부|일시불)/.test(s)
  ) {
    return null;
  }
  return s;
}

/** @param {unknown} rawReceipt */
function pickReceiptFields(rawReceipt) {
  const r = asObj(rawReceipt);
  if (!r) return null;
  return {
    orderScreenshot: r.kind === 'order_screenshot',
    month: normalizeYearMonth(r.purchaseDate ?? r.purchase_date ?? r.date),
    priceKrw: parseSafePriceKrw(
      r.totalAmountKrw ?? r.total_amount_krw ?? r.pricePaid ?? r.price_paid ?? r.amountKrw ?? r.amount_krw ?? r.amount ?? r.price
    ),
    verified: Boolean(
      r.verified === true ||
      r.receiptVerified === true ||
      r.receiptCheck === 'checked' ||
      String(r.verifiedAt || r.verified_at || '').trim()
    ),
    unverified:
      r.verified === false ||
      r.receiptVerified === false ||
      r.receiptCheck === 'not_checked' ||
      r.inspectionMode === 'magic_bytes_only' ||
      r.inspectionMode === 'consent_missing',
  };
}

/** @param {Array<{ month: string | null; priceKrw: number | null }>} copies */
function pickConsistentReceiptCopy(copies) {
  if (copies.length === 0) return { conflict: false, month: null, priceKrw: null };
  const first = copies[0];
  for (let i = 1; i < copies.length; i += 1) {
    if (copies[i].month !== first.month || copies[i].priceKrw !== first.priceKrw) {
      return { conflict: true, month: null, priceKrw: null };
    }
  }
  return { conflict: false, month: first.month, priceKrw: first.priceKrw };
}

/** @param {unknown} garment @param {unknown} [receiptOverride=null] */
export function whitelistPurchaseProof(garment, receiptOverride = null) {
  /** @type {Record<string, any>} */
  const g = asObj(garment) || {};
  const verifiedCopies = [];
  const neutralCopies = [];
  const copies = [receiptOverride, g.receipt, g.receipt_meta, g.receipt_meta_json].map(pickReceiptFields);
  // A captured order cannot verify a purchase, even with a stale timestamp or override.
  const orderScreenshot = g.ownership_proof_method === 'order_screenshot' || copies.some((p) => p?.orderScreenshot);
  let hasExplicitUnverified = orderScreenshot;

  for (const p of orderScreenshot ? [] : copies) {
    if (!p) continue;
    if (p.verified && !p.unverified) {
      verifiedCopies.push(p);
    } else if (p.unverified) {
      hasExplicitUnverified = true;
    } else {
      neutralCopies.push(p);
    }
  }

  let rMonth = null;
  let rPrice = null;
  let rawHasReceipt = false;
  let receiptConflict = false;

  if (verifiedCopies.length > 0) {
    // Keep date and total paired from a verified copy; hide receipt if verified copies disagree.
    const picked = pickConsistentReceiptCopy(verifiedCopies);
    receiptConflict = picked.conflict;
    if (!picked.conflict) {
      rawHasReceipt = true;
      rMonth = picked.month;
      rPrice = picked.priceKrw;
    }
  } else if (!hasExplicitUnverified && String(g.receipt_verified_at || '').trim()) {
    // Older rows can carry a verified time although their record says the receipt was never checked.
    const detailCopies = neutralCopies.filter((c) => c.month !== null || c.priceKrw !== null);
    const picked = pickConsistentReceiptCopy(detailCopies);
    receiptConflict = picked.conflict;
    if (!picked.conflict) {
      rawHasReceipt = true;
      rMonth = picked.month;
      rPrice = picked.priceKrw;
    }
  }

  const memberMonth = normalizeYearMonth(g.purchase_date);
  const receiptDateMismatch = Boolean(
    rawHasReceipt && memberMonth && rMonth && memberMonth !== rMonth
  );
  const hasReceipt = rawHasReceipt && !receiptDateMismatch;
  const acq = String(g.acquisition_type || '').trim().toLowerCase();
  const storeChannelKey = Object.prototype.hasOwnProperty.call(ACQ_CHANNEL, acq) ? ACQ_CHANNEL[acq] : null;
  const fallbackMonth =
    !rawHasReceipt && !receiptConflict && !hasExplicitUnverified
      ? neutralCopies.find((c) => c.month)?.month || null
      : null;
  const purchaseMonth = memberMonth || rMonth || fallbackMonth || null;
  const receiptMonth = hasReceipt ? rMonth : null;
  const receiptTotalKrw = hasReceipt ? (rPrice ?? null) : null;
  const hasData = Boolean(hasReceipt || purchaseMonth || storeChannelKey);
  const priceKrw = hasData ? (parseSafePriceKrw(g.price ?? g.purchase_price) ?? null) : null;
  return Object.freeze({
    hasData,
    hasReceipt,
    purchaseMonth,
    receiptMonth,
    storeName: null,
    storeChannelKey,
    priceKrw,
    receiptTotalKrw,
    receiptDateMismatch,
    receiptConflict,
  });
}

/** @param {string | null} channelKey @param {string} [lang='ko'] */
function localizeChannel(channelKey, lang = 'ko') {
  if (channelKey && Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, channelKey)) {
    return lang === 'en' ? CHANNEL_LABELS[channelKey].en : CHANNEL_LABELS[channelKey].ko;
  }
  return null;
}

/** @param {Record<string, any> | null | undefined} proof @param {string} [lang='ko'] */
export function formatPurchaseProofLine(proof, lang = 'ko') {
  if (!proof || !proof.hasData) return null;
  const isEn = lang === 'en';
  const store = localizeChannel(proof.storeChannelKey, lang);
  const garmentPrice = parseSafePriceKrw(proof.priceKrw);
  const receiptTotal =
    proof.hasReceipt && !proof.receiptDateMismatch ? parseSafePriceKrw(proof.receiptTotalKrw) : null;
  const priceText =
    garmentPrice !== null
      ? `${isEn ? 'price' : '가격'} ${formatResalePriceKrw(garmentPrice, lang)}`
      : '';
  const totalText =
    receiptTotal !== null && receiptTotal !== garmentPrice
      ? `${isEn ? 'receipt total' : '영수증 합계'} ${formatResalePriceKrw(receiptTotal, lang)}`
      : '';
  const dateParts = proof.hasReceipt
    ? proof.receiptMonth
      ? [proof.receiptMonth]
      : [
          isEn ? 'no receipt date' : '영수증 날짜 없음',
          proof.purchaseMonth
            ? isEn
              ? `member-entered month ${proof.purchaseMonth}`
              : `회원이 적은 구매월 ${proof.purchaseMonth}`
            : '',
        ].filter(Boolean)
    : [proof.purchaseMonth].filter(Boolean);
  const details = [...dateParts, store, priceText, totalText].filter(Boolean);
  if (proof.hasReceipt) {
    const head = isEn ? 'Purchase receipt on file' : '구매 영수증 보유';
    return details.length > 0 ? `${head} (${details.join(', ')})` : head;
  }
  return details.length > 0 ? details.join(', ') : null;
}

/** @param {unknown} raw @returns {string | null} */
function normCleanMethod(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().toLowerCase();
  return t && Object.prototype.hasOwnProperty.call(CLEAN_MAP, t) ? CLEAN_MAP[t] : null;
}

/** @param {Record<string, any>} g */
function readCareProfile(g) {
  const det = asObj(g.garment_details) || asObj(g.garment_details_json);
  const p = asObj(det?.care_profile) || asObj(det?.careProfile) || asObj(g.care_profile);
  const labelWashMethod = normCleanMethod(p?.washMethod ?? p?.wash_method);
  const analysisSource = String(p?.analysisSource ?? p?.analysis_source ?? '').trim();
  const careLabelScanned = Boolean(
    p &&
      (p.source === 'care_label_scan' ||
        (p.source === 'mixed' && analysisSource === 'care_label_scan') ||
        String(p.careLabelImageUrl || p.care_label_image_url || '').trim())
  );
  return { careLabelMethod: careLabelScanned ? labelWashMethod : null, careLabelScanned };
}

/** @param {unknown} rawIds @returns {string[]} */
function parseIds(rawIds) {
  /** @param {unknown[]} arr */
  const norm = (arr) =>
    arr
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
      .map((v) => String(v).trim());
  if (Array.isArray(rawIds)) return norm(rawIds);
  if (typeof rawIds === 'string' && rawIds.trim()) {
    try {
      const p = JSON.parse(rawIds);
      if (Array.isArray(p)) return norm(p);
    } catch { return []; }
  }
  return [];
}

/** @param {unknown} gid @param {unknown} rawLogs */
function readWearLogs(gid, rawLogs) {
  if (!Array.isArray(rawLogs) || rawLogs.length === 0) return { count: 0, lastMonth: null };
  const targetId = gid !== null && gid !== undefined ? String(gid).trim() : '';
  if (!targetId) return { count: 0, lastMonth: null };
  let count = 0;
  let lastMonth = null;
  for (const item of rawLogs) {
    const log = asObj(item);
    if (!log) continue;
    const st = String(log.status || 'worn').trim().toLowerCase();
    if (st && st !== 'worn') continue;
    if (!parseIds(log.item_ids).includes(targetId)) continue;
    count += 1;
    lastMonth = latestYm(lastMonth, log.worn_date ?? log.wornDate ?? log.date);
  }
  return { count, lastMonth };
}

/** @param {unknown} rawEvents @param {unknown} rawRepairs */
function readCareEvents(rawEvents, rawRepairs) {
  /** @type {Record<string, { method: string; count: number; lastMonth: string | null }>} */
  const buckets = {};
  let repairCount = 0;
  let lastRepairMonth = null;

  for (const rawEv of Array.isArray(rawEvents) ? rawEvents : []) {
    const ev = asObj(rawEv);
    if (!ev) continue;
    const tok = String(ev.type ?? ev.kind ?? ev.method ?? ev.action ?? '').trim().toLowerCase();
    if (!tok) continue;
    const step = safeCount(ev.count) || 1;
    const ym = latestYm(ev.lastDate ?? ev.last_date, ev.date ?? ev.performed_at ?? ev.performedAt ?? ev.cleaned_at ?? ev.cleanedAt ?? ev.month);
    if (REPAIR_TYPES.has(tok)) {
      repairCount += step;
      lastRepairMonth = latestYm(lastRepairMonth, ym);
      continue;
    }
    const m = normCleanMethod(tok);
    if (!m) continue;
    if (!buckets[m]) buckets[m] = { method: m, count: 0, lastMonth: null };
    buckets[m].count += step;
    buckets[m].lastMonth = latestYm(buckets[m].lastMonth, ym);
  }

  const hasRepairsArr = Array.isArray(rawRepairs);
  for (const rawRep of hasRepairsArr ? rawRepairs : []) {
    const rep = asObj(rawRep);
    if (!rep) continue;
    repairCount += safeCount(rep.count) || 1;
    lastRepairMonth = latestYm(lastRepairMonth, rep.date ?? rep.performed_at ?? rep.performedAt ?? rep.month);
  }

  const methods = Object.values(buckets).sort((a, b) =>
    b.count - a.count ||
    (b.lastMonth || '').localeCompare(a.lastMonth || '') ||
    CLEAN_PRIORITY.indexOf(a.method) - CLEAN_PRIORITY.indexOf(b.method)
  );
  const primary = methods[0] || null;
  const latestMonth = latestYm(...methods.map((b) => b.lastMonth));
  return { primary, methods, latestMonth, repairCount, lastRepairMonth, hasRepairsArr };
}

/** @param {unknown} garment @param {Record<string, any>} [options={}] */
export function whitelistCareHistory(garment, options = {}) {
  /** @type {Record<string, any>} */
  const g = asObj(garment) || {};
  /** @type {Record<string, any>} */
  const opts = asObj(options) || {};
  const prof = readCareProfile(g);
  const logs = readWearLogs(g.id, opts.wearLogs ?? g.wear_logs);
  const wearCount = Math.max(safeCount(g.wear_count), logs.count);
  const lastWornMonth = latestYm(g.last_worn_date, logs.lastMonth);
  const evs = readCareEvents(opts.careEvents ?? g.care_events ?? g.careEvents ?? g.care_history, opts.repairs ?? g.repairs);
  const directWash = latestYm(g.last_washed_date, opts.lastWashedDate);
  const washCount = safeCount(g.wash_count);

  let cleaningMethod = null;
  let cleaningCount = 0;
  let methodLastCleanedMonth = null;
  let lastCleanedMonth = null;
  if (evs.primary) {
    cleaningMethod = evs.primary.method;
    cleaningCount = evs.primary.count;
    methodLastCleanedMonth =
      evs.primary.method === 'wash' ? latestYm(evs.primary.lastMonth, directWash) : evs.primary.lastMonth;
    lastCleanedMonth = latestYm(evs.latestMonth, directWash);
  } else if (washCount > 0 || directWash !== null) {
    cleaningMethod = 'wash';
    cleaningCount = washCount;
    methodLastCleanedMonth = directWash;
    lastCleanedMonth = directWash;
  }

  const hasNumRepair =
    g.repair_count !== undefined && g.repair_count !== null && g.repair_count !== '' &&
    Number.isFinite(Number(g.repair_count)) && Number(g.repair_count) >= 0;
  const expRepair = hasNumRepair ? Math.min(MAX_COUNT, Math.round(Number(g.repair_count))) : null;
  const repairCount = Math.max(evs.repairCount, expRepair || 0);
  const repairStatus =
    repairCount > 0
      ? 'recorded'
      : g.has_repairs === true
        ? 'recorded'
        : evs.hasRepairsArr || expRepair === 0 || g.has_repairs === false
          ? 'none'
          : 'unknown';
  const hasData = Boolean(
    wearCount > 0 ||
    lastWornMonth ||
    cleaningCount > 0 ||
    lastCleanedMonth ||
    prof.careLabelScanned ||
    repairCount > 0 ||
    g.has_repairs === true
  );

  const cleaningMethods = Object.freeze(
    evs.methods.map((entry) =>
      Object.freeze({ method: entry.method, count: entry.count, lastMonth: entry.lastMonth })
    )
  );

  return Object.freeze({
    hasData, wearCount, lastWornMonth, cleaningMethod, cleaningCount, methodLastCleanedMonth, lastCleanedMonth,
    cleaningMethods,
    careLabelScanned: prof.careLabelScanned, careLabelMethod: prof.careLabelMethod,
    repairCount, repairStatus, lastRepairMonth: evs.lastRepairMonth,
  });
}

/** @param {Record<string, any> | null | undefined} care @param {string} [lang='ko'] @returns {string[]} */
export function formatCareHistoryLines(care, lang = 'ko') {
  if (!care || !care.hasData) return [];
  const isEn = lang === 'en';
  /** @type {string[]} */
  const cleanParts = [];
  const recordedMethods = Array.isArray(care.cleaningMethods)
    ? care.cleaningMethods.filter(
        (entry) =>
          entry &&
          entry.count > 0 &&
          Object.prototype.hasOwnProperty.call(CLEAN_LABELS, entry.method)
      )
    : [];
  if (recordedMethods.length > 1) {
    const methodSummary = recordedMethods
      .map((entry) => {
        const label = CLEAN_LABELS[entry.method];
        return isEn
          ? `${entry.count} ${entry.count === 1 ? label.enSg : label.enPl}`
          : `${label.ko} ${entry.count}회`;
      })
      .join(', ');
    cleanParts.push(methodSummary);
    if (care.lastCleanedMonth) {
      cleanParts.push(
        isEn
          ? `${CLEAN_LABELS.wash.enLast}: ${care.lastCleanedMonth}`
          : `최근 ${CLEAN_LABELS.wash.ko}: ${care.lastCleanedMonth}`
      );
    }
  } else if (care.cleaningCount > 0 || care.lastCleanedMonth) {
    const isSpecific =
      Boolean(care.cleaningMethod) &&
      care.cleaningMethod !== 'wash' &&
      Object.prototype.hasOwnProperty.call(CLEAN_LABELS, care.cleaningMethod);
    const m = isSpecific ? CLEAN_LABELS[care.cleaningMethod] : CLEAN_LABELS.wash;
    const methodLast = isSpecific ? (care.methodLastCleanedMonth ?? null) : care.lastCleanedMonth;
    const w = care.cleaningCount === 1 ? 'time' : 'times';
    if (care.cleaningCount > 0 && methodLast) {
      cleanParts.push(
        isEn ? `${m.enPast} ${care.cleaningCount} ${w}, last ${methodLast}` : `${m.ko} ${care.cleaningCount}회, 마지막 ${methodLast}`
      );
    } else if (care.cleaningCount > 0) {
      cleanParts.push(isEn ? `${m.enPast} ${care.cleaningCount} ${w}` : `${m.ko} ${care.cleaningCount}회`);
    } else if (methodLast) {
      cleanParts.push(isEn ? `${m.enLast}: ${methodLast}` : `최근 ${m.ko}: ${methodLast}`);
    }
    if (isSpecific && care.lastCleanedMonth && (!methodLast || care.lastCleanedMonth > methodLast)) {
      cleanParts.push(
        isEn ? `${CLEAN_LABELS.wash.enLast}: ${care.lastCleanedMonth}` : `최근 ${CLEAN_LABELS.wash.ko}: ${care.lastCleanedMonth}`
      );
    }
  }
  const cleanText = cleanParts.join(' · ');

  let wearText = '';
  if (care.wearCount > 0 || care.lastWornMonth) {
    const w = care.wearCount === 1 ? 'time' : 'times';
    if (cleanText) {
      wearText = care.wearCount > 0 ? (isEn ? `Worn ${care.wearCount} ${w}` : `착용 ${care.wearCount}회`) : (isEn ? `Last worn ${care.lastWornMonth}` : `마지막 착용 ${care.lastWornMonth}`);
    } else if (care.wearCount > 0 && care.lastWornMonth) {
      wearText = isEn ? `Worn ${care.wearCount} ${w}, last ${care.lastWornMonth}` : `착용 ${care.wearCount}회, 마지막 ${care.lastWornMonth}`;
    } else if (care.wearCount > 0) {
      wearText = isEn ? `Worn ${care.wearCount} ${w}` : `착용 ${care.wearCount}회`;
    } else {
      wearText = isEn ? `Last worn ${care.lastWornMonth}` : `마지막 착용 ${care.lastWornMonth}`;
    }
  }
  const line1 = [cleanText, wearText].filter(Boolean).join(' · ');

  /** @type {string[]} */
  const line2Parts = [];
  if (care.repairStatus === 'recorded' && care.repairCount > 0) {
    const rw = care.repairCount === 1 ? 'repair' : 'repairs';
    line2Parts.push(
      care.lastRepairMonth
        ? isEn ? `${care.repairCount} ${rw} (last ${care.lastRepairMonth})` : `수선 ${care.repairCount}회 (마지막 ${care.lastRepairMonth})`
        : isEn ? `${care.repairCount} ${rw}` : `수선 ${care.repairCount}회`
    );
  } else if (care.repairStatus === 'recorded') {
    line2Parts.push(isEn ? 'Repair history: yes (details not recorded)' : '수선 이력 있음 (상세 미기록)');
  } else if (care.repairStatus === 'none') {
    line2Parts.push(isEn ? 'No repairs recorded' : '기록된 수선 없음');
  }
  if (care.careLabelScanned) {
    line2Parts.push(isEn ? 'Care label scanned' : '케어 라벨 스캔됨');
  }
  return [line1, line2Parts.join(' · ')].filter(Boolean).slice(0, 2);
}

/** @param {unknown} garment @param {Record<string, any>} [options={}] */
export function buildResaleListingProof(garment, options = {}) {
  /** @type {Record<string, any>} */
  const opts = asObj(options) || {};
  const lang = opts.lang === 'en' ? 'en' : 'ko';
  const isEn = lang === 'en';
  const purchase = whitelistPurchaseProof(garment, opts.receipt ?? null);
  const summary = formatPurchaseProofLine(purchase, lang);
  const bulletLine = summary
    ? purchase.hasReceipt
      ? isEn ? `- ${summary}` : `• ${summary}`
      : isEn ? `- Purchase info: ${summary}` : `• 구매 이력: ${summary}`
    : null;

  const care = whitelistCareHistory(garment, {
    lastWashedDate: opts.lastWashedDate ?? null,
    careEvents: opts.careEvents ?? null,
    repairs: opts.repairs ?? null,
    wearLogs: opts.wearLogs ?? null,
  });
  const lines = formatCareHistoryLines(care, lang);
  const bulletLines = lines.map((l, i) => (i === 0 ? (isEn ? `- Care history: ${l}` : `• 관리 이력: ${l}`) : (isEn ? `- ${l}` : `• ${l}`)));

  return Object.freeze({
    purchase: Object.freeze({
      hasData: purchase.hasData,
      hasReceipt: purchase.hasReceipt,
      purchaseMonth: purchase.purchaseMonth,
      receiptMonth: purchase.receiptMonth,
      storeOrChannel: localizeChannel(purchase.storeChannelKey, lang),
      priceKrw: purchase.priceKrw,
      receiptTotalKrw: purchase.receiptTotalKrw,
      receiptDateMismatch: purchase.receiptDateMismatch,
      receiptConflict: purchase.receiptConflict,
      summary,
      bulletLine,
    }),
    care: Object.freeze({
      hasData: care.hasData,
      wearCount: care.wearCount,
      lastWornMonth: care.lastWornMonth,
      cleaningMethod: care.cleaningMethod,
      cleaningCount: care.cleaningCount,
      methodLastCleanedMonth: care.methodLastCleanedMonth,
      lastCleanedMonth: care.lastCleanedMonth,
      cleaningMethods: care.cleaningMethods,
      careLabelScanned: care.careLabelScanned,
      careLabelMethod: care.careLabelMethod,
      repairCount: care.repairCount,
      repairStatus: care.repairStatus,
      lastRepairMonth: care.lastRepairMonth,
      lines: Object.freeze(lines),
      bulletLines: Object.freeze(bulletLines),
    }),
  });
}
