import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';
import { resolveApiRuntimeConfig } from '../utils/apiRuntimeConfig.ts';

export type RecoveryLang = 'ko' | 'en';
export type RecoveryTheme = 'light' | 'dark';
export type CrashReportStatus = 'idle' | 'sending' | 'sent' | 'failed';

export interface AppErrorBoundaryProps {
  readonly children: ReactNode;
  readonly onReset?: () => void;
  readonly compact?: boolean;
}

const MODULE_LOAD_ERROR_PATTERN =
  /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|loading (?:css )?chunk \S+ failed/i;

export function isModuleLoadError(error: Error | null): boolean {
  if (!error) return false;
  const name = String(error.name || '');
  const message = String(error.message || '');
  return name === 'ChunkLoadError' || MODULE_LOAD_ERROR_PATTERN.test(message);
}

interface AppErrorBoundaryState {
  readonly hasError: boolean;
  readonly error: Error | null;
  readonly componentStack: string;
  readonly crashCount: number;
  readonly reportStatus: CrashReportStatus;
}

function resolveRecoveryLang(): RecoveryLang {
  try {
    if (typeof localStorage !== 'undefined') {
      const v1 = localStorage.getItem('ainventory_lang_v1');
      if (v1 === 'en' || v1 === 'ko') return v1;
      const legacy = localStorage.getItem('ainventory_lang');
      if (legacy === 'en' || legacy === 'ko') return legacy;
    }
  } catch {
    // Ignore storage read failures in restricted or crashed sessions
  }

  try {
    if (typeof document !== 'undefined') {
      const docLang = document.documentElement?.getAttribute('lang');
      if (docLang && docLang.toLowerCase().startsWith('en')) return 'en';
    }
  } catch {
    // Ignore DOM read failures
  }

  return 'ko';
}

function resolveRecoveryTheme(): RecoveryTheme {
  try {
    if (typeof document !== 'undefined') {
      const attr = document.documentElement?.getAttribute('data-theme');
      if (attr === 'dark' || attr === 'light') return attr;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    }
  } catch {
    // Ignore DOM/media query failures
  }
  return 'light';
}

function resolveFeedbackEndpoint(): string {
  try {
    const cfg = resolveApiRuntimeConfig(import.meta.env);
    const base = String(cfg.apiBaseUrl || '/api').replace(/\/+$/, '');
    return `${base}/cbt/feedback`;
  } catch {
    return '/api/cbt/feedback';
  }
}

function buildCrashReportPayload(
  error: Error | null,
  componentStack: string,
  lang: RecoveryLang
): Record<string, unknown> {
  const rawMessage = String(error?.message || 'Unexpected render error').trim() || 'Unexpected render error';
  const stack = String(error?.stack || '').trim();
  const cleanComponentStack = String(componentStack || '').trim();
  const route =
    typeof window !== 'undefined' && window.location
      ? `${window.location.pathname || ''}${window.location.search || ''}`
      : '';
  const viewport =
    typeof window !== 'undefined' && window.innerWidth && window.innerHeight
      ? `${window.innerWidth}x${window.innerHeight}`
      : '';
  const userAgent = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
  const fullMessage = [rawMessage, stack].filter(Boolean).join('\n\n').slice(0, 1800);

  return {
    category: 'crash',
    severity: 'p0_crash',
    message: fullMessage,
    stack: stack.slice(0, 3000),
    componentStack: cleanComponentStack.slice(0, 1500),
    route: route.slice(0, 300),
    viewport,
    deviceInfo: userAgent.slice(0, 300),
    diagnostics: {
      errorName: String(error?.name || 'Error'),
      errorMessage: rawMessage.slice(0, 500),
      stack: stack.slice(0, 3000),
      componentStack: cleanComponentStack.slice(0, 1500),
      lang,
      source: 'AppErrorBoundary',
    },
  };
}

