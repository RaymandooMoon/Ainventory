import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Cloud,
  CloudRain,
  CloudSun,
  Snowflake,
  Sun,
  Trash2,
  Wind,
  X,
} from 'lucide-react';
import { matchesExpectedDeviceOwner } from '../../services/deviceOwner.ts';
import {
  countAndBytes,
  deleteLook,
  findRemembered,
  getLook,
  listLooks,
  readLookAlbumSettings,
  writeLookAlbumSettings,
} from '../../services/lookAlbum/lookAlbumStore.ts';
import {
  LOOK_ALBUM_PAGE_SIZE,
  computeStorageBarPercent,
  formatAlbumCountPill,
  formatAlbumStorageText,
  formatLookDateWithWeekday,
  formatLookMonthHeading,
  formatLookPhotoAlt,
  formatLookWeatherLabel,
  getLookAlbumCopy,
  getRememberedLookTitle,
  groupLooksByMonth,
  mergeLoadedLookPages,
  resolveLookWeatherIconKind,
} from '../../services/lookAlbum/lookAlbumView.ts';
import { localizeGarmentName } from '../../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../../utils/nativeBridge.ts';
import AiPictureNotice from '../common/AiPictureNotice.tsx';
import { useLookObjectUrl } from './useLookObjectUrl.ts';
import './LookAlbumView.css';

function LookWeatherIcon({ weather }) {
  const kind = resolveLookWeatherIconKind(weather);
  if (kind === 'snow') return <Snowflake size={14} aria-hidden="true" />;
  if (kind === 'rain') return <CloudRain size={14} aria-hidden="true" />;
  if (kind === 'wind') return <Wind size={14} aria-hidden="true" />;
  if (kind === 'partly') return <CloudSun size={14} aria-hidden="true" />;
  if (kind === 'cloud') return <Cloud size={14} aria-hidden="true" />;
  if (kind === 'sun') return <Sun size={14} aria-hidden="true" />;
  return null;
}

function AlbumPhotoImg({ blob, alt }) {
  const url = useLookObjectUrl(blob);
  if (!url) return null;
  return <img src={url} alt={alt} loading="lazy" decoding="async" />;
}

function AlbumGridTile({ entry, lang, onOpen }) {
  const weatherLabel = formatLookWeatherLabel(entry.weather, lang);
  const shortDate = formatLookDateWithWeekday(entry.dayKey, lang, { short: true });
  return (
    <button
      type="button"
      className="look-album-tile"
      data-look-key={entry.key}
      onClick={(ev) => onOpen(entry, ev.currentTarget)}
    >
      <span className="look-album-tile-photo">
        <AlbumPhotoImg blob={entry.picture} alt={formatLookPhotoAlt(entry.dayKey, lang)} />
      </span>
      <span className="look-album-tile-meta">
        <span className="look-album-tile-date">{shortDate}</span>
        {weatherLabel ? <span className="look-album-tile-weather">{weatherLabel}</span> : null}
      </span>
    </button>
  );
}

