import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Gift, Loader2 } from 'lucide-react';
import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import { DONATION_PARTNERS } from '../shared/donationPartners.js';
import { isActiveClosetGarment } from '../shared/garmentStatus.js';
import { apiFetch } from '../utils/api.ts';
import {
  localizeApiMessage,
  localizeBrandName,
  localizeGarmentName,
  tx,
} from '../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import './ResaleDonateTab.css';

export interface ResaleDonateTabProps {
  garment?: GarmentRecord | null;
  closetGarments?: GarmentRecord[];
  outfitGarments?: GarmentRecord[];
  lang?: 'ko' | 'en' | string;
  showToast?: (message: string) => void;
  onGarmentsUpdated?: (garments: GarmentRecord[]) => void;
}

function isDonateEligibleGarment(item: GarmentRecord | null | undefined): item is GarmentRecord {
  if (!item) return false;
  const id = Number(item.id);
  if (!Number.isFinite(id) || id === 0) return false;
  if (!isActiveClosetGarment(item)) return false;
  if (String(item.status || '').trim().toLowerCase() === 'wishlist') return false;
  return true;
}

function buildPickableDonateGarments(
  targetGarment: GarmentRecord | null,
  closetGarments: GarmentRecord[],
  outfitGarments: GarmentRecord[],
  excludedIds: ReadonlySet<number>
): GarmentRecord[] {
  const orderedSources = [
    ...(targetGarment ? [targetGarment] : []),
    ...closetGarments,
    ...outfitGarments,
  ];
  const seen = new Set<number>();
  const list: GarmentRecord[] = [];
  for (const item of orderedSources) {
    if (!isDonateEligibleGarment(item)) continue;
    const id = Number(item.id);
    if (seen.has(id) || excludedIds.has(id)) continue;
    seen.add(id);
    list.push(item);
  }
  return list;
}

function buildInitialSelectedIds(targetGarment: GarmentRecord | null): ReadonlySet<number> {
  if (isDonateEligibleGarment(targetGarment)) {
    return new Set([Number(targetGarment.id)]);
  }
  return new Set();
}

