/**
 * Pure helpers for `/dev` Virtual HQ controls, state freshness, and status rendering.
 */

import { classifyWorkflowRun } from '../shared/workflowRunState.js';
import type { DevHqSkinMode } from './devHqTypes.ts';

export const CHAIRMAN_DIRECTIVE_MAX_LENGTH = 500;

export function nextRequestSeq(ref: { current: number }): number {
  ref.current += 1;
  return ref.current;
}

export function isLatestRequestSeq(ref: { current: number }, seq: number): boolean {
  return seq === ref.current;
}

/**
 * Orders the reads of the office state. A newer read replaces an older one, but the 5-second
 * public poll never starts while a chairman sign-in is being checked, so it cannot drop the
 * sign-in's answer or paint the public view over it.
 */
export interface HqRequestGate {
  /** The read's number, or null when this read must not start now. */
  begin: (kind: 'poll' | 'login') => number | null;
  isCurrent: (seq: number) => boolean;
  end: (seq: number) => void;
}

export function createHqRequestGate(): HqRequestGate {
  const seqRef = { current: 0 };
  let loginSeq: number | null = null;
  return {
    begin(kind) {
      if (kind === 'poll' && loginSeq !== null) return null;
      const seq = nextRequestSeq(seqRef);
      if (kind === 'login') loginSeq = seq;
      return seq;
    },
    isCurrent: (seq) => isLatestRequestSeq(seqRef, seq),
    end(seq) {
      if (loginSeq === seq) loginSeq = null;
    },
  };
}

export type DirectiveBadgeKind = 'is-ok' | 'is-error' | 'is-running' | 'is-muted';

export function getWorkflowRunBadgeMeta(
  run: { status: string; conclusion: string | null },
  isKo: boolean
): { badgeKind: DirectiveBadgeKind; badgeText: string } {
  switch (classifyWorkflowRun(run)) {
    case 'running':
      return { badgeKind: 'is-running', badgeText: isKo ? '진행 중' : 'Running' };
    case 'passed':
      return { badgeKind: 'is-ok', badgeText: isKo ? '성공' : 'Pass' };
    case 'failed':
      return { badgeKind: 'is-error', badgeText: isKo ? '실패' : 'Failed' };
    case 'cancelled':
      return { badgeKind: 'is-muted', badgeText: isKo ? '취소됨' : 'Cancelled' };
    case 'skipped':
      return { badgeKind: 'is-muted', badgeText: isKo ? '건너뜀' : 'Skipped' };
    default:
      return { badgeKind: 'is-muted', badgeText: isKo ? '결과 미확인' : 'Result unknown' };
  }
}

/** "running" next to how many runs were read; the size is left out when it was not read. */
export function getRunningRunsLabel(
  running: number | null,
  sampleSize: number | null | undefined,
  isKo: boolean
): string {
  const count = running !== null ? String(running) : '–';
  if (running === null || typeof sampleSize !== 'number') {
    return isKo ? `진행 ${count}` : `Running ${count}`;
  }
  return isKo ? `최근 ${sampleSize}건 중 진행 ${count}` : `Running ${count} (latest ${sampleSize})`;
}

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

export function getCommandStatusPresentation(status: {
  ok: boolean;
  message: string;
  mailProblem?: string | null;
}): {
  className: 'devhq-ok-text' | 'devhq-error-text' | 'devhq-stored-text';
  role: 'status' | 'alert';
} {
  // Stored, but the mail that was asked for did not go: true, yet not a success to show in green.
  if (status.ok && status.mailProblem) return { className: 'devhq-stored-text', role: 'status' };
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
