import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp } from 'lucide-react';
import { tx } from '../../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../../utils/nativeBridge.ts';
import {
  type WeatherAnchorRect,
  type WeatherIslandOpenTrigger,
  computeWeatherIslandGeometry,
} from './weatherIslandLayout.ts';
import WeatherGlassDecorator from '../ui/WeatherGlassDecorator.tsx';
import './WeatherDynamicIsland.css';

export interface WeatherDynamicIslandModalProps {
  id: string;
  open: boolean;
  onClose: () => void;
  anchorRect?: WeatherAnchorRect | null;
  openTrigger?: WeatherIslandOpenTrigger;
  lang?: string;
  eyebrow: string;
  title: string;
  headerIcon?: ReactNode;
  headerTempBadge?: string | null;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function readLiveCapsuleRect(): WeatherAnchorRect | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLElement>('[data-atelier-weather-capsule="true"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const w = el.offsetWidth || r.width;
  const h = el.offsetHeight || r.height;
  if (w <= 0 || h <= 0) return null;
  const cx = r.left + r.width * 0.5;
  const cy = r.top + r.height * 0.5;
  return { top: cy - h * 0.5, left: cx - w * 0.5, width: w, height: h };
}

function readViewportSize(): { w: number; h: number } {
  if (typeof window === 'undefined') return { w: 390, h: 844 };
  const vv = window.visualViewport;
  return {
    w: Math.round(vv?.width || window.innerWidth || 390),
    h: Math.round(vv?.height || window.innerHeight || 844),
  };
}

function trapTabKeyInside(container: HTMLElement | null, ev: KeyboardEvent): void {
  if (!container) return;
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (node) => node.offsetParent !== null
  );
  if (nodes.length === 0) {
    ev.preventDefault();
    container.focus({ preventScroll: true });
    return;
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (ev.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      ev.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !container.contains(active)) {
    ev.preventDefault();
    first.focus();
  }
}

export default function WeatherDynamicIslandModal({
  id,
  open,
  onClose,
  anchorRect = null,
  openTrigger = 'tap',
  lang = 'ko',
  eyebrow,
  title,
  headerIcon = null,
  headerTempBadge = null,
  children,
}: WeatherDynamicIslandModalProps) {
  const [viewport, setViewport] = useState<{ w: number; h: number }>(readViewportSize);
  const [resizedRect, setResizedRect] = useState<WeatherAnchorRect | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const openedAtRef = useRef<number>(0);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      setResizedRect(null);
      return undefined;
    }
    openedAtRef.current = Date.now();
    setViewport(readViewportSize());

    const syncOnResize = () => {
      setViewport(readViewportSize());
      const live = readLiveCapsuleRect();
      if (live) setResizedRect(live);
    };

    window.addEventListener('resize', syncOnResize);
    window.addEventListener('orientationchange', syncOnResize);
    window.visualViewport?.addEventListener('resize', syncOnResize);
    return () => {
      window.removeEventListener('resize', syncOnResize);
      window.removeEventListener('orientationchange', syncOnResize);
      window.visualViewport?.removeEventListener('resize', syncOnResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = window.requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Tab') {
        trapTabKeyInside(dialogRef.current, ev);
        return;
      }
      if (ev.key !== 'Escape' || ev.isComposing) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      triggerHaptic('selection');
      onCloseRef.current();
    };

    window.addEventListener('keydown', handleKeyDown);
    const removeBack = pushBackHandler(() => {
      triggerHaptic('selection');
      onCloseRef.current();
      return true;
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      removeBack();
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prevEl && prevEl.isConnected) {
        prevEl.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const effectiveAnchor = resizedRect ?? anchorRect ?? (open ? readLiveCapsuleRect() : null);
  const geom = useMemo(
    () => computeWeatherIslandGeometry(effectiveAnchor, viewport.w, viewport.h),
    [effectiveAnchor, viewport.w, viewport.h]
  );

  if (!open || typeof document === 'undefined') return null;

  const headingId = `${id}-title`;
  const collapseLabel = tx(lang, '날씨 설정 접기', 'Collapse weather settings');

  const surfaceStyle = {
    top: `${geom.top}px`,
    left: `${geom.left}px`,
    width: `${geom.width}px`,
    maxHeight: `${geom.maxHeight}px`,
    '--island-origin-x': `${geom.originXPct}%`,
    '--island-scale-x': String(geom.scaleX),
    '--island-scale-y': String(geom.scaleY),
  } as CSSProperties;

  return createPortal(
    <div className="weather-island-portal-root" data-weather-island-portal="true">
      <div
        className="weather-island-scrim"
        aria-hidden="true"
        onClick={() => {
          if (Date.now() - openedAtRef.current < 240) return;
          triggerHaptic('selection');
          onCloseRef.current();
        }}
      />

      <section
        ref={dialogRef}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        data-weather-island-expanded="true"
        data-weather-open-trigger={openTrigger}
        data-weather-glass="true"
        data-weather-glass-radius="26"
        className="weather-island-surface"
        style={surfaceStyle}
        onClick={(ev) => ev.stopPropagation()}
      >
        <WeatherGlassDecorator hideParticles />
        <header className="weather-island-header">
          <div className="weather-island-header-lead">
            {headerIcon ? (
              <span className="weather-island-icon-badge" aria-hidden="true">
                {headerIcon}
              </span>
            ) : null}
            <div className="weather-island-titles">
              <div className="weather-island-eyebrow-row">
                <span className="weather-island-eyebrow">{eyebrow}</span>
                {headerTempBadge ? (
                  <span className="weather-island-temp-pill tabular-nums">{headerTempBadge}</span>
                ) : null}
              </div>
              <h2 id={headingId} className="weather-island-title">
                {title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            className="weather-island-close-btn"
            data-weather-island-close="true"
            aria-label={collapseLabel}
            title={collapseLabel}
            onClick={() => {
              triggerHaptic('selection');
              onCloseRef.current();
            }}
          >
            <ChevronUp size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </header>

        <div className="weather-island-body">{children}</div>
      </section>
    </div>,
    document.body
  );
}
