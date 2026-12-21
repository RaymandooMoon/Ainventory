import { tx } from '../../utils/i18n.ts';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import { formatStarterSlotLabel } from '../../services/onboardingService.ts';
import BrandLogo from '../auth/BrandLogo.tsx';
import { buildSilhouetteShape, type SilhouetteGender } from './onboardingSilhouette.ts';
import './onboardingSplit.css';

export interface LiveStagePiece {
  key?: string;
  category: string;
  image_url: string;
  name: string;
  name_en?: string;
}

interface OnboardingLiveStageProps {
  lang: string;
  effectiveTheme: 'light' | 'dark';
  pieces: ReadonlyArray<LiveStagePiece>;
  showCapsule: boolean;
  skinToneHex: string;
  seasonLabel: string;
  bodyLabel: string;
  gender: SilhouetteGender;
  bmi: number;
}

// One piece per body zone: the outer layer stands in for the top when both exist.
function pickLook(pieces: ReadonlyArray<LiveStagePiece>): LiveStagePiece[] {
  const find = (category: string) => pieces.find((p) => p.category === category);
  return [find('outer') ?? find('top'), find('bottom'), find('shoes')].filter(
    (p): p is LiveStagePiece => Boolean(p)
  );
}

/**
 * Desktop-only live preview column for the split onboarding sheet (Stitch screen
 * b6b07a1b0cf043fb8cbebff241223ad1). Hidden below 960px, where the single sheet stays as is.
 */
export default function OnboardingLiveStage({
  lang,
  effectiveTheme,
  pieces,
  showCapsule,
  skinToneHex,
  seasonLabel,
  bodyLabel,
  gender,
  bmi,
}: OnboardingLiveStageProps) {
  const isEn = lang === 'en';
  const look = showCapsule ? pickLook(pieces) : [];
  const shelf = showCapsule ? pieces.slice(0, 6) : [];
  const silhouette = buildSilhouetteShape(gender, bmi);

  return (
    <aside className="ob-stage" aria-label={tx(lang, '내 아틀리에 미리보기', 'Atelier preview')}>
      <BrandLogo effectiveTheme={effectiveTheme} className="ob-stage-logo" />

      <div className="ob-stage-figure" data-onboarding-stage-look={look.length > 0 ? 'capsule' : 'empty'}>
        {look.length > 0 ? (
          <div className="ob-stage-look">
            {look.map((piece) => (
              <img
                key={`look-${piece.key || piece.image_url}`}
                className={`ob-stage-look-piece is-${piece.category}`}
                src={withPublicBaseUrl(piece.image_url)}
                alt={isEn ? piece.name_en || piece.name : piece.name}
                decoding="async"
              />
            ))}
          </div>
        ) : (
          <svg
            className="ob-stage-silhouette"
            viewBox="0 0 120 300"
            aria-hidden="true"
            data-silhouette-gender={gender}
          >
            <circle cx="60" cy="30" r="18" fill={skinToneHex} />
            <path d={silhouette.torso} />
            <path d={silhouette.legs} />
          </svg>
        )}
        <span className="ob-stage-floor" aria-hidden="true" />
      </div>

      <div className="ob-stage-chips">
        <span className="ob-stage-chip">
          <span className="ob-stage-swatch" style={{ backgroundColor: skinToneHex }} aria-hidden="true" />
          {seasonLabel}
        </span>
        <span className="ob-stage-chip">{bodyLabel}</span>
      </div>

      <div className="ob-stage-shelf">
        <span className="ob-stage-shelf-label">
          {showCapsule
            ? tx(lang, `스타터 옷장 · ${shelf.length}벌`, `Starter closet · ${shelf.length}`)
            : tx(lang, '옷장은 3단계에서 골라요', 'You pick your closet in step 3')}
        </span>
        <div className="ob-stage-shelf-row">
          {showCapsule
            ? shelf.map((piece) => (
                <figure key={`shelf-${piece.key || piece.image_url}`} className="ob-stage-tile">
                  <img
                    src={withPublicBaseUrl(piece.image_url)}
                    alt={isEn ? piece.name_en || piece.name : piece.name}
                    loading="lazy"
                    decoding="async"
                  />
                  <figcaption>{formatStarterSlotLabel(piece.category, lang)}</figcaption>
                </figure>
              ))
            : Array.from({ length: 6 }, (_, idx) => (
                <span key={`slot-${idx}`} className="ob-stage-tile is-empty" aria-hidden="true" />
              ))}
        </div>
      </div>
    </aside>
  );
}
