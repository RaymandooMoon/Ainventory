import { useRef } from 'react';
import { useStageRoom } from '../../hooks/useStageRoom.ts';
import type { OutfitKind } from '../../services/firstFortyQuest.ts';
import { tx } from '../../utils/i18n.ts';
import { kindLabel } from './firstFortyCopy.ts';
import './FirstForty.css';

const PLACES: readonly OutfitKind[] = ['outer', 'top', 'bottom', 'shoes'];

/** The empty stage of a closet without any clothes: one place per kind, each opens "add". */
export default function FirstFortyPlaces({
  lang,
  onAdd,
}: {
  readonly lang: string;
  readonly onAdd: () => void;
}) {
  const placesRef = useRef<HTMLElement | null>(null);
  useStageRoom(placesRef);
  return (
    <section ref={placesRef} className="ff-places" data-testid="first-forty-places" aria-labelledby="ff-places-title">
      <h2 id="ff-places-title" className="ff-places-title">
        {tx(lang, '내일 코디 자리', "Tomorrow's outfit")}
      </h2>
      <div className="ff-places-grid">
        {PLACES.map((kind) => (
          <button
            key={kind}
            type="button"
            className={`ff-place is-${kind}`}
            aria-label={tx(lang, `${kindLabel(kind, 'ko')} 넣기`, `Add ${kindLabel(kind, 'en').toLowerCase()}`)}
            onClick={onAdd}
          >
            {kindLabel(kind, lang)}
          </button>
        ))}
      </div>
    </section>
  );
}
