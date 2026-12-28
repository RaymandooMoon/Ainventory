import { useMemo, useState } from 'react';
import { Check, Sun, X } from 'lucide-react';
import { buildUvSmartSuggestion, uvCandidateLabel } from '../utils/uvSmartAccessory.ts';
import { tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import './StudioUvSuggestionCard.css';

/**
 * Compact footer row suggesting sunglasses or a hat when daytime UV is 6 or higher.
 */
export default function StudioUvSuggestionCard({
  weather,
  garments,
  slots,
  onToggleAccessorySlot,
  lang = 'ko',
}) {
  const [dismissedKey, setDismissedKey] = useState('');

  const scopeKey = `${weather?.date || 'today'}:${weather?.cityKey || 'default'}:${weather?.uvIndex || 0}`;

  const suggestion = useMemo(
    () => buildUvSmartSuggestion({ weather, garments, slots, lang }),
    [weather, garments, slots, lang]
  );

  if (!suggestion.shouldSuggest || dismissedKey === scopeKey) {
    return null;
  }

  const headlineText = tx(lang, suggestion.headlineKo, suggestion.headlineEn);
  const tipText = tx(lang, suggestion.tipKo, suggestion.tipEn);

  return (
    <div
      className="studio-uv-row"
      data-uv-suggestion-card="true"
      data-uv-index={suggestion.uvIndex}
    >
      <span className="studio-uv-row-sr">
        {headlineText}. {tipText}
      </span>

      <span className="studio-uv-row-badge" aria-hidden="true">
        <Sun size={15} className="studio-uv-row-icon" />
        <span className="studio-uv-row-index">UV {suggestion.uvIndex}</span>
      </span>

      {suggestion.candidates.length > 0 && (
        <div className="studio-uv-row-items">
          {suggestion.candidates.map((cand) => {
            const g = cand.garment;
            const thumb = g.image_url || g.thumbnail_url || '';
            const label = uvCandidateLabel(cand, lang);
            const kindLabel = tx(lang, cand.kindLabelKo, cand.kindLabelEn);
            const itemDesc = label === kindLabel ? label : `${kindLabel} ${label}`;
            const actionText = cand.isEquipped
              ? tx(lang, '착용됨', 'On')
              : tx(lang, '착용', 'Wear');
            const ariaLabel = cand.isEquipped
              ? tx(lang, `${itemDesc} 착용됨`, `${itemDesc}, on`)
              : tx(lang, `${itemDesc} 착용`, `Wear ${itemDesc}`);

            return (
              <button
                key={`${cand.slotKey}-${g.id}`}
                type="button"
                aria-pressed={cand.isEquipped}
                aria-label={ariaLabel}
                onClick={() => {
                  triggerHaptic('medium');
                  onToggleAccessorySlot?.(cand.slotKey, g, cand.isEquipped);
                }}
                className="studio-uv-row-btn"
              >
                {thumb ? (
                  <img
                    src={thumb}
                    alt=""
                    width={28}
                    height={28}
                    className="studio-uv-row-thumb"
                  />
                ) : null}
                {/* A narrow stage has no room for a full name, so it shows the kind instead. */}
                <span className="studio-uv-row-name is-kind">{kindLabel}</span>
                <span className="studio-uv-row-name is-full">{label}</span>
                {cand.isEquipped && (
                  <Check
                    size={12}
                    strokeWidth={2.8}
                    className="studio-uv-row-check"
                    aria-hidden="true"
                  />
                )}
                <span className="studio-uv-row-action-text">{actionText}</span>
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        aria-label={tx(lang, 'UV 제안 닫기', 'Dismiss UV suggestion')}
        onClick={() => {
          triggerHaptic('selection');
          setDismissedKey(scopeKey);
        }}
        className="studio-uv-row-close"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
