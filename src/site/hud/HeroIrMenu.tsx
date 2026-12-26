import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { SITE_COPY, type SiteLang, type SiteTheme } from '../siteContent.ts';

interface HeroIrMenuProps {
  readonly lang: SiteLang;
  readonly theme: SiteTheme;
  readonly deckHref: string;
  readonly reducedMotion: boolean;
  readonly onOpen: (el: HTMLElement) => void;
  readonly runLinkWithMarbleStrike: (
    event: MouseEvent<HTMLAnchorElement>,
    openTarget: (href: string) => void
  ) => void;
}

export default function HeroIrMenu({
  lang,
  theme,
  deckHref,
  reducedMotion,
  onOpen,
  runLinkWithMarbleStrike,
}: HeroIrMenuProps) {
  const hero = SITE_COPY[lang].hero;
  const [open, setOpen] = useState(false);
  const popupId = useId();
  const surface = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const openedAt = useRef(0);
  /** The second half of a double press lands on a choice that just slid under the pointer. */
  const pick = (event: MouseEvent<HTMLAnchorElement>, openTarget: (href: string) => void) => {
    if (performance.now() - openedAt.current < 350) event.preventDefault();
    else runLinkWithMarbleStrike(event, openTarget);
  };

  useLayoutEffect(() => {
    if (open) firstLink.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !surface.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [open]);

  return (
    <div className="site-hero-actions" data-no-marble="true">
      <div
        ref={surface}
        className="site-hero-cta site-hero-cta--secondary site-hero-ir"
        data-ir-open={open}
        data-reduced-motion={reducedMotion}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
            trigger.current?.focus({ preventScroll: true });
          }
        }}
      >
        <button
          ref={trigger}
          type="button"
          data-testid="site-hero-ir"
          aria-label={lang === 'ko' ? 'IR 열기' : 'Open IR'}
          aria-expanded={open}
          aria-controls={popupId}
          aria-haspopup="dialog"
          onClick={() => {
            if (!open) openedAt.current = performance.now();
            if (!open && surface.current) onOpen(surface.current);
            setOpen(!open);
          }}
        >
          <span>{hero.irCta}</span>
        </button>
        <dialog id={popupId} open={open} aria-label={hero.irCta} aria-hidden={!open} inert={!open}>
          <div role="group" aria-label={lang === 'ko' ? 'IR 자료 고르기' : 'Choose an IR document'}>
            <a
              ref={firstLink}
              href={`/overview/?lang=${lang}&theme=${theme}`}
              data-testid="site-hero-overview-link"
              onClick={(e) => pick(e, (href) => window.location.assign(href))}
            >
              {hero.irPublic}
            </a>
            <a
              id="site-hero-ir-deck-btn"
              href={deckHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="site-hero-ir-deck"
              onClick={(e) =>
                pick(e, (href) => {
                  // With noopener a successful open can also return null.
                  window.open(href, '_blank', 'noopener,noreferrer');
                })
              }
            >
              {hero.irPrivate}
            </a>
          </div>
        </dialog>
      </div>
    </div>
  );
}
