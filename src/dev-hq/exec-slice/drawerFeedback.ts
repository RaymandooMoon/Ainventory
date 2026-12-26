import { useEffect, useRef, useState } from 'react';

/** The server answers with the trimmed, lower-case tenant id. */
const sameTenantForm = (id: string) => id.trim().toLowerCase();

export function currentPublicStatus<T extends { tenantId: string }>(tenantId: string, status: T | null): T | null {
  return status && sameTenantForm(status.tenantId) === sameTenantForm(tenantId) ? status : null;
}

const COPIED = '✓ 복사됨 / Copied';
const FAILED = '복사 실패 / Copy failed';

export async function copyFeedback(text: string, clipboard?: Pick<Clipboard, 'writeText'> | null) {
  try {
    const target = clipboard === undefined ? navigator.clipboard : clipboard;
    if (!target?.writeText) return FAILED;
    await target.writeText(text);
    return COPIED;
  } catch {
    return FAILED;
  }
}

interface CopyFeedback {
  readonly scope: string;
  readonly id: string;
  readonly label: string;
}

/** A copy made for one company never marks a button of another. */
export function feedbackInScope(scope: string, feedback: CopyFeedback | null): CopyFeedback | null {
  return feedback?.scope === scope ? feedback : null;
}

export function useCopyFeedback(scope: string) {
  const attempt = useRef(0);
  const [lastFeedback, setFeedback] = useState<CopyFeedback | null>(null);
  const feedback = feedbackInScope(scope, lastFeedback);

  useEffect(() => {
    if (!lastFeedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 1800);
    return () => window.clearTimeout(timer);
  }, [lastFeedback]);

  async function copy(id: string, text: string) {
    const current = ++attempt.current;
    setFeedback(null);
    const label = await copyFeedback(text);
    if (current === attempt.current) setFeedback({ scope, id, label });
  }

  return {
    copy,
    copiedKey: feedback?.label === COPIED ? feedback.id : null,
    copyLabel: (id: string, fallback: string) => feedback?.id === id ? feedback.label : fallback,
  };
}
