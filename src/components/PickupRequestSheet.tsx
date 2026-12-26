import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronLeft, ChevronRight, Info, Loader2, RefreshCw } from 'lucide-react';
import { resolveStudioSeedUrl } from '../shared/garmentTaxonomy.js';
import { cancelPickupRequestApi, listPickupRequestsApi, submitPickupRequestApi } from '../services/pickupClient.ts';
import {
  PICKUP_ACCESS_NOTE_HINT_EN,
  PICKUP_ACCESS_NOTE_HINT_KO,
  PICKUP_ACCESS_NOTE_MAX,
  PICKUP_ADDRESS_MAX,
  PICKUP_CONSENT_PAYMENT_EN,
  PICKUP_CONSENT_PAYMENT_KO,
  PICKUP_CONSENT_PRIMARY_EN,
  PICKUP_CONSENT_PRIMARY_KO,
  PICKUP_MAX_GARMENTS,
  PICKUP_PREVIEW_BANNER_EN,
  PICKUP_PREVIEW_BANNER_KO,
  PICKUP_SERVICES,
  PICKUP_STEPS,
  PICKUP_TIME_SLOTS,
  type PickupConfig,
  type PickupFormState,
  type PickupGarmentOption,
  type PickupRequestRecord,
  type PickupServiceType,
  type PickupTimeSlot,
  type PickupUser,
  addCalendarDays,
  createBrowserPreviewPickupAdapter,
  createInitialPickupFormState,
  filterEligiblePickupGarments,
  formatLocalIsoDate,
  getPickupAccountKey,
  getPickupDateRange,
  getPickupServiceMeta,
  getPickupSessionKey,
  getPickupStatusDisplay,
  getPickupTimeSlotMeta,
  getPreviewDummyContact,
  isPickupRequestCancellable,
  normalizeKoreanPhoneClient,
  stripUnsafeControlChars,
  validatePickupStep,
} from '../services/pickupRequestModel.ts';
import { localizeApiMessage, localizeGarmentName, tx } from '../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { generateClientMutationId } from '../utils/offlineSync.ts';
import { ResponsiveSheetModal } from './common/AppUI.jsx';
import './PickupRequestSheet.css';

export interface PickupRequestSheetProps {
  open: boolean;
  onClose: () => void;
  config: PickupConfig;
  initialGarment?: Partial<PickupGarmentOption> | null;
  closetGarments?: Array<Partial<PickupGarmentOption>>;
  user?: PickupUser | null;
  lang?: string;
  showToast?: (message: string) => void;
}

function resolveGarmentThumb(item: PickupGarmentOption): string {
  const raw = typeof item.image_url === 'string' ? item.image_url.trim() : '';
  if (!raw) {
    return withPublicBaseUrl(resolveStudioSeedUrl('', item.category || 'top', item.subcategory || 'knit'));
  }
  if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
  return withPublicBaseUrl(raw);
}

const pendingPickupSubmitKeys = new Map<string, { digest: string; key: string }>();