export default class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: '',
    crashCount: 0,
    reportStatus: 'idle',
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      error,
      reportStatus: 'idle',
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState((prev) => ({
      error: prev.error || error,
      componentStack: String(info?.componentStack || ''),
      crashCount: prev.crashCount + 1,
    }));
  }

  private handleRetry = (): void => {
    const isChunkError = isModuleLoadError(this.state.error);
    const shouldHardReload = isChunkError || (this.state.crashCount >= 2 && !this.props.onReset);
    if (
      shouldHardReload &&
      typeof window !== 'undefined' &&
      typeof window.location?.reload === 'function'
    ) {
      window.location.reload();
      return;
    }
    try {
      this.props.onReset?.();
    } catch {
      // Ignore callback error and still attempt recovery
    }
    this.setState({
      hasError: false,
      error: null,
      componentStack: '',
      reportStatus: 'idle',
    });
  };

  private handleReportCrash = async (): Promise<void> => {
    if (this.state.reportStatus === 'sending' || this.state.reportStatus === 'sent') {
      return;
    }
    this.setState({ reportStatus: 'sending' });

    const lang = resolveRecoveryLang();
    const endpoint = resolveFeedbackEndpoint();
    const payload = buildCrashReportPayload(
      this.state.error,
      this.state.componentStack,
      lang
    );

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    try {
      if (typeof localStorage !== 'undefined') {
        const token = localStorage.getItem('ainventory_auth_token');
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }
    } catch {
      // Ignore token storage read failures
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        this.setState({ reportStatus: 'failed' });
        return;
      }
      this.setState({ reportStatus: 'sent' });
    } catch {
      this.setState({ reportStatus: 'failed' });
    }
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const lang = resolveRecoveryLang();
    const theme = resolveRecoveryTheme();
    const isEn = lang === 'en';
    const isDark = theme === 'dark';
    const isChunkError = isModuleLoadError(this.state.error);

    const palette = isDark
      ? {
          bg: '#000000',
          surface: '#121214',
          surfaceSubtle: '#1c1c1e',
          border: 'rgba(255, 255, 255, 0.14)',
          inkPrimary: '#f5f5f7',
          inkSecondary: '#aeaeb2',
          primaryBg: '#f5f5f7',
          primaryFg: '#000000',
        }
      : {
          bg: '#ffffff',
          surface: '#f5f5f7',
          surfaceSubtle: '#ececef',
          border: 'rgba(29, 29, 31, 0.12)',
          inkPrimary: '#1d1d1f',
          inkSecondary: '#58585d',
          primaryBg: '#1d1d1f',
          primaryFg: '#ffffff',
        };

    const containerStyle: CSSProperties = {
      minHeight: this.props.compact ? '60dvh' : '100dvh',
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: this.props.compact ? '16px' : '24px',
      boxSizing: 'border-box',
      backgroundColor: palette.bg,
      color: palette.inkPrimary,
      fontFamily:
        "'Pretendard Variable', 'Pretendard', 'Inter', -apple-system, BlinkMacSystemFont, system-ui, sans-serif",
      fontVariantNumeric: 'tabular-nums',
    };

    const cardStyle: CSSProperties = {
      width: '100%',
      maxWidth: '400px',
      padding: '32px 24px',
      borderRadius: '24px',
      backgroundColor: palette.surface,
      border: `1px solid ${palette.border}`,
      display: 'flex',
      flexDirection: 'column',
      gap: '16px',
      boxSizing: 'border-box',
    };

    const markStyle: CSSProperties = {
      width: '40px',
      height: '40px',
      borderRadius: '12px',
      backgroundColor: palette.primaryBg,
      color: palette.primaryFg,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '18px',
      fontWeight: 700,
      letterSpacing: '-0.02em',
    };

    const titleStyle: CSSProperties = {
      margin: 0,
      fontSize: '20px',
      fontWeight: 700,
      lineHeight: 1.35,
      letterSpacing: '-0.02em',
      wordBreak: 'keep-all',
    };

    const descStyle: CSSProperties = {
      margin: 0,
      fontSize: '14px',
      lineHeight: 1.55,
      color: palette.inkSecondary,
      wordBreak: 'keep-all',
    };

    const actionsStyle: CSSProperties = {
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      marginTop: '8px',
    };

    const primaryBtnStyle: CSSProperties = {
      width: '100%',
      minHeight: '48px',
      padding: '0 16px',
      borderRadius: '14px',
      border: 'none',
      backgroundColor: palette.primaryBg,
      color: palette.primaryFg,
      fontFamily: 'inherit',
      fontSize: '15px',
      fontWeight: 600,
      cursor: 'pointer',
    };

    const secondaryBtnStyle: CSSProperties = {
      width: '100%',
      minHeight: '48px',
      padding: '0 16px',
      borderRadius: '14px',
      border: `1px solid ${palette.border}`,
      backgroundColor: palette.surfaceSubtle,
      color: palette.inkPrimary,
      fontFamily: 'inherit',
      fontSize: '14px',
      fontWeight: 600,
      cursor: this.state.reportStatus === 'sending' || this.state.reportStatus === 'sent'
        ? 'default'
        : 'pointer',
      opacity: this.state.reportStatus === 'sending' ? 0.68 : 1,
    };

    const statusStyle: CSSProperties = {
      margin: 0,
      padding: '12px 14px',
      borderRadius: '12px',
      border: `1px solid ${palette.border}`,
      backgroundColor: palette.bg,
      color: palette.inkPrimary,
      fontSize: '13px',
      lineHeight: 1.5,
      wordBreak: 'keep-all',
    };

    return (
      <div
        role="alert"
        aria-live="assertive"
        data-app-error-boundary="true"
        data-theme={theme}
        style={containerStyle}
      >
        <section style={cardStyle}>
          <div style={markStyle} aria-hidden="true">
            i
          </div>
          <h1 style={titleStyle}>
            {isChunkError
              ? isEn
                ? 'Screen update required'
                : '화면을 새로 불러와야 해요'
              : isEn
                ? 'Something went wrong loading this screen'
                : '잠시 화면을 불러오지 못했어요'}
          </h1>
          <p style={descStyle}>
            {isChunkError
              ? isEn
                ? 'A newer version was deployed or the connection was briefly interrupted. Reloading restores the latest screen.'
                : '새 버전이 적용되었거나 네트워크 연결이 잠시 끊겼어요. 새로고침하면 최신 화면으로 이어집니다.'
              : isEn
                ? 'Trying again usually fixes this right away. If it keeps happening, send us the details below.'
                : '다시 시도하면 대부분 바로 돌아와요. 같은 문제가 계속되면 아래 버튼으로 알려주세요.'}
          </p>

          {this.state.reportStatus === 'sent' && (
            <p role="status" data-crash-report-status="sent" style={statusStyle}>
              {isEn
                ? 'Sent the error report. We will look into it quickly.'
                : '오류 내용을 전달했어요. 빠르게 확인할게요.'}
            </p>
          )}

          {this.state.reportStatus === 'failed' && (
            <p role="status" data-crash-report-status="failed" style={statusStyle}>
              {isEn
                ? 'Could not send the report right now. Check your connection and try again.'
                : '오류 내용을 보내지 못했어요. 네트워크를 확인한 뒤 다시 눌러주세요.'}
            </p>
          )}

          <div style={actionsStyle}>
            <button
              type="button"
              data-error-boundary-retry="true"
              style={primaryBtnStyle}
              onClick={this.handleRetry}
            >
              {isChunkError
                ? isEn
                  ? 'Reload page'
                  : '새로고침하기'
                : isEn
                  ? 'Try again'
                  : '다시 시도'}
            </button>
            <button
              type="button"
              data-error-boundary-report="true"
              style={secondaryBtnStyle}
              disabled={this.state.reportStatus === 'sending' || this.state.reportStatus === 'sent'}
              onClick={() => {
                void this.handleReportCrash();
              }}
            >
              {this.state.reportStatus === 'sending'
                ? isEn
                  ? 'Sending report...'
                  : '오류 내용 보내는 중...'
                : this.state.reportStatus === 'sent'
                  ? isEn
                    ? 'Report sent'
                    : '제보 완료'
                  : isEn
                    ? 'Report this error'
                    : '이 오류 바로 제보하기'}
            </button>
          </div>
        </section>
      </div>
    );
  }
}
