import { useEffect, useRef, useState } from 'react';

/** The server answers with the trimmed, lower-case tenant id. */
const sameTenantForm = (id: string) => id.trim().toLowerCase();

export function currentPublicStatus<T extends { tenantId: string }>(tenantId: string, status: T | null): T | null {
  return status && sameTenantForm(status.tenantId) === sameTenantForm(tenantId) ? status : null;
}

const COPIED_KO = '✓ 복사됨 / Copied';
const FAILED_KO = '복사 실패 / Copy failed';
const COPIED_EN = '✓ Copied';
const FAILED_EN = 'Copy failed';

function copyLabelText(ok: boolean, locale: 'ko' | 'en'): string {
  if (locale === 'en') return ok ? COPIED_EN : FAILED_EN;
  return ok ? COPIED_KO : FAILED_KO;
}

async function copyOutcome(text: string, clipboard?: Pick<Clipboard, 'writeText'> | null): Promise<boolean> {
  try {
    const target = clipboard === undefined ? navigator.clipboard : clipboard;
    if (!target?.writeText) return false;
    await target.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function copyFeedback(
  text: string,
  clipboard?: Pick<Clipboard, 'writeText'> | null,
  locale: 'ko' | 'en' = 'ko',
) {
  return copyLabelText(await copyOutcome(text, clipboard), locale);
}

interface CopyFeedback {
  readonly scope: string;
  readonly id: string;
  readonly ok: boolean;
}

/** A copy made for one company never marks a button of another. */
export function feedbackInScope(scope: string, feedback: CopyFeedback | null): CopyFeedback | null {
  return feedback?.scope === scope ? feedback : null;
}

export function useCopyFeedback(scope: string, locale: 'ko' | 'en' = 'ko') {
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
    const ok = await copyOutcome(text);
    if (current === attempt.current) setFeedback({ scope, id, ok });
  }

  return {
    copy,
    copiedKey: feedback?.ok ? feedback.id : null,
    copyLabel: (id: string, fallback: string) => feedback?.id === id ? copyLabelText(feedback.ok, locale) : fallback,
  };
}