async function markGarmentsAsDonated(items: GarmentRecord[]): Promise<{
  succeeded: GarmentRecord[];
  failedIds: Set<number>;
  firstError: string;
}> {
  const succeeded: GarmentRecord[] = [];
  const failedIds = new Set<number>();
  let firstError = '';

  for (const item of items) {
    try {
      const res = await apiFetch<{ garment?: GarmentRecord }>(`/garments/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'donated' }),
      });
      const updated: GarmentRecord = res?.garment
        ? { ...item, ...res.garment, status: res.garment.status || 'donated' }
        : { ...item, status: 'donated' };
      succeeded.push(updated);
    } catch (err) {
      failedIds.add(Number(item.id));
      if (!firstError && err instanceof Error && err.message) {
        firstError = err.message;
      }
    }
  }

  return { succeeded, failedIds, firstError };
}

export default function ResaleDonateTab({
  garment = null,
  closetGarments = [],
  outfitGarments = [],
  lang = 'ko',
  showToast,
  onGarmentsUpdated,
}: ResaleDonateTabProps) {
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(() =>
    buildInitialSelectedIds(garment)
  );
  const [submitting, setSubmitting] = useState(false);
  const [sessionDonatedCount, setSessionDonatedCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');

  const targetId = garment ? Number(garment.id) : null;
  const prevTargetIdRef = useRef<number | null>(targetId);

  useEffect(() => {
    if (prevTargetIdRef.current === targetId) return;
    prevTargetIdRef.current = targetId;
    setExcludedIds(new Set());
    setSessionDonatedCount(0);
    setErrorMessage('');
    setSelectedIds(buildInitialSelectedIds(garment));
  }, [targetId, garment]);

  const pickableGarments = useMemo(
    () => buildPickableDonateGarments(garment, closetGarments, outfitGarments, excludedIds),
    [garment, closetGarments, outfitGarments, excludedIds]
  );

  const selectedList = useMemo(
    () => pickableGarments.filter((item) => selectedIds.has(Number(item.id))),
    [pickableGarments, selectedIds]
  );

  const toggleGarmentSelection = (garmentId: number) => {
    triggerHaptic('selection');
    setErrorMessage('');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(garmentId)) next.delete(garmentId);
      else next.add(garmentId);
      return next;
    });
  };

  const handleMarkDonated = async () => {
    if (submitting || selectedList.length === 0) return;
    setSubmitting(true);
    setErrorMessage('');
    try {
      const { succeeded, failedIds, firstError } = await markGarmentsAsDonated(selectedList);
      if (succeeded.length > 0) {
        const donatedIds = new Set(succeeded.map((g) => Number(g.id)));
        setExcludedIds((prev) => new Set([...prev, ...donatedIds]));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of donatedIds) next.delete(id);
          return next;
        });
        setSessionDonatedCount((prev) => prev + succeeded.length);
        onGarmentsUpdated?.(succeeded);
        triggerHaptic('medium');
      }

      if (failedIds.size === 0 && succeeded.length > 0) {
        showToast?.(
          tx(
            lang,
            `${succeeded.length}벌을 기부 완료로 표시했어요.`,
            `Marked ${succeeded.length} ${succeeded.length === 1 ? 'item' : 'items'} as donated.`
          )
        );
      } else if (succeeded.length > 0 && failedIds.size > 0) {
        const msg = tx(
          lang,
          `${succeeded.length}벌은 완료했고 ${failedIds.size}벌은 저장하지 못했어요. 다시 시도해 주세요.`,
          `Updated ${succeeded.length} ${succeeded.length === 1 ? 'item' : 'items'}, but ${failedIds.size} could not be saved. Please try again.`
        );
        setErrorMessage(msg);
        showToast?.(msg);
      } else if (failedIds.size > 0) {
        const msg =
          localizeApiMessage(firstError, lang) ||
          tx(
            lang,
            '기부 상태를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
            'Could not update donation status. Please try again.'
          );
        setErrorMessage(msg);
        showToast?.(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCount = selectedList.length;

  return (
    <>
      <div className="resale-kit-body" data-resale-donate-panel="true">
        {sessionDonatedCount > 0 ? (
          <div
            className="resale-donate-notice"
            role="status"
            aria-live="polite"
            data-donate-status-notice="true"
          >
            <Check size={14} aria-hidden="true" />
            <span>
              {tx(
                lang,
                `${sessionDonatedCount}벌을 기부 완료로 표시했어요. 옷장에서 정리되었고 기록에는 남아 있어요.`,
                `Marked ${sessionDonatedCount} ${sessionDonatedCount === 1 ? 'item' : 'items'} as donated. Removed from your active closet and kept in history.`
              )}
            </span>
          </div>
        ) : null}

        {errorMessage ? (
          <div className="resale-donate-error" role="alert">
            {errorMessage}
          </div>
        ) : null}

        <section className="resale-donate-section">
          <div className="resale-donate-section-head">
            <h3 className="resale-donate-section-title">
              {tx(lang, '기부할 옷 선택', 'Select items to donate')}
            </h3>
            <span className="resale-spec-chip tabular-nums" data-donate-selected-count="true">
              {tx(lang, `${selectedCount}벌 선택`, `${selectedCount} selected`)}
            </span>
          </div>

          {pickableGarments.length === 0 ? (
            <div className="resale-donate-empty">
              {sessionDonatedCount > 0
                ? tx(
                    lang,
                    '선택한 옷을 모두 기부 완료로 표시했어요. 지난 착용 기록에서는 계속 볼 수 있어요.',
                    'All picked items are marked as donated. You can still see them in your wear history.'
                  )
                : tx(
                    lang,
                    '기부할 수 있는 보유 의류가 없어요.',
                    'No active closet items available to donate.'
                  )}
            </div>
          ) : (
            <div
              className="resale-donate-picker-list"
              role="group"
              aria-label={tx(lang, '기부할 옷 선택', 'Select items to donate')}
              data-donate-garment-list="true"
            >
              {pickableGarments.map((item) => {
                const id = Number(item.id);
                const isSelected = selectedIds.has(id);
                const displayName =
                  lang === 'en' && typeof item.name_en === 'string' && item.name_en.trim()
                    ? item.name_en.trim()
                    : localizeGarmentName(item.name, lang);
                const displayBrand = localizeBrandName(item.brand, lang);
                const wears = Math.max(0, Number(item.wear_count) || 0);
                const metaText = [displayBrand, tx(lang, `착용 ${wears}회`, `${wears} wears`)]
                  .filter(Boolean)
                  .join(' · ');
                const thumbSrc = withPublicBaseUrl(item.image_url);

                return (
                  <button
                    key={id}
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    data-donate-garment-id={id}
                    className={`resale-donate-garment-row ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => toggleGarmentSelection(id)}
                  >
                    <span className="resale-donate-checkbox" aria-hidden="true">
                      {isSelected ? <Check size={12} strokeWidth={2.8} /> : null}
                    </span>
                    <span className="resale-donate-thumb">
                      {thumbSrc ? (
                        <img src={thumbSrc} alt={displayName} loading="lazy" />
                      ) : (
                        <Gift size={16} aria-hidden="true" />
                      )}
                    </span>
                    <span className="resale-donate-garment-info">
                      <span className="resale-donate-garment-name">{displayName}</span>
                      <span className="resale-donate-garment-meta tabular-nums">{metaText}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="resale-donate-section" data-donation-places-section="true">
          <div className="resale-donate-section-head">
            <h3 className="resale-donate-section-title">
              {tx(lang, '기부할 수 있는 곳', 'Where to donate')}
            </h3>
          </div>

          <ul className="resale-donate-places-list">
            {DONATION_PARTNERS.map((org) => {
              const orgName = lang === 'en' ? org.name_en : org.name_ko;
              const orgDesc = lang === 'en' ? org.description_en : org.description_ko;
              return (
                <li
                  key={org.id}
                  className="resale-donate-place-row"
                  data-donation-place={org.id}
                >
                  <div className="resale-donate-place-info">
                    <strong className="resale-donate-place-name">{orgName}</strong>
                    <p className="resale-donate-place-desc">{orgDesc}</p>
                  </div>
                  <a
                    href={org.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="resale-donate-link-btn"
                    data-donation-site-link={org.id}
                    aria-label={tx(
                      lang,
                      `${org.name_ko} 공식 사이트 새 탭에서 열기`,
                      `Open ${org.name_en} official site in a new tab`
                    )}
                  >
                    <span>{tx(lang, '공식 사이트', 'Official Site')}</span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <footer className="resale-kit-footer resale-donate-footer">
        <button
          type="button"
          className="resale-btn-primary resale-donate-submit-btn"
          data-donate-submit-btn="true"
          disabled={submitting || selectedCount === 0}
          onClick={() => void handleMarkDonated()}
        >
          {submitting ? (
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
          ) : (
            <Gift size={15} aria-hidden="true" />
          )}
          <span>
            {submitting
              ? tx(lang, '기부 완료 처리 중...', 'Marking as donated...')
              : selectedCount > 0
                ? tx(lang, `기부 완료로 표시 (${selectedCount}벌)`, `Mark as Donated (${selectedCount})`)
                : tx(lang, '기부 완료로 표시', 'Mark as Donated')}
          </span>
        </button>
      </footer>
    </>
  );
}
