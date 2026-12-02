import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Users } from 'lucide-react';
import type { RealClosetSummary } from '../services/closetService.ts';
import { localizeClosetName, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';

interface ClosetSwitcherDropdownProps {
  realClosets: RealClosetSummary[];
  activeRealClosetKey: string;
  lang?: string;
  onSelectCloset: (closetKey: string) => void;
  onOpenShareModal: () => void;
}

/**
 * Variant A Header Closet Switcher Popover
 * Lets users switch cleanly between personal and shared closets and open invite/merge controls.
 */
export default function ClosetSwitcherDropdown({
  realClosets,
  activeRealClosetKey,
  lang = 'ko',
  onSelectCloset,
  onOpenShareModal,
}: ClosetSwitcherDropdownProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const activeClosetObj =
    realClosets.find((c) => c.closetKey === activeRealClosetKey) || realClosets[0] || null;

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (!activeClosetObj) {
    return null;
  }

  const label = localizeClosetName(activeClosetObj.name, lang) || tx(lang, '내 옷장', 'My Closet');
  const memberBadge =
    activeClosetObj.closetType === 'shared'
      ? tx(lang, `${activeClosetObj.memberCount}명`, `${activeClosetObj.memberCount}`)
      : null;

  return (
    <div ref={wrapRef} className="sc-switcher-wrap">
      <button
        type="button"
        className="sc-switcher-btn"
        data-closet-switcher-btn="true"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={tx(lang, '옷장 전환', 'Switch closet')}
        onClick={() => {
          triggerHaptic('selection');
          setOpen((prev) => !prev);
        }}
      >
        <span className="sc-switcher-label">{label}</span>
        {memberBadge && <span className="sc-switcher-count">({memberBadge})</span>}
        <ChevronDown size={14} strokeWidth={2.2} aria-hidden="true" />
      </button>

      {open && (
        <div
          className="sc-switcher-menu"
          role="menu"
          aria-label={tx(lang, '옷장 목록', 'Closet list')}
        >
          {realClosets.map((closet) => {
            const isActive = closet.closetKey === activeClosetObj.closetKey;
            const subLabel =
              closet.closetType === 'shared'
                ? tx(
                    lang,
                    `공유 옷장 · ${closet.memberCount}명`,
                    `Shared · ${closet.memberCount} members`
                  )
                : tx(lang, '개인 옷장', 'Personal closet');

            return (
              <button
                key={closet.closetKey}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                className={`sc-switcher-option ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  onSelectCloset(closet.closetKey);
                  setOpen(false);
                }}
              >
                <span className="sc-switcher-option-main">
                  <span className="sc-switcher-option-title">
                    {localizeClosetName(closet.name, lang) || tx(lang, '내 옷장', 'My Closet')}
                  </span>
                  <span className="sc-switcher-option-sub">
                    {subLabel} · {tx(lang, `${closet.itemCount}벌`, `${closet.itemCount} items`)}
                  </span>
                </span>
                {isActive && <Check size={15} strokeWidth={2.3} aria-hidden="true" />}
              </button>
            );
          })}

          <div className="sc-switcher-divider" role="separator" />

          <button
            type="button"
            role="menuitem"
            className="sc-switcher-action"
            data-closet-open-share="true"
            onClick={() => {
              triggerHaptic('selection');
              setOpen(false);
              onOpenShareModal();
            }}
          >
            <Users size={15} strokeWidth={2.1} aria-hidden="true" />
            <span>{tx(lang, '옷장 초대 · 합치기', 'Share or merge closet')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
