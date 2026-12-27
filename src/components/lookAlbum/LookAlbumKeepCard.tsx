import { Image as ImageIcon } from 'lucide-react';
import type { LookAlbumKeepCopy } from '../../services/lookAlbum/lookAlbumKeep.ts';
import './LookAlbumKeepCard.css';

export interface LookAlbumKeepCardProps {
  readonly copy: LookAlbumKeepCopy;
  readonly aboveAngleDock?: boolean;
  readonly busy?: boolean;
  readonly onKeep: () => void;
  readonly onSkip: () => void;
  readonly onNeverAsk: () => void;
}

/**
 * Small non-modal card offered once per finished fitting when keep setting is 'ask'.
 */
export default function LookAlbumKeepCard({
  copy,
  aboveAngleDock = false,
  busy = false,
  onKeep,
  onSkip,
  onNeverAsk,
}: LookAlbumKeepCardProps) {
  return (
    <article
      className={`look-album-keep-card${aboveAngleDock ? ' is-above-angle-dock' : ''}`}
      data-look-album-keep-card="true"
      aria-label={copy.title}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="look-album-keep-head">
        <span className="look-album-keep-icon" aria-hidden="true">
          <ImageIcon size={20} strokeWidth={1.9} />
        </span>
        <div className="look-album-keep-copy">
          <h3 className="look-album-keep-title">{copy.title}</h3>
          <p className="look-album-keep-text">{copy.text}</p>
          {copy.safariNotice ? (
            <p className="look-album-keep-safari" data-look-album-safari-notice="true">
              {copy.safariNotice}
            </p>
          ) : null}
        </div>
      </div>

      <div className="look-album-keep-actions">
        <button
          type="button"
          className="look-album-keep-btn-primary"
          data-look-album-keep-btn="keep"
          disabled={busy}
          onClick={onKeep}
        >
          {copy.keepBtn}
        </button>
        <button
          type="button"
          className="look-album-keep-btn-secondary"
          data-look-album-keep-btn="skip"
          disabled={busy}
          onClick={onSkip}
        >
          {copy.skipBtn}
        </button>
        <button
          type="button"
          className="look-album-keep-btn-quiet"
          data-look-album-keep-btn="never"
          disabled={busy}
          onClick={onNeverAsk}
        >
          {copy.neverAskBtn}
        </button>
      </div>
    </article>
  );
}
