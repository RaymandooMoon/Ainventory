/**
 * Pure helpers for `/dev` Virtual HQ controls, state freshness, and status rendering.
 */

import type { DevHqSkinMode } from './devHqTypes.ts';

export const CHAIRMAN_DIRECTIVE_MAX_LENGTH = 500;

export function nextRequestSeq(ref: { current: number }): number {
  ref.current += 1;
  return ref.current;
}

export function isLatestRequestSeq(ref: { current: number }, seq: number): boolean {
  return seq === ref.current;
}

export type DirectiveBadgeKind = 'is-ok' | 'is-error' | 'is-running' | 'is-muted';

export function getDirectiveBadgeMeta(
  status: string,
  hasCommit: boolean,
  isKo: boolean
): { badgeKind: DirectiveBadgeKind; statusLabel: string } {
  if (status === 'completed') {
    return hasCommit
      ? { badgeKind: 'is-ok', statusLabel: isKo ? '완료 (자가 보고)' : 'Done (self-reported)' }
      : { badgeKind: 'is-muted', statusLabel: isKo ? '보고됨, 확인 전' : 'Reported, not checked' };
  }
  if (status === 'reported') {
    return { badgeKind: 'is-muted', statusLabel: isKo ? '보고됨, 확인 전' : 'Reported, not checked' };
  }
  if (status === 'failed') {
    return { badgeKind: 'is-error', statusLabel: isKo ? '실패' : 'Failed' };
  }
  if (status === 'approved_dispatched') {
    return { badgeKind: 'is-running', statusLabel: isKo ? '승인·실행중' : 'Approved' };
  }
  if (status === 'approved_pending_token') {
    return {
      badgeKind: 'is-muted',
      statusLabel: isKo ? '승인됨 · 토큰 대기' : 'Approved · token pending',
    };
  }
  if (status === 'dispatching') {
    return { badgeKind: 'is-running', statusLabel: isKo ? '실행 요청 중' : 'Dispatching' };
  }
  return { badgeKind: 'is-muted', statusLabel: isKo ? '대기' : 'Pending' };
}

export function focusActorFromDialogue<T extends { id: string }>(
  actors: readonly T[],
  actorId: string,
  onFocus: (id: string) => void
): boolean {
  const found = actors.find((actor) => actor.id === actorId);
  if (!found) return false;
  onFocus(found.id);
  return true;
}

export function getCommandStatusPresentation(status: { ok: boolean; message: string }): {
  className: 'devhq-ok-text' | 'devhq-error-text';
  role: 'status' | 'alert';
} {
  return status.ok
    ? { className: 'devhq-ok-text', role: 'status' }
    : { className: 'devhq-error-text', role: 'alert' };
}

export function getHudModeToggleState(
  skin: DevHqSkinMode,
  hudMode: 'classic' | 'spatial',
  isKo: boolean
): {
  disabled: boolean;
  effectiveMode: 'classic' | 'spatial';
  title: string | undefined;
  classicAriaLabel: string | undefined;
  spatialAriaLabel: string | undefined;
} {
  const lockedToSpatial = skin === 'clay-diorama';
  const effectiveMode: 'classic' | 'spatial' = lockedToSpatial ? 'spatial' : hudMode;
  const lockedReason = lockedToSpatial
    ? isKo
      ? '3D 디오라마 스킨에서는 게임 HUD로 고정해요.'
      : '3D Diorama uses the floating Game HUD.'
    : undefined;
  return {
    disabled: lockedToSpatial,
    effectiveMode,
    title: lockedReason,
    classicAriaLabel: lockedReason
      ? isKo
        ? `클래식 (${lockedReason})`
        : `Classic (${lockedReason})`
      : undefined,
    spatialAriaLabel: lockedReason
      ? isKo
        ? `게임 HUD (${lockedReason})`
        : `Game HUD (${lockedReason})`
      : undefined,
  };
}
