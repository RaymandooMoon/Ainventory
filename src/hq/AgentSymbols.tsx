/**
 * Shared geometric source and state shape SVG drawings for HQ and /dev.
 * Shapes match `HQ_AGENT_SYMBOLS` in `src/shared/hqAgentEvent.ts`.
 */
import type { HqAgentSourceKind, HqAgentState } from '../shared/hqAgentEvent.ts';

export interface SymbolSvgProps {
  size?: number;
  label?: string;
  /** Inner cutout fill for filled shapes (`done`, `measured`). Defaults to demo card paper. */
  cutoutColor?: string;
}

function a11yProps(label?: string) {
  if (!label) return { 'aria-hidden': true as const };
  return { role: 'img' as const, 'aria-label': label };
}

export function StateShapeSvg({
  state,
  size = 56,
  label,
  onDark = false,
  cutoutColor = '#FFFDF8',
}: { state: HqAgentState; onDark?: boolean } & SymbolSvgProps) {
  const props = a11yProps(label);
  const renderShape = () => {
    switch (state) {
      case 'started':
        return <circle cx="12" cy="12" r="8.5" />;
      case 'working':
        return (
          <>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" stroke="none" />
          </>
        );
      case 'failed':
        return (
          <>
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" />
          </>
        );
      case 'stopped':
        return <rect x="4" y="4" width="16" height="16" rx="2" />;
      case 'needs_approval':
        return (
          <>
            <rect x="6.5" y="4.5" width="4" height="15" rx="1.5" fill="currentColor" stroke="none" />
            <rect x="13.5" y="4.5" width="4" height="15" rx="1.5" fill="currentColor" stroke="none" />
          </>
        );
      case 'done':
        return onDark ? (
          <>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M8 12.5l2.8 2.8 5.2-6" />
          </>
        ) : (
          <>
            <circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" />
            <path d="M7.5 12.5l3 3 6-6.5" stroke={cutoutColor} strokeWidth="2.5" />
          </>
        );
      case 'unknown':
        return (
          <>
            <circle cx="12" cy="12" r="8.5" strokeDasharray="3.2 2.6" />
            <path d="M9.6 9.5a2.6 2.6 0 1 1 3.9 2.2c-.9.5-1.5 1.1-1.5 2.1" strokeWidth="2" />
            <circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
          </>
        );
      default: {
        const exhaustive: never = state;
        return exhaustive;
      }
    }
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {label ? <title>{label}</title> : null}
      {renderShape()}
    </svg>
  );
}

export function SourceShapeSvg({
  kind,
  size = 22,
  label,
  cutoutColor = '#FFFDF8',
}: { kind: HqAgentSourceKind } & SymbolSvgProps) {
  const props = a11yProps(label);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {label ? <title>{label}</title> : null}
      {kind === 'measured' ? (
        <>
          <polygon points="12,2.5 21.5,12 12,21.5 2.5,12" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="2.2" fill={cutoutColor} stroke="none" />
        </>
      ) : null}
      {kind === 'self_reported' ? (
        <path d="M4 5.5h16v10H10l-4.5 3.5V15.5H4z" />
      ) : null}
      {kind === 'staged' ? (
        <polygon points="12,3.5 21,19.5 3,19.5" strokeDasharray="3.2 2.4" />
      ) : null}
      {kind === 'not_connected' ? (
        <>
          <path d="M7.5 4.8A8.5 8.5 0 0 0 4.8 16.5" />
          <path d="M16.5 19.2A8.5 8.5 0 0 0 19.2 7.5" />
        </>
      ) : null}
      {kind === 'unknown' ? (
        <>
          <polygon points="12,2.5 21.5,12 12,21.5 2.5,12" strokeDasharray="3 2.4" />
          <path d="M10.2 10a2 2 0 1 1 2.9 1.8c-.7.4-1.1.8-1.1 1.6" strokeWidth="1.8" />
          <circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none" />
        </>
      ) : null}
    </svg>
  );
}
