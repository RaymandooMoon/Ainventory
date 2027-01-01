import { useEffect, useRef, useState } from 'react';
import {
  createReadLinkCopyController,
  readLinkDefaultLabel,
  type ReadLinkCopyController,
} from './readLinkCopy.ts';

interface OfficeReadLinkButtonProps {
  readonly tenantId: string;
  readonly isNoir: boolean;
  readonly locale?: 'ko' | 'en';
}

/** Copies the view-only share link for the locked office (chairman session only). */
export function OfficeReadLinkButton({ tenantId, isNoir, locale = 'ko' }: OfficeReadLinkButtonProps) {
  const en = locale === 'en';
  const [label, setLabel] = useState<string>(() => readLinkDefaultLabel(locale));
  const controllerRef = useRef<ReadLinkCopyController | null>(null);

  useEffect(() => {
    const controller = createReadLinkCopyController({ onLabel: setLabel, locale });
    controllerRef.current = controller;
    setLabel(readLinkDefaultLabel(locale));
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [tenantId, locale]);

  return (
    <button
      type="button"
      data-testid="slice-read-link-btn"
      title={
        en
          ? 'Copy a view-only link with token (private chat stays closed)'
          : '토큰이 들어간 보기 전용 링크를 복사합니다 (비공개 대화방은 열리지 않음)'
      }
      onClick={() => void controllerRef.current?.copy(tenantId)}
      style={{
        padding: '5px 10px',
        borderRadius: 999,
        background: 'transparent',
        border: `1px solid ${isNoir ? 'rgba(245,245,247,0.35)' : 'rgba(24,24,27,0.25)'}`,
        color: 'inherit',
        fontSize: 11,
        fontWeight: 700,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}
