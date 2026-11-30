import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Camera, CameraOff, Check, ShieldCheck, X } from 'lucide-react';
import {
  getConfiguredApiBaseUrl,
  getStoredToken,
  isLiveAppEmbedSession,
} from '../utils/api.ts';
import {
  CLOUD_POSITION_STORAGE_KEY,
  DEFAULT_CLOUD_POS_RATIO,
  OPEN_FEEDBACK_EVENT,
  type ClampCloudBounds,
  type CloudPosition,
  type CloudPositionRatio,
  captureAppViewportScreenshot,
  clampCloudPosition,
  getRecentDiagnostics,
  installDiagnosticsCollector,
  isDragExceeded,
  resolveCloudPositionFromRatio,
  toCloudPositionRatio,
} from '../utils/screenCaptureService.ts';
import './CbtFloatingCloudWidget.css';

export interface CbtFloatingCloudWidgetProps {
  lang?: 'ko' | 'en';
  theme?: 'light' | 'dark';
  activeTab?: string;
  user?: { id?: string | number; email?: string; displayName?: string; role?: string } | null;
}

type FeedbackCategory = 'bug' | 'improvement' | 'other';

interface DragSession {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPosX: number;
  startPosY: number;
  exceeded: boolean;
}

const MAX_MESSAGE_LENGTH = 600;
const AUTO_CLOSE_DELAY_MS = 1400;
const DEFAULT_BUTTON_SIZE = { width: 88, height: 44 };
const APP_VERSION = String(import.meta.env?.VITE_APP_VERSION || '0.1.0-cbt').slice(0, 64);

function resolveApiUrl(path: string): string {
  const base = String(getConfiguredApiBaseUrl() || '/api').replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function readPersistedRatio(): CloudPositionRatio {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_CLOUD_POS_RATIO };
  }
  try {
    const raw = localStorage.getItem(CLOUD_POSITION_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CLOUD_POS_RATIO };
    const parsed = JSON.parse(raw) as Partial<CloudPositionRatio> | null;
    if (
      parsed &&
      typeof parsed.xRatio === 'number' &&
      Number.isFinite(parsed.xRatio) &&
      typeof parsed.yRatio === 'number' &&
      Number.isFinite(parsed.yRatio)
    ) {
      return {
        xRatio: Math.min(1, Math.max(0, parsed.xRatio)),
        yRatio: Math.min(1, Math.max(0, parsed.yRatio)),
      };
    }
  } catch {
    // Ignore malformed or blocked storage reads
  }
  return { ...DEFAULT_CLOUD_POS_RATIO };
}

function persistRatio(ratio: CloudPositionRatio): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CLOUD_POSITION_STORAGE_KEY, JSON.stringify(ratio));
  } catch {
    // Ignore private-mode / quota storage errors
  }
}

