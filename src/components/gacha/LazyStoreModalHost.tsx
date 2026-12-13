import {
  Component,
  Suspense,
  useState,
  type CSSProperties,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';
import { tx } from '../../utils/i18n.ts';
import { createLazyStoreModal, type StoreModalProps } from './storeModalLoader.ts';

const BACKDROP_STYLE: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 9990,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '20px',
  background: 'rgba(10, 10, 12, 0.56)',
  backdropFilter: 'blur(8px)',
  WebkitBackdropFilter: 'blur(8px)',
};

const DIALOG_STYLE: CSSProperties = {
  width: '100%',
  maxWidth: '340px',
  borderRadius: '18px',
  padding: '20px',
  background: 'var(--bg-surface, #161618)',
  color: 'var(--ink-primary, #f5f5f7)',
  border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.12))',
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
};

interface StoreBoundaryProps {
  lang: string;
  open: boolean;
  onClose?: () => void;
  onRetry: () => void;
  children: ReactNode;
}

interface StoreBoundaryState {
  failed: boolean;
}

class StoreModalErrorBoundary extends Component<StoreBoundaryProps, StoreBoundaryState> {
  state: StoreBoundaryState = { failed: false };

  static getDerivedStateFromError(): StoreBoundaryState {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!this.props.open) return null;
    const { lang, onClose, onRetry } = this.props;
    return (
      <div style={BACKDROP_STYLE} role="dialog" aria-modal="true" data-store-load-error="true">
        <div style={DIALOG_STYLE}>
          <strong style={{ fontSize: '16px' }}>
            {tx(lang, '배경 스토어를 불러오지 못했습니다', 'Could not load Backdrop Store')}
          </strong>
          <p style={{ margin: 0, fontSize: '13px', opacity: 0.78, lineHeight: 1.5 }}>
            {tx(
              lang,
              '네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
              'Check your connection and try again.'
            )}
          </p>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1, minHeight: '44px' }}
              onClick={onRetry}
            >
              {tx(lang, '다시 시도', 'Try Again')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1, minHeight: '44px' }}
              onClick={() => onClose?.()}
            >
              {tx(lang, '닫기', 'Close')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export type LazyStoreModalHostProps = StoreModalProps;

/**
 * Keeps `StoreModal` (and its 3D gacha chunks) completely off the initial `Outfits` bundle
 * until the user opens the store for the first time, then preserves mount state across
 * subsequent open/close cycles so `lastOutcome` and `inventoryFilter` stay intact.
 */
export default function LazyStoreModalHost(props: LazyStoreModalHostProps) {
  const {
    open,
    onClose,
    lang = 'ko',
    economyState,
    onPerformDraw,
    onPerformMultiDraw,
    onConsumePrism,
    onSelectBackground,
    onGoCalendar,
  } = props;
  const [hasOpened, setHasOpened] = useState(open);
  const [retryKey, setRetryKey] = useState(0);
  const [LazyStoreModal, setLazyStoreModal] = useState<
    LazyExoticComponent<ComponentType<StoreModalProps>>
  >(() => createLazyStoreModal());

  if (open && !hasOpened) {
    setHasOpened(true);
  }

  if (!hasOpened && !open) {
    return null;
  }

  const handleRetry = () => {
    setLazyStoreModal(() => createLazyStoreModal());
    setRetryKey((k) => k + 1);
  };

  return (
    <StoreModalErrorBoundary
      key={retryKey}
      lang={lang}
      open={open}
      onClose={onClose}
      onRetry={handleRetry}
    >
      <Suspense
        fallback={
          open ? (
            <div
              style={BACKDROP_STYLE}
              role="status"
              aria-live="polite"
              aria-label={tx(lang, '배경 스토어를 여는 중입니다', 'Opening Backdrop Store')}
              data-store-loading="true"
            >
              <div style={{ ...DIALOG_STYLE, maxWidth: '260px', textAlign: 'center' }}>
                <strong style={{ fontSize: '14px', fontWeight: 600 }}>
                  {tx(lang, '배경 스토어를 여는 중입니다', 'Opening Backdrop Store')}
                </strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ minHeight: '44px' }}
                  onClick={() => onClose?.()}
                >
                  {tx(lang, '닫기', 'Close')}
                </button>
              </div>
            </div>
          ) : null
        }
      >
        <LazyStoreModal
          open={open}
          onClose={onClose}
          lang={lang}
          economyState={economyState}
          onPerformDraw={onPerformDraw}
          onPerformMultiDraw={onPerformMultiDraw}
          onConsumePrism={onConsumePrism}
          onSelectBackground={onSelectBackground}
          onGoCalendar={onGoCalendar}
        />
      </Suspense>
    </StoreModalErrorBoundary>
  );
}
