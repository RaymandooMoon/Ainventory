/// <reference types="vite/client" />

declare global {
  interface ImportMetaEnv {
    readonly VITE_API_BASE_URL?: string;
    readonly VITE_STATIC_STANDALONE?: string;
    readonly VITE_ALLOW_DEV_OTP_PREVIEW?: string;
    readonly VITE_BG_REMOVAL_API_URL?: string;
    readonly VITE_BG_REMOVAL_API_KEY?: string;
    readonly VITE_VTON_API_URL?: string;
    readonly VITE_GOOGLE_CLIENT_ID?: string;
    readonly VITE_APPLE_CLIENT_ID?: string;
  }

  interface Window {
    /** Google Maps JS API auth-failure hook (quota / key errors). */
    gm_authFailure?: () => void;
    /** Set by the marketing-site live embed while the app iframe is on screen. */
    __AINVTRY_EMBED_VISIBLE__?: boolean;
    /** E2E hook that pins the studio clock to a given hour. */
    __AINVENTORY_HOUR_OVERRIDE__?: number;
    /** Injected by the Capacitor native shell; absent on the web. */
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential: string; select_by?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            ux_mode?: 'popup' | 'redirect';
            use_fedcm_for_prompt?: boolean;
          }) => void;
          prompt: (notification?: (notification: {
            isNotDisplayed: () => boolean;
            isSkippedMoment: () => boolean;
            isDismissedMoment: () => boolean;
            getNotDisplayedReason: () => string;
            getSkippedReason: () => string;
            getDismissedReason: () => string;
          }) => void) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              type?: 'standard' | 'icon';
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              logo_alignment?: 'left' | 'center';
              width?: number | string;
              locale?: string;
            }
          ) => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}

declare module 'react' {
  interface CSSProperties {
    /** CSS custom properties (`--bento-idx`, `--sheet-drag-expand`, ...) in inline styles. */
    [customProperty: `--${string}`]: string | number | undefined;
  }
}

export {};