function getViewportBounds(el: HTMLElement | null): ClampCloudBounds {
  const rect = el?.getBoundingClientRect();
  const viewportWidth =
    typeof window !== 'undefined' ? window.innerWidth || document.documentElement?.clientWidth || 390 : 390;
  const viewportHeight =
    typeof window !== 'undefined' ? window.innerHeight || document.documentElement?.clientHeight || 844 : 844;
  return {
    viewportWidth,
    viewportHeight,
    buttonWidth: rect && rect.width > 0 ? Math.round(rect.width) : DEFAULT_BUTTON_SIZE.width,
    buttonHeight: rect && rect.height > 0 ? Math.round(rect.height) : DEFAULT_BUTTON_SIZE.height,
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
}: CbtFloatingCloudWidgetProps) {
  const isEn = lang === 'en';
  const explicitTheme = theme === 'dark' || theme === 'light' ? theme : undefined;

  const [isEmbedded] = useState<boolean>(() => isLiveAppEmbedSession());
  const [position, setPosition] = useState<CloudPosition>(() =>
    resolveCloudPositionFromRatio(readPersistedRatio(), getViewportBounds(null))
  );
  const [isDragging, setIsDragging] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const [isOpen, setIsOpen] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [previewExpanded, setPreviewExpanded] = useState(false);

  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fabRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const ratioRef = useRef<CloudPositionRatio>(readPersistedRatio());
  const posRef = useRef<CloudPosition>(position);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const settleTimerRef = useRef<number | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);
  const captureSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    posRef.current = position;
  }, [position]);

  // Install lightweight global error & unhandledrejection ring buffer
  useEffect(() => {
    if (isEmbedded) return undefined;
    return installDiagnosticsCollector();
  }, [isEmbedded]);

  // Re-clamp floating cloud after mount (using exact rendered dimensions) and on viewport resize
  useEffect(() => {
    if (isEmbedded) return undefined;

    const syncPositionToViewport = () => {
      const next = resolveCloudPositionFromRatio(ratioRef.current, getViewportBounds(fabRef.current));
      posRef.current = next;
      setPosition(next);
    };

    const rafId = window.requestAnimationFrame(syncPositionToViewport);
    window.addEventListener('resize', syncPositionToViewport, { passive: true });
    window.addEventListener('orientationchange', syncPositionToViewport);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncPositionToViewport);
      window.removeEventListener('orientationchange', syncPositionToViewport);
    };
  }, [isEmbedded, lang]);

  const closeSheet = useCallback(() => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    setPreviewExpanded(false);
    setIsOpen(false);
    setSubmitted(false);
    setSubmitError(null);
  }, []);

  const openFeedbackSheet = useCallback((initialCategory?: FeedbackCategory) => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }

    const seq = ++captureSeqRef.current;
    // Start capture immediately FIRST so WebGL buffers flush and DOM snapshot runs cleanly
    const capturePromise = captureAppViewportScreenshot();

    if (
      initialCategory === 'bug' ||
      initialCategory === 'improvement' ||
      initialCategory === 'other'
    ) {
      setCategory(initialCategory);
    }
    setSubmitted(false);
    setSubmitError(null);
    setPreviewExpanded(false);
    setScreenshotDataUrl(null);
    setCaptureWarning(null);
    setIncludeScreenshot(true);
    setIsCapturing(true);
    setIsOpen(true);

    void capturePromise.then((result) => {
      if (!mountedRef.current || captureSeqRef.current !== seq) return;
      setIsCapturing(false);
      if (result.dataUrl) {
        setScreenshotDataUrl(result.dataUrl);
        setCaptureWarning(null);
      } else {
        setScreenshotDataUrl(null);
        setCaptureWarning(result.warning || 'capture_unavailable');
        setIncludeScreenshot(false);
      }
    });
  }, []);

  // Listen for programmatic `ainvtry:open-feedback` events
  useEffect(() => {
    if (isEmbedded || typeof window === 'undefined') return undefined;

    const handleProgrammaticOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ category?: FeedbackCategory }> | undefined)?.detail;
      openFeedbackSheet(detail?.category);
    };

    window.addEventListener(OPEN_FEEDBACK_EVENT, handleProgrammaticOpen);
    return () => {
      window.removeEventListener(OPEN_FEEDBACK_EVENT, handleProgrammaticOpen);
    };
  }, [isEmbedded, openFeedbackSheet]);

  // Focus dialog surface on open and support Escape dismissal
  useEffect(() => {
    if (!isOpen) return undefined;

    const focusTimer = window.setTimeout(() => {
      sheetRef.current?.focus();
    }, 30);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (previewExpanded) {
        setPreviewExpanded(false);
        return;
      }
      if (!submitting) {
        closeSheet();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, previewExpanded, submitting, closeSheet]);

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events without active pointer id
    }

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
      setIsSettling(false);
    }

    dragSessionRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPosX: posRef.current.x,
      startPosY: posRef.current.y,
      exceeded: false,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;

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
    const bounds = getViewportBounds(fabRef.current);
    const clamped = clampCloudPosition(session.startPosX + dx, session.startPosY + dy, bounds);
    posRef.current = clamped;
    setPosition(clamped);
  };

  const finishDragSession = (event: React.PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;

    dragSessionRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
    } catch {
      // Ignore pointer capture release errors
    }

    if (session.exceeded) {
      suppressClickUntilRef.current = Date.now() + 280;
      const bounds = getViewportBounds(fabRef.current);
      const nextRatio = toCloudPositionRatio(posRef.current, bounds);
      ratioRef.current = nextRatio;
      persistRatio(nextRatio);

      setIsDragging(false);
      setIsSettling(true);
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        if (mountedRef.current) {
          setIsSettling(false);
        }
      }, 440);
    }
  };

  const handleCloudClick = () => {
    if (Date.now() < suppressClickUntilRef.current) {
      return;
    }
    openFeedbackSheet();
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || submitted) return;

    const trimmedMessage = message.trim();
    if (!trimmedMessage) return;

    setSubmitting(true);
    setSubmitError(null);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const payload = {
      category,
      message: trimmedMessage,
      screenshotDataUrl: includeScreenshot && screenshotDataUrl ? screenshotDataUrl : null,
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
        recentErrors: getRecentDiagnostics(),
      },
    };

    try {
      const response = await fetch(resolveApiUrl('/cbt/feedback'), {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(payload),
      });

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

      if (!mountedRef.current) return;
      setSubmitted(true);
      setMessage('');
      autoCloseTimerRef.current = window.setTimeout(() => {
        autoCloseTimerRef.current = null;
        if (mountedRef.current) {
          closeSheet();
        }
      }, AUTO_CLOSE_DELAY_MS);
    } catch {
      if (!mountedRef.current) return;
      setSubmitError(
        isEn
          ? "Couldn't send your feedback right now. Please try again."
          : '지금은 의견을 보내지 못했어요. 잠시 후 다시 눌러 주세요.'
      );
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  if (isEmbedded) {
    return null;
  }

  const screenshotSubLabel = isCapturing
    ? isEn
      ? 'Capturing your screen...'
      : '지금 화면을 담고 있어요'
    : !screenshotDataUrl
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
            className={`cbt-cloud-fab${isDragging ? ' is-dragging' : ''}${isSettling ? ' is-settling' : ''}`}
            data-testid="cbt-cloud-fab"
            data-feedback-capture-ignore="true"
            aria-label={
              isEn
                ? 'Send feedback (drag to move)'
                : '의견 보내기 (드래그해서 옮길 수 있어요)'
            }
            title={isEn ? 'Send feedback' : '의견 보내기'}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDragSession}
            onPointerCancel={finishDragSession}
            onClick={handleCloudClick}
          >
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
          >
            <div className="cbt-sheet-handle" aria-hidden="true" />

            <div className="cbt-sheet-header">
              <div className="cbt-sheet-title-row">
                <h2 id="cbt-feedback-sheet-title" className="cbt-sheet-title">
                  {isEn ? 'Send feedback' : '의견 보내기'}
                </h2>
                <span className="cbt-sheet-badge">iNVTRY</span>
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
                        onClick={() => setPreviewExpanded(true)}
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
                    aria-checked={includeScreenshot && Boolean(screenshotDataUrl || isCapturing)}
                    aria-label={isEn ? 'Include screen capture' : '화면 캡처 함께 보내기'}
                    disabled={!isCapturing && !screenshotDataUrl}
                    onClick={() => setIncludeScreenshot((prev) => !prev)}
                  >
                    <span className="cbt-switch-knob" aria-hidden="true" />
                  </button>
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
                        onClick={() => setCategory(option.id)}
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
                    {isEn
                      ? 'Current screen and device info are included automatically.'
                      : '현재 화면과 기기 정보가 함께 전달돼요.'}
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
                  disabled={submitting || message.trim().length === 0}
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

          {previewExpanded && screenshotDataUrl && (
            <div
              className="cbt-preview-lightbox"
              data-cbt-feedback-sheet="true"
              data-feedback-capture-ignore="true"
              onClick={() => setPreviewExpanded(false)}
            >
              <div
                className="cbt-preview-lightbox-inner"
                onClick={(event) => event.stopPropagation()}
              >
                <img
                  className="cbt-preview-lightbox-img"
                  src={screenshotDataUrl}
                  alt={isEn ? 'Enlarged screen capture preview' : '확대된 화면 캡처 미리보기'}
                />
                <button
                  type="button"
                  className="cbt-preview-lightbox-close"
                  onClick={() => setPreviewExpanded(false)}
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
