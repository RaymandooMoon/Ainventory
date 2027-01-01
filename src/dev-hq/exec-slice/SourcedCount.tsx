import { SourceShapeSvg } from '../../hq/AgentSymbols.tsx';
import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';

export interface SourceMarkProps {
  readonly kind: HqAgentSourceKind;
  readonly isNoir: boolean;
  readonly onLight?: boolean;
  readonly label?: string;
  readonly locale?: 'ko' | 'en';
}

export function SourceMark({ kind, isNoir, onLight, label, locale = 'ko' }: SourceMarkProps) {
  const text = label ?? BOARD_ACTIVITY_COPY[locale].sourceKey.labels[kind];
  const cutoutColor = (onLight ?? !isNoir) ? '#FFFFFF' : '#0E0F12';
  return (
    <span
      data-source={kind}
      title={text}
      style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, lineHeight: 0 }}
    >
      <SourceShapeSvg kind={kind} size={11} cutoutColor={cutoutColor} label={text} />
    </span>
  );
}
