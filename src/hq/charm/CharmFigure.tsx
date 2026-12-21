/**
 * The AI's character in the Charm view: its chosen look drawn as a Mooncrew
 * pixel avatar (D8). Pet makes it smile, a shake worries it and raises the
 * "!" bubble, and a cost spike shows the wallet beside it.
 */
import type { HqAvatarPose } from '../avatar/avatarCatalog.ts';
import { PixelAvatar } from '../avatar/PixelAvatar.tsx';
import type { PixelFace } from '../avatar/pixelRig.ts';
import type { CharmReaction } from './charmModel.ts';

function reactionFace(reaction: CharmReaction): PixelFace | null {
  if (reaction === 'pet') return 'happy';
  if (reaction === 'shake') return 'worried';
  return null;
}

export function CharmFigure({
  pose,
  appearance,
  gaze,
  reaction,
  costSpike,
  label,
  scale = 6,
}: {
  pose: HqAvatarPose;
  appearance: Record<string, string> | null;
  gaze: { x: number; y: number };
  reaction: CharmReaction;
  costSpike: boolean;
  label: string;
  scale?: number;
}) {
  const lean = `translate(${Math.round(gaze.x * scale)}px, ${Math.round(gaze.y * scale)}px)`;
  return (
    <div
      className={`hq-charm-figure is-${pose}${reaction ? ` is-${reaction}` : ''}`}
      role="img"
      aria-label={label}
      data-testid="hq-charm-figure"
      data-pose={pose}
    >
      <div className="hq-charm-figure-lean" style={{ transform: lean }}>
        <div className="hq-charm-breath">
          <PixelAvatar
            appearance={appearance}
            pose={pose}
            scale={scale}
            face={reactionFace(reaction)}
            bubble={reaction === 'shake' || pose === 'charm_worried' ? 'alert' : null}
          />
        </div>
      </div>
      {costSpike ? (
        <svg className="hq-charm-wallet" data-testid="hq-charm-wallet" viewBox="0 0 10 8" aria-hidden="true">
          <rect width="10" height="8" fill="#2B2D5C" />
          <rect x="1" y="1" width="8" height="6" fill="#F2B53C" />
          <rect x="6" y="3" width="4" height="2" fill="#FFFDF8" />
        </svg>
      ) : null}
    </div>
  );
}