export default function LookAlbumView({
  ownerId,
  todayStr,
  lang = 'ko',
  initialFocusKey = null,
  onClose,
  onRewearEntry,
  onAlbumChanged,
}) {
  const copy = useMemo(() => getLookAlbumCopy(lang), [lang]);
  const titleId = useId();
  const viewerTitleId = useId();
  const keepAfterNoteId = useId();

  const backBtnRef = useRef(null);
  const viewerCloseBtnRef = useRef(null);
  const viewerTriggerRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const focusedEntryRef = useRef(null);
  const initialFocusHandledRef = useRef('');

  const [entries, setEntries] = useState([]);
  const [summary, setSummary] = useState({ count: 0, bytes: 0 });
  const [remembered, setRemembered] = useState(null);
  const [settings, setSettings] = useState(() => readLookAlbumSettings(ownerId));
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [focusedEntry, setFocusedEntry] = useState(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    focusedEntryRef.current = focusedEntry;
  }, [focusedEntry]);

  useEffect(() => {
    setSettings(readLookAlbumSettings(ownerId));
  }, [ownerId]);

  useEffect(() => {
    if (backBtnRef.current && typeof backBtnRef.current.focus === 'function') {
      backBtnRef.current.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    const popBack = pushBackHandler(() => {
      if (focusedEntryRef.current) {
        setConfirmDeleteKey('');
        setFocusedEntry(null);
        return true;
      }
      onCloseRef.current?.();
      return true;
    });
    const onKeyDown = (ev) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      if (focusedEntryRef.current) {
        setConfirmDeleteKey('');
        setFocusedEntry(null);
      } else {
        onCloseRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      popBack();
    };
  }, []);

  useEffect(() => {
    if (!focusedEntry) return undefined;
    const timer = setTimeout(() => {
      if (viewerCloseBtnRef.current && typeof viewerCloseBtnRef.current.focus === 'function') {
        viewerCloseBtnRef.current.focus({ preventScroll: true });
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      const trigger = viewerTriggerRef.current;
      viewerTriggerRef.current = null;
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        trigger.focus({ preventScroll: true });
      } else if (backBtnRef.current && typeof backBtnRef.current.focus === 'function') {
        backBtnRef.current.focus({ preventScroll: true });
      }
    };
  }, [focusedEntry]);

  const refreshMetadata = useCallback(async () => {
    if (!ownerId || !matchesExpectedDeviceOwner(ownerId)) return;
    const [nextSummary, nextRemembered] = await Promise.all([
      countAndBytes(ownerId),
      findRemembered(ownerId, todayStr),
    ]);
    if (!matchesExpectedDeviceOwner(ownerId)) return;
    setSummary(nextSummary);
    setRemembered(nextRemembered);
  }, [ownerId, todayStr]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setEntries([]);
    setFocusedEntry(null);
    setConfirmDeleteKey('');
    initialFocusHandledRef.current = '';

    if (!ownerId || !matchesExpectedDeviceOwner(ownerId)) {
      setLoading(false);
      return undefined;
    }

    (async () => {
      const [firstPage, nextSummary, nextRemembered, directFocus] = await Promise.all([
        listLooks(ownerId, { limit: LOOK_ALBUM_PAGE_SIZE }),
        countAndBytes(ownerId),
        findRemembered(ownerId, todayStr),
        initialFocusKey ? getLook(ownerId, initialFocusKey) : Promise.resolve(null),
      ]);
      if (cancelled || !matchesExpectedDeviceOwner(ownerId)) return;
      setEntries(firstPage);
      setSummary(nextSummary);
      setRemembered(nextRemembered);
      if (initialFocusKey && initialFocusHandledRef.current !== initialFocusKey) {
        initialFocusHandledRef.current = initialFocusKey;
        const matched =
          directFocus || firstPage.find((item) => item.key === initialFocusKey) || null;
        if (matched) {
          setFocusedEntry(matched);
        }
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [ownerId, todayStr, initialFocusKey]);

  const handleLoadMore = async () => {
    if (loadingMore || !ownerId || !matchesExpectedDeviceOwner(ownerId)) return;
    setLoadingMore(true);
    try {
      const nextLimit = entries.length + LOOK_ALBUM_PAGE_SIZE;
      const rows = await listLooks(ownerId, { limit: nextLimit });
      if (!matchesExpectedDeviceOwner(ownerId)) return;
      setEntries((prev) => mergeLoadedLookPages(prev, rows));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleOpenEntry = (entry, triggerEl = null) => {
    triggerHaptic('selection');
    viewerTriggerRef.current = triggerEl;
    setConfirmDeleteKey('');
    setFocusedEntry(entry);
  };

  const handleCloseViewer = () => {
    setConfirmDeleteKey('');
    setFocusedEntry(null);
  };

  const handleConfirmDelete = async (entry) => {
    if (!entry || deleting || !ownerId || !matchesExpectedDeviceOwner(ownerId)) return;
    setDeleting(true);
    try {
      const deleted = await deleteLook(ownerId, entry.key);
      if (!deleted || !matchesExpectedDeviceOwner(ownerId)) return;
      triggerHaptic('selection');
      setEntries((prev) => prev.filter((item) => item.key !== entry.key));
      setConfirmDeleteKey('');
      setFocusedEntry(null);
      await refreshMetadata();
      onAlbumChanged?.();
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleKeep = () => {
    if (!ownerId || !matchesExpectedDeviceOwner(ownerId)) return;
    const nextKeep = settings.keep === 'on' ? 'off' : 'on';
    if (writeLookAlbumSettings(ownerId, { keep: nextKeep })) {
      triggerHaptic('selection');
      setSettings((prev) => ({ ...prev, keep: nextKeep }));
    }
  };

  const handleToggleKeepAfterSignOut = () => {
    if (!ownerId || !matchesExpectedDeviceOwner(ownerId)) return;
    const nextValue = !settings.keepAfterSignOut;
    if (writeLookAlbumSettings(ownerId, { keepAfterSignOut: nextValue })) {
      triggerHaptic('selection');
      setSettings((prev) => ({ ...prev, keepAfterSignOut: nextValue }));
    }
  };

  const monthGroups = useMemo(() => groupLooksByMonth(entries), [entries]);
  const hasMore = entries.length < summary.count;
  const barPercent = computeStorageBarPercent(summary.count, summary.bytes);
  const rememberedWeather = remembered
    ? formatLookWeatherLabel(remembered.entry.weather, lang)
    : '';
  const focusedWeather = focusedEntry
    ? formatLookWeatherLabel(focusedEntry.weather, lang)
    : '';

  return (
    <div
      className="look-album-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="look-album"
    >
      <header className="look-album-top-bar">
        <div className="look-album-top-left">
          <button
            ref={backBtnRef}
            type="button"
            className="look-album-circle-btn"
            aria-label={copy.backAria}
            onClick={() => {
              triggerHaptic('selection');
              onClose?.();
            }}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
        </div>
        <h2 id={titleId} className="look-album-nav-title">
          {copy.albumTitle}
        </h2>
        <div className="look-album-top-right">
          <span className="look-album-count-pill">
            {formatAlbumCountPill(summary.count, lang)}
          </span>
        </div>
      </header>

      <div className="look-album-scroll">
        <div className="look-album-body">
          <section className="look-album-storage-card" aria-label={copy.storageAria}>
            <span className="look-album-storage-label">
              {formatAlbumStorageText(summary.count, summary.bytes, lang)}
            </span>
            <div className="look-album-storage-track" aria-hidden="true">
              <div
                className="look-album-storage-fill"
                style={{ width: `${barPercent}%` }}
              />
            </div>
          </section>

          <section className="look-album-settings-card" aria-label={copy.settingsAria}>
            <div className="look-album-setting-row">
              <div className="look-album-setting-copy">
                <span className="look-album-setting-title">{copy.keepRowTitle}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.keep === 'on'}
                aria-label={copy.keepRowTitle}
                className="look-album-switch"
                onClick={handleToggleKeep}
              >
                <span className="look-album-switch-track" aria-hidden="true">
                  <span className="look-album-switch-thumb" />
                </span>
              </button>
            </div>

            <div className="look-album-setting-row">
              <div className="look-album-setting-copy">
                <span className="look-album-setting-title">{copy.keepAfterSignOutTitle}</span>
                <p id={keepAfterNoteId} className="look-album-setting-note">
                  {copy.keepAfterSignOutNote}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.keepAfterSignOut}
                aria-label={copy.keepAfterSignOutTitle}
                aria-describedby={keepAfterNoteId}
                className="look-album-switch"
                onClick={handleToggleKeepAfterSignOut}
              >
                <span className="look-album-switch-track" aria-hidden="true">
                  <span className="look-album-switch-thumb" />
                </span>
              </button>
            </div>
          </section>

          {remembered || monthGroups.length > 0 ? (
            <AiPictureNotice lang={lang} className="look-album-grid-notice" />
          ) : null}

          {remembered && (
            <section
              className="look-album-section"
              aria-label={getRememberedLookTitle(remembered.kind, lang)}
            >
              <div className="look-album-section-head">
                <h3 className="look-album-section-title">
                  {getRememberedLookTitle(remembered.kind, lang)}
                </h3>
                <span className="look-album-section-meta">
                  {formatLookDateWithWeekday(remembered.entry.dayKey, lang)}
                </span>
              </div>
              <article className="look-album-hero-card">
                <button
                  type="button"
                  className="look-album-hero-open-hit"
                  aria-label={`${getRememberedLookTitle(remembered.kind, lang)}, ${formatLookPhotoAlt(remembered.entry.dayKey, lang)}`}
                  onClick={(ev) => handleOpenEntry(remembered.entry, ev.currentTarget)}
                />
                <div className="look-album-hero-photo">
                  <AlbumPhotoImg
                    blob={remembered.entry.picture}
                    alt={formatLookPhotoAlt(remembered.entry.dayKey, lang)}
                  />
                </div>
                <div className="look-album-hero-info">
                  <div>
                    {rememberedWeather ? (
                      <p className="look-album-weather-line">
                        <LookWeatherIcon weather={remembered.entry.weather} />
                        <span>{rememberedWeather}</span>
                      </p>
                    ) : null}
                    {remembered.entry.garments.length > 0 ? (
                      <ul className="look-album-garment-list" aria-label={copy.garmentsAria}>
                        {remembered.entry.garments.slice(0, 4).map((g) => (
                          <li key={String(g.id)} className="look-album-garment-item">
                            {localizeGarmentName(g.name, lang)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="look-album-primary-btn"
                    onClick={() => onRewearEntry?.(remembered.entry)}
                  >
                    {copy.rewearBtn}
                  </button>
                </div>
              </article>
            </section>
          )}

          {!loading && monthGroups.length === 0 ? (
            <div className="look-album-empty">
              <p className="look-album-empty-title">{copy.emptyAlbumTitle}</p>
              <p className="look-album-empty-text">{copy.emptyAlbumText}</p>
            </div>
          ) : null}

          {monthGroups.map((group) => (
            <section
              key={group.monthKey}
              className="look-album-section"
              aria-label={formatLookMonthHeading(group.monthKey, lang)}
            >
              <div className="look-album-section-head">
                <h3 className="look-album-section-title">
                  {formatLookMonthHeading(group.monthKey, lang)}
                </h3>
                <span className="look-album-section-meta">
                  {formatAlbumCountPill(group.entries.length, lang)}
                </span>
              </div>
              <div className="look-album-grid">
                {group.entries.map((entry) => (
                  <AlbumGridTile
                    key={entry.key}
                    entry={entry}
                    lang={lang}
                    onOpen={handleOpenEntry}
                  />
                ))}
              </div>
            </section>
          ))}

          {hasMore ? (
            <div className="look-album-load-more-wrap">
              <button
                type="button"
                className="look-album-secondary-btn"
                disabled={loadingMore}
                onClick={handleLoadMore}
              >
                {copy.loadMoreBtn}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {focusedEntry ? (
        <div
          className="look-album-viewer-backdrop"
          onClick={handleCloseViewer}
          role="dialog"
          aria-modal="true"
          aria-labelledby={viewerTitleId}
        >
          <div
            className="look-album-viewer-sheet"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="look-album-viewer-head">
              <h3 id={viewerTitleId} className="look-album-viewer-date">
                {formatLookDateWithWeekday(focusedEntry.dayKey, lang)}
              </h3>
              <button
                ref={viewerCloseBtnRef}
                type="button"
                className="look-album-circle-btn"
                aria-label={copy.closeViewerAria}
                onClick={handleCloseViewer}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="look-album-viewer-photo">
              <AlbumPhotoImg
                blob={focusedEntry.picture}
                alt={formatLookPhotoAlt(focusedEntry.dayKey, lang)}
              />
            </div>

            <AiPictureNotice lang={lang} className="look-album-viewer-notice" />

            <div className="look-album-viewer-body">
              {focusedWeather ? (
                <p className="look-album-weather-line">
                  <LookWeatherIcon weather={focusedEntry.weather} />
                  <span>{focusedWeather}</span>
                </p>
              ) : null}

              {focusedEntry.garments.length > 0 ? (
                <ul className="look-album-garment-list" aria-label={copy.garmentsAria}>
                  {focusedEntry.garments.map((g) => (
                    <li key={String(g.id)} className="look-album-garment-item">
                      {localizeGarmentName(g.name, lang)}
                    </li>
                  ))}
                </ul>
              ) : null}

              {confirmDeleteKey === focusedEntry.key ? (
                <div className="look-album-confirm-box" role="alert">
                  <p className="look-album-confirm-text">{copy.deleteConfirm}</p>
                  <div className="look-album-confirm-actions">
                    <button
                      type="button"
                      className="look-album-secondary-btn"
                      disabled={deleting}
                      onClick={() => setConfirmDeleteKey('')}
                    >
                      {copy.cancelBtn}
                    </button>
                    <button
                      type="button"
                      className="look-album-danger-btn"
                      disabled={deleting}
                      onClick={() => handleConfirmDelete(focusedEntry)}
                    >
                      {copy.deleteBtn}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="look-album-viewer-actions">
                  <button
                    type="button"
                    className="look-album-primary-btn"
                    onClick={() => onRewearEntry?.(focusedEntry)}
                  >
                    {copy.rewearBtn}
                  </button>
                  <button
                    type="button"
                    className="look-album-danger-btn"
                    onClick={() => setConfirmDeleteKey(focusedEntry.key)}
                  >
                    <Trash2 size={15} aria-hidden="true" style={{ marginRight: 6 }} />
                    <span>{copy.deleteBtn}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
