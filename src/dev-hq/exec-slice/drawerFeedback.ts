import { useEffect, useRef, useState } from 'react';

export function currentPublicStatus<T extends { tenantId: string }>(tenantId: string, status: T | null): T | null {
  return status?.tenantId === tenantId ? status : null;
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

export function useCopyFeedback() {
  const attempt = useRef(0);
  const [feedback, setFeedback] = useState<{ id: string; label: string } | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy(id: string, text: string) {
    const current = ++attempt.current;
    setFeedback(null);
    const label = await copyFeedback(text);
    if (current === attempt.current) setFeedback({ id, label });
  }

  return {
    copy,
    copiedKey: feedback?.label === COPIED ? feedback.id : null,
    copyLabel: (id: string, fallback: string) => feedback?.id === id ? feedback.label : fallback,
  };
}
