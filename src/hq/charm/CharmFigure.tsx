/**
 * Placeholder character for the Charm view. Real part art (decision D8) will
 * replace this SVG through the avatar compositor; until then each pose is a
 * simple neutral figure whose outfit tone comes from the AI's chosen look.
 */
import type { HqAvatarPose } from '../avatar/avatarCatalog.ts';
import type { CharmReaction } from './charmModel.ts';

const SKIN = '#EDE6DA';
const INK = '#1D1D1F';
const DARK = '#3A3A3C';


function Eyes({ gaze, reaction, worried }: { gaze: { x: number; y: number }; reaction: CharmReaction; worried: boolean }) {
  const dx = gaze.x * 3;
  const dy = gaze.y * 2;
  if (reaction === 'pet') {
    return <path d={`M84 ${76 + dy} q4 -5 8 0 M108 ${76 + dy} q4 -5 8 0`} stroke={INK} strokeWidth="2.5" fill="none" strokeLinecap="round" />;
  }
  const r = reaction === 'shake' ? 5 : 3;
  return (
    <g>
      <circle cx={88 + dx} cy={76 + dy} r={r} fill={INK} />
      <circle cx={112 + dx} cy={76 + dy} r={r} fill={INK} />
      {worried ? <path d="M80 64 l12 4 M120 64 l-12 4" stroke={INK} strokeWidth="2.5" strokeLinecap="round" /> : null}
    </g>
  );
}

function Mouth({ pose, reaction }: { pose: HqAvatarPose; reaction: CharmReaction }) {
  if (reaction === 'shake') return <circle cx="100" cy="94" r="5" fill={INK} />;
  if (pose === 'charm_worried') return <path d="M92 96 q8 -6 16 0" stroke={INK} strokeWidth="2.5" fill="none" strokeLinecap="round" />;
  return <path d="M92 92 q8 6 16 0" stroke={INK} strokeWidth="2.5" fill="none" strokeLinecap="round" />;
}

function Arms({ pose }: { pose: HqAvatarPose }) {
  const arm = { stroke: SKIN, strokeWidth: 16, strokeLinecap: 'round' as const };
  if (pose === 'charm_happy') return <g><path d="M140 132 l24 -64" {...arm} /><path d="M62 134 l-14 70" {...arm} /></g>;
  if (pose === 'charm_worried') return <g><path d="M64 136 l16 -48" {...arm} /><path d="M136 136 l-16 -48" {...arm} /></g>;
  if (pose === 'laptop') return <g><path d="M64 140 l20 60" {...arm} /><path d="M136 140 l-20 60" {...arm} /></g>;
  return (
    <g>
      <path d="M62 134 l-14 70" {...arm} />
      <path d="M138 134 l10 50 l-14 8" {...arm} />
      <rect x="122" y="176" width="20" height="24" rx="4" fill="#fff" stroke={DARK} strokeWidth="2" />
    </g>
  );
}

export function CharmFigure({
  pose,
  tone,
  gaze,
  reaction,
  costSpike,
  label,
}: {
  pose: HqAvatarPose;
  tone: string;
  gaze: { x: number; y: number };
  reaction: CharmReaction;
  costSpike: boolean;
  label: string;
}) {
  const head = `translate(${gaze.x * 4} ${gaze.y * 3})`;
  return (
    <svg className={`hq-charm-figure is-${pose}${reaction ? ` is-${reaction}` : ''}`} viewBox="0 0 200 300" role="img" aria-label={label} data-testid="hq-charm-figure" data-pose={pose}>
      <ellipse cx="100" cy="288" rx="64" ry="8" fill="rgba(0,0,0,.06)" />
      <path d="M60 128 q40 -20 80 0 l8 110 h-96z" fill={tone} />
      <Arms pose={pose} />
      {pose === 'laptop' ? <path d="M60 236 l18 -40 h64 l18 40z" fill="#515154" /> : null}
      <rect x="72" y="236" width="20" height="44" rx="8" fill={DARK} />
      <rect x="108" y="236" width="20" height="44" rx="8" fill={DARK} />
      <g transform={head}>
        <circle cx="100" cy="72" r="36" fill={SKIN} />
        <path d="M64 66 q36 -44 72 0 q-8 -24 -36 -26 q-28 2 -36 26z" fill="#2C2C2E" />
        <Eyes gaze={gaze} reaction={reaction} worried={pose === 'charm_worried'} />
        <Mouth pose={pose} reaction={reaction} />
      </g>
      {costSpike ? (
        <g data-testid="hq-charm-wallet" transform="translate(150 196)">
          <rect width="40" height="28" rx="6" fill={DARK} />
          <rect x="26" y="9" width="14" height="10" rx="3" fill="#fff" />
        </g>
      ) : null}
    </svg>
  );
}