async function digestPickupPayload(payload: object): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  if (globalThis.crypto?.subtle?.digest) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const byte of encoded) {
    h1 ^= byte;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= byte + 0x9e;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fnv_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function PickupRequestSheetSession({
  onClose,
  config,
  initialGarment = null,
  closetGarments = [],
  user = null,
  lang = 'ko',
  showToast,
}: PickupRequestSheetProps) {
  const isPreview = Boolean(config.preview);
  const [sessionNow] = useState(() => new Date());
  const dateRange = useMemo(() => getPickupDateRange(sessionNow), [sessionNow]);
  const quickDates = useMemo(
    () => [
      { iso: formatLocalIsoDate(addCalendarDays(sessionNow, 1)), labelKo: '내일', labelEn: 'Tomorrow' },
      { iso: formatLocalIsoDate(addCalendarDays(sessionNow, 2)), labelKo: '모레', labelEn: '+2 days' },
      { iso: formatLocalIsoDate(addCalendarDays(sessionNow, 3)), labelKo: '+3일', labelEn: '+3 days' },
    ],
    [sessionNow]
  );

  const eligibleGarments = useMemo(
    () => filterEligiblePickupGarments(closetGarments, user, initialGarment, isPreview),
    [closetGarments, user, initialGarment, isPreview]
  );
  const initialSelectedId = useMemo(() => {
    const rawId = Number(initialGarment?.id || 0);
    if (eligibleGarments.some((g) => g.id === rawId)) return rawId;
    return eligibleGarments[0]?.id ?? null;
  }, [eligibleGarments, initialGarment]);

  const [previewAdapter] = useState(() => createBrowserPreviewPickupAdapter());
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<PickupFormState>(() =>
    createInitialPickupFormState({
      initialGarmentId: initialSelectedId,
      preview: isPreview,
      lang,
      now: sessionNow,
    })
  );
  const [touchedContact, setTouchedContact] = useState({
    addressLine: false,
    phone: false,
    accessNote: false,
  });
  const markContactTouched = (field: 'addressLine' | 'phone' | 'accessNote') => {
    setTouchedContact((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  };
  const markAllContactTouched = () => {
    setTouchedContact({ addressLine: true, phone: true, accessNote: true });
  };
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [requests, setRequests] = useState<PickupRequestRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(() => !isPreview);
  const [historyError, setHistoryError] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const submission = useRef<AbortController | null>(null);
  const cancellation = useRef<AbortController | null>(null);
  const accountKey = getPickupAccountKey(user);
  useLayoutEffect(() => () => {
    submission.current?.abort();
    cancellation.current?.abort();
  }, []);

  const refreshLiveHistory = useCallback(
    async (signal?: AbortSignal) => {
      if (isPreview) return;
      setLoadingHistory(true);
      setHistoryError('');
      try {
        setRequests(await listPickupRequestsApi(signal));
      } catch (err) {
        if (signal?.aborted) return;
        const msg = err instanceof Error ? err.message : '';
        setHistoryError(
          localizeApiMessage(msg || tx(lang, '신청 내역을 불러오지 못했어요.', 'Could not load pickup requests.'), lang)
        );
      } finally {
        if (!signal?.aborted) setLoadingHistory(false);
      }
    },
    [isPreview, lang]
  );

  useEffect(() => {
    if (isPreview) return undefined;
    const controller = new AbortController();
    let active = true;
    listPickupRequestsApi(controller.signal)
      .then((list) => {
        if (!active) return;
        setRequests(list);
        setHistoryError('');
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : '';
        setHistoryError(
          localizeApiMessage(msg || tx(lang, '신청 내역을 불러오지 못했어요.', 'Could not load pickup requests.'), lang)
        );
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [isPreview, lang]);

  const stepValidation = useMemo(
    () => validatePickupStep(step, form, { now: sessionNow, lang }),
    [step, form, sessionNow, lang]
  );
  const selectedGarments = useMemo(() => {
    const idSet = new Set(form.garmentIds);
    return eligibleGarments.filter((g) => idSet.has(g.id));
  }, [eligibleGarments, form.garmentIds]);

  const toggleGarment = (garmentId: number) => {
    triggerHaptic('selection');
    setForm((prev) => {
      if (prev.garmentIds.includes(garmentId)) {
        return { ...prev, garmentIds: prev.garmentIds.filter((id) => id !== garmentId) };
      }
      if (prev.garmentIds.length >= PICKUP_MAX_GARMENTS) return prev;
      return { ...prev, garmentIds: [...prev.garmentIds, garmentId] };
    });
  };

  const handlePrev = () => {
    if (step <= 0 || submitting) return;
    triggerHaptic('selection');
    setSubmitError('');
    setStep((prev) => Math.max(0, prev - 1));
  };

  const handleNext = () => {
    if (submitting) return;
    if (step === 3) markAllContactTouched();
    if (!validatePickupStep(step, form, { now: sessionNow, lang }).valid) return;
    triggerHaptic('selection');
    setSubmitError('');
    setStep((prev) => Math.min(PICKUP_STEPS.length - 1, prev + 1));
  };

  const handleSubmit = async () => {
    if (submitting) return;
    markAllContactTouched();
    if (!validatePickupStep(4, form, { now: sessionNow, lang }).valid) return;
    const normalizedPhone = normalizeKoreanPhoneClient(form.phone);
    if (!normalizedPhone || !form.service || !form.preferredTimeSlot) return;
    const cleanAddress = stripUnsafeControlChars(form.addressLine).replace(/\s+/g, ' ').trim();
    const cleanNote = stripUnsafeControlChars(form.accessNote).replace(/\s+/g, ' ').trim();

    setSubmitting(true);
    setSubmitError('');
    triggerHaptic('selection');
    try {
      if (isPreview) {
        const localReqId = `preview_${Date.now().toString(36)}_${requests.length + 1}`;
        const submitted = await previewAdapter.submit({
          requestId: localReqId,
          service: form.service,
          garmentIds: form.garmentIds,
          preferredDate: form.preferredDate,
          preferredTimeSlot: form.preferredTimeSlot,
          addressLine: cleanAddress,
          phone: normalizedPhone,
          accessNote: cleanNote || null,
        });
        const liveStatus = await previewAdapter.getStatus(submitted.partnerRef);
        const previewRecord: PickupRequestRecord = {
          id: localReqId,
          garmentIds: [...form.garmentIds],
          service: form.service,
          preferredDate: form.preferredDate,
          preferredTimeSlot: form.preferredTimeSlot,
          status: 'submitted',
          partnerId: previewAdapter.id,
          partnerRef: submitted.partnerRef,
          partnerStatus: liveStatus.status,
          partnerStatusUpdatedAt: liveStatus.updatedAtIso,
          createdAt: liveStatus.updatedAtIso,
          updatedAt: liveStatus.updatedAtIso,
        };
        setRequests((prev) => [previewRecord, ...prev]);
        const dummy = getPreviewDummyContact(lang);
        setForm({
          ...createInitialPickupFormState({ initialGarmentId: initialSelectedId, preview: true, lang, now: sessionNow }),
          addressLine: dummy.addressLine,
          phone: dummy.phone,
          accessNote: '',
        });
        setTouchedContact({ addressLine: false, phone: false, accessNote: false });
        setStep(0);
        showToast?.(tx(lang, '미리보기 신청을 추가했어요. 실제로 저장되거나 전송되지 않아요.', 'Added a preview request. Nothing was saved or sent.'));
        return;
      }

      const controller = new AbortController();
      submission.current = controller;
      const payload = {
        garmentIds: form.garmentIds,
        service: form.service,
        preferredDate: form.preferredDate,
        preferredTimeSlot: form.preferredTimeSlot,
        addressLine: cleanAddress,
        phone: normalizedPhone,
        accessNote: cleanNote || null,
      };
      const digest = await digestPickupPayload(payload);
      if (controller.signal.aborted) return;
      const pending = pendingPickupSubmitKeys.get(accountKey);
      const idempotencyKey =
        pending?.digest === digest ? pending.key : generateClientMutationId();
      pendingPickupSubmitKeys.set(accountKey, { digest, key: idempotencyKey });
      const created = await submitPickupRequestApi(payload, controller.signal, idempotencyKey);
      if (pendingPickupSubmitKeys.get(accountKey)?.key === idempotencyKey) {
        pendingPickupSubmitKeys.delete(accountKey);
      }
      if (controller.signal.aborted) return;
      setForm(createInitialPickupFormState({ initialGarmentId: initialSelectedId, preview: false, lang, now: sessionNow }));
      setTouchedContact({ addressLine: false, phone: false, accessNote: false });
      setStep(0);
      setRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      showToast?.(tx(lang, '방문수거 신청을 접수했어요.', 'Your doorstep pickup request has been submitted.'));
      void refreshLiveHistory(controller.signal);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setSubmitError(
        localizeApiMessage(rawMsg || tx(lang, '방문수거 신청을 처리하지 못했어요.', 'Could not submit pickup request.'), lang)
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelRequest = async (item: PickupRequestRecord) => {
    if (cancellingId) return;
    setCancellingId(item.id);
    setHistoryError('');
    triggerHaptic('selection');
    try {
      if (isPreview) {
        if (!item.partnerRef) return;
        await previewAdapter.cancel(item.partnerRef);
        const liveStatus = await previewAdapter.getStatus(item.partnerRef);
        setRequests((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? { ...row, status: 'cancelled', partnerStatus: liveStatus.status, partnerStatusUpdatedAt: liveStatus.updatedAtIso, updatedAt: liveStatus.updatedAtIso }
              : row
          )
        );
        showToast?.(tx(lang, '미리보기 신청을 취소했어요.', 'Cancelled the preview request.'));
        return;
      }
      const controller = new AbortController();
      cancellation.current = controller;
      const updated = await cancelPickupRequestApi(item.id, controller.signal);
      if (controller.signal.aborted) return;
      setRequests((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      showToast?.(tx(lang, '방문수거 신청을 취소했어요.', 'Cancelled your doorstep pickup request.'));
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      setHistoryError(
        localizeApiMessage(rawMsg || tx(lang, '신청을 취소하지 못했어요.', 'Could not cancel the pickup request.'), lang)
      );
    } finally {
      setCancellingId(null);
    }
  };

  const handleSheetClose = () => {
    setForm((prev) => ({ ...prev, addressLine: '', phone: '', accessNote: '', consentChecked: false }));
    onClose();
  };

  const garmentSummary = selectedGarments
    .slice(0, 2)
    .map((g) => localizeGarmentName(g.name, lang))
    .join(', ');
  const extraGarmentLabel =
    selectedGarments.length > 2
      ? tx(lang, ` 외 ${selectedGarments.length - 2}`, ` +${selectedGarments.length - 2} more`)
      : '';

  return (
    <ResponsiveSheetModal
      id="pickup-request-sheet"
      open
      onClose={handleSheetClose}
      lang={lang}
      title={tx(lang, '방문수거 신청', 'Doorstep pickup')}
      eyebrow={isPreview ? tx(lang, '미리보기', 'Preview') : undefined}
      maxWidth={520}
    >
      <div className="pickup-sheet-body" data-pickup-preview={isPreview ? 'true' : 'false'}>
        {isPreview && (
          <div className="pickup-preview-banner" role="status" data-pickup-preview-banner="true">
            <Info size={16} className="pickup-preview-banner-icon" aria-hidden="true" />
            <p className="pickup-preview-banner-text">{tx(lang, PICKUP_PREVIEW_BANNER_KO, PICKUP_PREVIEW_BANNER_EN)}</p>
          </div>
        )}

        <ol className="pickup-stepper" aria-label={tx(lang, '방문수거 신청 진행 단계', 'Doorstep pickup steps')}>
          {PICKUP_STEPS.map((meta, idx) => {
            const isCurrent = idx === step;
            const isDone = idx < step;
            return (
              <li
                key={meta.key}
                className={`pickup-step-item ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''}`}
                aria-current={isCurrent ? 'step' : undefined}
              >
                <button
                  type="button"
                  className="pickup-step-trigger"
                  disabled={!isDone || submitting}
                  aria-label={lang === 'en' ? meta.ariaLabelEn : meta.ariaLabelKo}
                  onClick={() => {
                    if (!isDone || submitting) return;
                    triggerHaptic('selection');
                    setSubmitError('');
                    setStep(idx);
                  }}
                >
                  <span className="pickup-step-dot tabular-nums" aria-hidden="true">
                    {isDone ? <Check size={12} strokeWidth={2.6} /> : idx + 1}
                  </span>
                  <span className="pickup-step-label">{lang === 'en' ? meta.labelEn : meta.labelKo}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <section className="pickup-step-card" aria-live="polite">
          {step === 0 && (
            <div className="pickup-step-stack">
              <div className="pickup-section-block">
                <h3 className="pickup-section-title">{tx(lang, '어떤 목적으로 수거할까요?', 'What is this pickup for?')}</h3>
                <div className="pickup-service-grid" role="radiogroup" aria-label={tx(lang, '수거 목적', 'Pickup purpose')}>
                  {PICKUP_SERVICES.map((svc: PickupServiceType) => {
                    const meta = getPickupServiceMeta(svc, lang);
                    const active = form.service === svc;
                    return (
                      <button
                        key={svc}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`pickup-choice-card ${active ? 'is-selected' : ''}`}
                        onClick={() => {
                          triggerHaptic('selection');
                          setForm((prev) => ({ ...prev, service: svc }));
                        }}
                      >
                        <span className="pickup-choice-title">{meta.label}</span>
                        <span className="pickup-choice-hint">{meta.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pickup-section-block">
                <div className="pickup-section-head">
                  <h3 className="pickup-section-title">{tx(lang, '맡길 옷 선택', 'Select clothes')}</h3>
                  <span className="pickup-count-pill tabular-nums">
                    {tx(lang, `${form.garmentIds.length}벌 선택`, `${form.garmentIds.length} selected`)}
                  </span>
                </div>
                {eligibleGarments.length === 0 ? (
                  <p className="pickup-empty-copy">
                    {tx(lang, '신청할 수 있는 내 옷이 없어요. 내 옷장에 옷을 먼저 등록해 주세요.', 'No eligible garments found in your closet.')}
                  </p>
                ) : (
                  <div className="pickup-garment-list" role="group" aria-label={tx(lang, '수거할 의류 목록', 'Garments for pickup')}>
                    {eligibleGarments.map((item) => {
                      const checked = form.garmentIds.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          className={`pickup-garment-row ${checked ? 'is-selected' : ''}`}
                          onClick={() => toggleGarment(item.id)}
                        >
                          <img src={resolveGarmentThumb(item)} alt="" className="pickup-garment-thumb" loading="lazy" />
                          <span className="pickup-garment-name">{localizeGarmentName(item.name || '', lang)}</span>
                          <span className="pickup-garment-check" aria-hidden="true">
                            {checked ? <Check size={14} strokeWidth={2.5} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="pickup-step-stack">
              <div className="pickup-section-block">
                <div className="pickup-section-head">
                  <label htmlFor="pickup-preferred-date" className="pickup-section-title">
                    {tx(lang, '희망 수거일', 'Preferred pickup date')}
                  </label>
                  <span className="pickup-range-hint tabular-nums">
                    {tx(lang, `${dateRange.minDate} ~ ${dateRange.maxDate}`, `${dateRange.minDate} to ${dateRange.maxDate}`)}
                  </span>
                </div>
                <div className="pickup-quick-dates">
                  {quickDates.map((d) => (
                    <button
                      key={d.iso}
                      type="button"
                      className={`pickup-chip-btn tabular-nums ${form.preferredDate === d.iso ? 'is-selected' : ''}`}
                      onClick={() => {
                        triggerHaptic('selection');
                        setForm((prev) => ({ ...prev, preferredDate: d.iso }));
                      }}
                    >
                      {lang === 'en' ? d.labelEn : d.labelKo}
                    </button>
                  ))}
                </div>
                <input
                  id="pickup-preferred-date"
                  type="date"
                  min={dateRange.minDate}
                  max={dateRange.maxDate}
                  value={form.preferredDate}
                  onChange={(e) => setForm((prev) => ({ ...prev, preferredDate: e.target.value }))}
                  className="hig-native-input tabular-nums"
                />
                {stepValidation.errors.preferredDate && (
                  <p className="pickup-field-error" role="alert">{stepValidation.errors.preferredDate}</p>
                )}
              </div>

              <div className="pickup-section-block">
                <h3 className="pickup-section-title">{tx(lang, '희망 시간대', 'Preferred time slot')}</h3>
                <div className="pickup-slot-grid" role="radiogroup" aria-label={tx(lang, '희망 시간대', 'Preferred time slot')}>
                  {PICKUP_TIME_SLOTS.map((slot: PickupTimeSlot) => {
                    const meta = getPickupTimeSlotMeta(slot, lang);
                    const active = form.preferredTimeSlot === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`pickup-choice-card ${active ? 'is-selected' : ''}`}
                        onClick={() => {
                          triggerHaptic('selection');
                          setForm((prev) => ({ ...prev, preferredTimeSlot: slot }));
                        }}
                      >
                        <span className="pickup-choice-title">{meta.label}</span>
                        <span className="pickup-choice-hint tabular-nums">{meta.window}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="pickup-step-stack">
              <h3 className="pickup-section-title">{tx(lang, '수거 정보 전달 동의', 'Consent for pickup handoff')}</h3>
              <label className="pickup-consent-box" htmlFor="pickup-consent-checkbox">
                <input
                  id="pickup-consent-checkbox"
                  type="checkbox"
                  className="pickup-consent-input"
                  checked={form.consentChecked}
                  onChange={(e) => {
                    triggerHaptic('selection');
                    setForm((prev) => ({ ...prev, consentChecked: e.target.checked }));
                  }}
                />
                <span className="pickup-consent-copy">
                  <span className="pickup-consent-primary">{tx(lang, PICKUP_CONSENT_PRIMARY_KO, PICKUP_CONSENT_PRIMARY_EN)}</span>
                  <span className="pickup-consent-secondary">{tx(lang, PICKUP_CONSENT_PAYMENT_KO, PICKUP_CONSENT_PAYMENT_EN)}</span>
                </span>
              </label>
            </div>
          )}

          {step === 3 && (
            <div className="pickup-step-stack">
              <div className="hig-field-group">
                <label htmlFor="pickup-address-input" className="hig-field-label">{tx(lang, '수거 주소', 'Pickup address')}</label>
                <input
                  id="pickup-address-input"
                  type="text"
                  autoComplete={isPreview ? 'off' : 'street-address'}
                  maxLength={PICKUP_ADDRESS_MAX}
                  className="hig-native-input"
                  placeholder={tx(lang, '도로명 주소와 동·호수를 입력해 주세요', 'Street address and unit number')}
                  value={form.addressLine}
                  onBlur={() => markContactTouched('addressLine')}
                  onChange={(e) => {
                    markContactTouched('addressLine');
                    setForm((prev) => ({ ...prev, addressLine: e.target.value }));
                  }}
                />
                {touchedContact.addressLine && stepValidation.errors.addressLine && (
                  <p className="pickup-field-error" role="alert">{stepValidation.errors.addressLine}</p>
                )}
              </div>

              <div className="hig-field-group">
                <label htmlFor="pickup-phone-input" className="hig-field-label">{tx(lang, '연락처', 'Phone number')}</label>
                <input
                  id="pickup-phone-input"
                  type="tel"
                  inputMode="tel"
                  autoComplete={isPreview ? 'off' : 'tel'}
                  maxLength={24}
                  className="hig-native-input tabular-nums"
                  placeholder="010-0000-0000"
                  value={form.phone}
                  onBlur={() => markContactTouched('phone')}
                  onChange={(e) => {
                    markContactTouched('phone');
                    setForm((prev) => ({ ...prev, phone: e.target.value }));
                  }}
                />
                {touchedContact.phone && stepValidation.errors.phone && (
                  <p className="pickup-field-error" role="alert">{stepValidation.errors.phone}</p>
                )}
              </div>

              <div className="hig-field-group">
                <label htmlFor="pickup-access-note-input" className="hig-field-label">
                  {tx(lang, '출입 안내 (선택)', 'Entry note (optional)')}
                </label>
                <input
                  id="pickup-access-note-input"
                  type="text"
                  autoComplete="off"
                  maxLength={PICKUP_ACCESS_NOTE_MAX}
                  className="hig-native-input"
                  placeholder={tx(lang, '예: 문 앞에 수거 봉투를 둘게요', 'e.g. Bag left by the front door')}
                  value={form.accessNote}
                  onBlur={() => markContactTouched('accessNote')}
                  onChange={(e) => {
                    markContactTouched('accessNote');
                    setForm((prev) => ({ ...prev, accessNote: e.target.value }));
                  }}
                />
                <p className="pickup-field-hint">{tx(lang, PICKUP_ACCESS_NOTE_HINT_KO, PICKUP_ACCESS_NOTE_HINT_EN)}</p>
                {touchedContact.accessNote && stepValidation.errors.accessNote && (
                  <p className="pickup-field-error" role="alert">{stepValidation.errors.accessNote}</p>
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="pickup-step-stack">
              <h3 className="pickup-section-title">{tx(lang, '신청 내용을 확인해 주세요', 'Review your pickup request')}</h3>
              <dl className="pickup-summary-list">
                <div className="pickup-summary-row">
                  <dt>{tx(lang, '목적', 'Purpose')}</dt>
                  <dd>{form.service ? getPickupServiceMeta(form.service, lang).label : '-'}</dd>
                </div>
                <div className="pickup-summary-row">
                  <dt>{tx(lang, '의류', 'Garments')}</dt>
                  <dd className="tabular-nums">
                    {tx(lang, `${form.garmentIds.length}벌`, `${form.garmentIds.length} item(s)`)}
                    {garmentSummary ? ` (${garmentSummary}${extraGarmentLabel})` : ''}
                  </dd>
                </div>
                <div className="pickup-summary-row">
                  <dt>{tx(lang, '희망 일시', 'Schedule')}</dt>
                  <dd className="tabular-nums">
                    {form.preferredDate}
                    {form.preferredTimeSlot ? ` · ${getPickupTimeSlotMeta(form.preferredTimeSlot, lang).label}` : ''}
                  </dd>
                </div>
                <div className="pickup-summary-row">
                  <dt>{tx(lang, '수거 주소', 'Address')}</dt>
                  <dd>{form.addressLine.trim()}</dd>
                </div>
                <div className="pickup-summary-row">
                  <dt>{tx(lang, '연락처', 'Phone')}</dt>
                  <dd className="tabular-nums">{normalizeKoreanPhoneClient(form.phone) || form.phone.trim()}</dd>
                </div>
                {form.accessNote.trim() && (
                  <div className="pickup-summary-row">
                    <dt>{tx(lang, '출입 안내', 'Entry note')}</dt>
                    <dd>{form.accessNote.trim()}</dd>
                  </div>
                )}
              </dl>
              <p className="pickup-summary-footnote">{tx(lang, PICKUP_CONSENT_PAYMENT_KO, PICKUP_CONSENT_PAYMENT_EN)}</p>
              {submitError && (
                <div className="pickup-error-banner" role="alert">
                  <AlertCircle size={15} aria-hidden="true" />
                  <span>{submitError}</span>
                </div>
              )}
            </div>
          )}

          <div className="pickup-step-actions">
            <button type="button" className="btn btn-secondary" disabled={step === 0 || submitting} onClick={handlePrev}>
              <ChevronLeft size={16} aria-hidden="true" />
              <span>{tx(lang, '이전', 'Back')}</span>
            </button>
            {step < PICKUP_STEPS.length - 1 ? (
              <button type="button" className="btn btn-primary" disabled={!stepValidation.valid || submitting} onClick={handleNext}>
                <span>{tx(lang, '다음', 'Next')}</span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={!stepValidation.valid || submitting} onClick={() => void handleSubmit()}>
                {submitting ? (
                  <>
                    <Loader2 size={16} className="pickup-spin" aria-hidden="true" />
                    <span>{tx(lang, '신청 중...', 'Submitting...')}</span>
                  </>
                ) : (
                  <span>{tx(lang, '신청하기', 'Submit request')}</span>
                )}
              </button>
            )}
          </div>
        </section>

        <section className="pickup-history-section" aria-label={tx(lang, '내 신청 내역', 'My pickup requests')}>
          <div className="pickup-section-head">
            <h3 className="pickup-section-title">
              {tx(lang, '내 신청 내역', 'My pickup requests')}
              <span className="pickup-history-count tabular-nums"> ({requests.length})</span>
            </h3>
            {!isPreview && (
              <button
                type="button"
                className="pickup-refresh-btn"
                disabled={loadingHistory}
                aria-label={tx(lang, '신청 내역 새로고침', 'Refresh requests')}
                onClick={() => void refreshLiveHistory()}
              >
                <RefreshCw size={15} className={loadingHistory ? 'pickup-spin' : ''} aria-hidden="true" />
              </button>
            )}
          </div>

          {historyError && (
            <div className="pickup-error-banner" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{historyError}</span>
            </div>
          )}

          {loadingHistory ? (
            <p className="pickup-empty-copy">{tx(lang, '신청 내역을 불러오는 중이에요...', 'Loading pickup requests...')}</p>
          ) : requests.length === 0 ? (
            <p className="pickup-empty-copy">
              {isPreview
                ? tx(lang, '이 화면에서 미리보기 신청을 마치면 여기에 표시돼요.', 'Preview requests created in this session appear here.')
                : tx(lang, '아직 신청한 방문수거가 없어요.', 'No doorstep pickup requests yet.')}
            </p>
          ) : (
            <ul className="pickup-history-list">
              {requests.map((req) => {
                const statusChip = getPickupStatusDisplay(req.partnerStatus, req.status, lang);
                const serviceMeta = getPickupServiceMeta(req.service, lang);
                const slotLabel = req.preferredTimeSlot ? getPickupTimeSlotMeta(req.preferredTimeSlot, lang).label : '';
                const cancellable = isPickupRequestCancellable(req);
                const isCancelling = cancellingId === req.id;
                return (
                  <li key={req.id} className="pickup-history-card">
                    <div className="pickup-history-top">
                      <span className={`pickup-status-chip is-${statusChip.tone}`}>{statusChip.label}</span>
                      <span className="pickup-history-meta tabular-nums">
                        {serviceMeta.label} · {tx(lang, `${req.garmentIds.length}벌`, `${req.garmentIds.length} item(s)`)}
                      </span>
                    </div>
                    <div className="pickup-history-bottom">
                      <span className="pickup-history-schedule tabular-nums">
                        {req.preferredDate || '-'}
                        {slotLabel ? ` · ${slotLabel}` : ''}
                      </span>
                      {cancellable && (
                        <button
                          type="button"
                          className="pickup-cancel-btn"
                          disabled={isCancelling || Boolean(cancellingId)}
                          onClick={() => void handleCancelRequest(req)}
                        >
                          {isCancelling ? tx(lang, '취소 중...', 'Cancelling...') : tx(lang, '신청 취소', 'Cancel request')}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </ResponsiveSheetModal>
  );
}

export default function PickupRequestSheet(props: PickupRequestSheetProps) {
  if (!props.open) return null;
  const sessionKey = getPickupSessionKey(props.user, props.initialGarment?.id, props.config);
  if (!sessionKey) return null;
  return <PickupRequestSheetSession key={sessionKey} {...props} />;
}
