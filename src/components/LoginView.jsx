import { Suspense, lazy, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Mail,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
} from 'lucide-react';
import { BODY_LIMITS } from '../shared/bodyLimits.js';
import { CARBON_DOM_CONTRACT } from '../contracts/carbonDesignContract.ts';
import {
  apiFetch,
  getConfiguredApiBaseUrl,
  isLiveAppEmbedSession,
  prefetchSampleGarments,
  setSampleDemoMode,
  setStoredToken,
} from '../utils/api.ts';
import {
  buildExternalBrowserUrl,
  buildGoogleOAuthStartUrl,
  buildInviteRoutePath,
  detectInAppBrowser,
  formatOAuthErrorMessage,
  isMountedUnderAppRoute,
  resolveSampleLink,
} from '../utils/appRouter.ts';
import { isWebDeletionPath, WEB_DELETION_PATH } from '../shared/accountDeletionPath.js';
import { localizeApiMessage, tr } from '../utils/i18n.ts';
import { openExternalOAuthUrl, triggerHaptic } from '../utils/nativeBridge.ts';
import { scheduleAfterFirstPaint, scheduleIdleTask } from '../utils/resourcePriority.ts';
import AccountEmailConflictModal from './auth/AccountEmailConflictModal.tsx';
import AuthFieldInput from './auth/AuthFieldInput.tsx';
import StartLogo from './auth/StartLogo.tsx';
import { createLogoWaveLink } from './auth/logoWaveLink.ts';
import GoogleSignInButton from './auth/GoogleSignInButton.tsx';
import GoogleSignInFallbackModal from './auth/GoogleSignInFallbackModal.tsx';
import { normalizeLoginThreeVariant } from './auth/loginThreeVariants.ts';
import { LegalDisclosureModal } from './common/AppUI.jsx';
import {
  getGoogleClientId,
  isGoogleSignInConfigured,
  requestGoogleIdToken,
} from '../services/googleIdentity.ts';
import { resolveInitialAuthStage } from '../utils/authStage.ts';
import { capturePendingLogoFlight } from '../utils/logoTransition.ts';
import './auth/loginAtelier.css';

const LoginBackdropCanvas = lazy(() => import('./auth/LoginBackdropCanvas.tsx'));

const EMBED_SITE_DEMO_FALLBACK_USER = {
  id: 9001,
  username: 'site_demo',
  displayName: 'iNVTRY Site Demo',
  email: 'demo@ainvtry.com',
  role: 'site_demo',
  isSiteDemo: true,
  isOfflineFallback: true,
  permissions: [
    'closet:read_sample',
    'outfit:read',
    'calendar:read',
    'packing:read',
    'stats:read',
    'profile:read',
    'vton:preview',
    'menu:outfits',
    'menu:closet',
    'menu:calendar',
    'menu:stats',
    'menu:profile',
    'btn:outfits:stage_bg',
    'btn:outfits:weather_scenario',
    'btn:stats:detail',
  ],
  adminContactEmail: 'raymond@ainvtry.com',
  defaultCloset: 'sample',
  closetName: 'SITE DEMO CLOSET',
  ageGroup: '20s',
  age: 23,
  gender: 'female',
  heightCm: 170,
  weightKg: 52,
  personalColor: 'winter_cool',
  skinToneHex: '#F2DFD3',
  profileCompleted: true,
  handedness: 'right',
  dominantHand: 'right',
};

const DEMO_LOGIN_HARD_TIMEOUT_MS = 2500;
const GOOGLE_SIGN_IN_BTN_ID = 'google-sign-in-btn';

/**
 * Investor-Grade Adaptive Login & Kinetic AI Wardrobe Atelier Entry Screen
 * - Pure TypeScript HTML5 Canvas 2D Silk/Cashmere Aurora + Adaptive 3D Parallax Curation Cards
 * - Centered Single-Column Adaptive Frosted-Glass Monolith (360px Mobile -> 4K Desktop)
 * - 2-Way High-Contrast Segmented Control (Sign In | Sign Up)
 * - 48x48px Touch Targets, Instant Clear (X) + Password Visibility Toggles, 3-State Exception UX
 */
export default function LoginView({
  onLoginSuccess,
  onEnterSampleDemo,
  lang = 'ko',
  onChangeLang,
  effectiveTheme = 'light',
  onToggleTheme,
  portalPhase = 'idle',
  onPortalTargetResolved,
  initialAuthError = '',
  initialAuthMode = 'login',
  pendingInviteToken = '',
}) {
  const isEn = lang === 'en';
  const isLocalHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const isDev = Boolean(import.meta.env.DEV) || isLocalHost;
  const hasAppleClientId = Boolean(import.meta.env.VITE_APPLE_CLIENT_ID);

  const [authStage, setAuthStage] = useState(() =>
    initialAuthError || pendingInviteToken
      ? 'auth'
      : resolveInitialAuthStage(typeof window !== 'undefined' ? window.location.search : '')
  ); // 'intro' | 'auth'
  const [loginMotionVariant, setLoginMotionVariant] = useState(() => {
    if (typeof window === 'undefined') return 'luxury';
    const params = new URLSearchParams(window.location.search);
    return normalizeLoginThreeVariant(params.get('login_motion'));
  });
  const [variantChangeOrigin, setVariantChangeOrigin] = useState(null);
  const [authMode, setAuthMode] = useState(() =>
    initialAuthMode === 'register' ? 'register' : 'login'
  ); // 'login' | 'register'

  useEffect(() => {
    if (pendingInviteToken) {
      setAuthStage('auth');
      setAuthMode(initialAuthMode === 'register' ? 'register' : 'login');
    }
  }, [pendingInviteToken, initialAuthMode]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Inline Forgot Password flow state (Email Login mode)
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetCodeSent, setResetCodeSent] = useState(false);
  const [resetCooldownSec, setResetCooldownSec] = useState(0);
  const [resetDevPreviewCode, setResetDevPreviewCode] = useState('');
  const [resetInfoMessage, setResetInfoMessage] = useState('');
  const [resetSuccessMessage, setResetSuccessMessage] = useState('');

  // Conditional CBT Invite Gate state (fetched fail-safe from GET /api/cbt/gate-status)
  const [cbtGateStatus, setCbtGateStatus] = useState({ gateEnabled: false, required: false });
  const [cbtInviteCode, setCbtInviteCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const params = new URLSearchParams(window.location.search);
      return String(params.get('inviteCode') || params.get('cbt_code') || '').trim();
    } catch {
      return '';
    }
  });

  // Sign-Up & Email OTP States (synced with anthropometric 2D/VTON avatar profile)
  const [regEmail, setRegEmail] = useState('');
  const [regDisplayName, setRegDisplayName] = useState('');
  const [regClosetName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regGender, setRegGender] = useState(null);
  const [regHeightCm, setRegHeightCm] = useState('');
  const [regWeightKg, setRegWeightKg] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [devPreviewCode, setDevPreviewCode] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);

  // Exception UX States: Loading Action, Inline Validation Errors, Server Alert & Micro-Shake
  const [loadingAction, setLoadingAction] = useState(null); // 'login' | 'google' | 'apple' | 'otp-send' | 'otp-verify' | 'register' | 'reset-request' | 'reset-confirm' | 'sample' | 'onboarding' | null
  const [error, setError] = useState(() =>
    initialAuthError ? formatOAuthErrorMessage(initialAuthError, lang) : ''
  );
  const [lastAttempt, setLastAttempt] = useState(null); // 'login' | 'google' | 'apple' | 'otp-send' | 'otp-verify' | 'register' | 'reset-request' | 'reset-confirm' | null
  const [fieldErrors, setFieldErrors] = useState({});
  const [isShaking, setIsShaking] = useState(false);
  const [legalModalDoc, setLegalModalDoc] = useState(null); // null | 'privacy' | 'terms'
  const [googleFallbackOpen, setGoogleFallbackOpen] = useState(false);
  const [emailConflictOpen, setEmailConflictOpen] = useState(
    () => String(initialAuthError || '').toLowerCase() === 'account_email_conflict'
  );
  const [serverAuthConfig, setServerAuthConfig] = useState(null);
  // Production shows Apple sign-in when either the build carries VITE_APPLE_CLIENT_ID or the
  // API reports APPLE_CLIENT_ID (Cloud Run secret), so the Services ID only has to live in one place.
  const showAppleSignIn = !(
    import.meta.env.PROD &&
    !import.meta.env.VITE_APPLE_CLIENT_ID &&
    !serverAuthConfig?.appleClientId
  );
  const appleClientIdAvailable = hasAppleClientId || Boolean(serverAuthConfig?.appleClientId);
  const browserDeletion = typeof window !== 'undefined' && isWebDeletionPath(window.location.pathname);
  const deletionLine = browserDeletion ? (
    <p className="atelier-web-deletion-line">
      {isEn ? 'Sign in to open account deletion.' : '로그인하면 계정 삭제 화면이 열립니다.'}
    </p>
  ) : null;
  const [inAppBrowser] = useState(() => detectInAppBrowser());
  const [copiedInAppUrl, setCopiedInAppUrl] = useState(false);
  const copyResetTimerRef = useRef(null);

  const usernameRef = useRef(null);
  const passwordRef = useRef(null);
  const resetEmailRef = useRef(null);
  const resetCodeRef = useRef(null);
  const resetPasswordRef = useRef(null);
  const regEmailRef = useRef(null);
  const regOtpRef = useRef(null);
  const regPasswordRef = useRef(null);
  const cbtInviteCodeRef = useRef(null);
  const shakeTimerRef = useRef(null);
  const brandLogoRef = useRef(null);
  const [logoWaveLink] = useState(createLogoWaveLink);
  const authRootRef = useRef(null);
  const uiAlphaRef = useRef(0.5);

  const loading = Boolean(loadingAction);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/auth/config', { timeoutMs: 3500 })
      .then((cfg) => {
        if (!cancelled && cfg && typeof cfg === 'object') {
          setServerAuthConfig(cfg);
        }
      })
      .catch(() => {});
    apiFetch('/cbt/gate-status', { timeoutMs: 3500 })
      .then((res) => {
        if (!cancelled && res && typeof res === 'object') {
          const gateEnabled = Boolean(res.gateEnabled ?? res.enabled ?? false);
          const required = Boolean(res.required ?? gateEnabled);
          setCbtGateStatus({ gateEnabled, required });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCbtGateStatus({ gateEnabled: false, required: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const triggerValidationShake = () => {
    triggerHaptic('light');
    setIsShaking(false);
    if (shakeTimerRef.current) {
      clearTimeout(shakeTimerRef.current);
    }
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        setIsShaking(true);
        shakeTimerRef.current = setTimeout(() => setIsShaking(false), 400);
      });
    } else {
      setIsShaking(true);
      shakeTimerRef.current = setTimeout(() => setIsShaking(false), 400);
    }
  };

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current) {
        clearTimeout(shakeTimerRef.current);
      }
      if (copyResetTimerRef.current) {
        clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const isPortalExiting = portalPhase !== 'idle';

  // Global scroll-anywhere opacity gesture:
  // Default 50% (0.50). Scroll/swipe UP -> more transparent (down to 10%), Scroll/swipe DOWN -> more opaque (up to 96%).
  useEffect(() => {
    if (typeof window === 'undefined' || isPortalExiting) return undefined;
    const rootEl = authRootRef.current;
    if (!rootEl) return undefined;

    const applyAlpha = (next) => {
      const clamped = Math.max(0.1, Math.min(0.96, next));
      uiAlphaRef.current = clamped;
      rootEl.style.setProperty('--atelier-ui-alpha', clamped.toFixed(3));
    };

    applyAlpha(uiAlphaRef.current);

    let touchStartY = null;
    let touchLastY = null;

    const onWheel = (e) => {
      if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return;
      // deltaY < 0 (scroll up) -> more transparent; deltaY > 0 (scroll down) -> more opaque
      const step = (e.deltaY / 420) * 0.45;
      applyAlpha(uiAlphaRef.current + step);
    };

    const onTouchStart = (e) => {
      const targetTag = e.target?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') {
        touchStartY = null;
        touchLastY = null;
        return;
      }
      const t = e.touches?.[0];
      if (!t) return;
      touchStartY = t.clientY;
      touchLastY = t.clientY;
    };

    const onTouchMove = (e) => {
      if (touchLastY === null || touchStartY === null) return;
      const t = e.touches?.[0];
      if (!t) return;
      const dy = t.clientY - touchLastY;
      touchLastY = t.clientY;
      if (Math.abs(dy) < 0.5) return;
      // Swipe finger UP (dy < 0) -> more transparent; Swipe finger DOWN (dy > 0) -> more opaque
      const step = (dy / 300) * 0.52;
      applyAlpha(uiAlphaRef.current + step);
    };

    const onTouchEnd = () => {
      touchStartY = null;
      touchLastY = null;
    };

    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isPortalExiting]);

  // Choreographed Login Portal Flight: dissolve UI except logo, then glide logo to exact App Header position
  useLayoutEffect(() => {
    if (!isPortalExiting || typeof window === 'undefined') return undefined;
    const logoEl = brandLogoRef.current;
    if (!logoEl) return undefined;

    const srcRect = logoEl.getBoundingClientRect();
    const vw = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    const srcCx = srcRect.left + srcRect.width * 0.5;
    const srcCy = srcRect.top + srcRect.height * 0.5;

    let cancelled = false;
    let pollFrames = 0;
    let rafId = 0;
    let activeAnim = null;

    const findHeaderLogoRect = () => {
      const targetEl =
        document.querySelector('.hig-native-shell [data-header-brand-btn="true"] .hig-shell-brand-logo') ||
        document.querySelector('.hig-native-shell [data-header-brand-btn="true"]');
      if (!targetEl) return null;
      const r = targetEl.getBoundingClientRect();
      if (r.width > 12 && r.height > 10 && r.top >= 0 && r.top < vh * 0.4) {
        return r;
      }
      return null;
    };

    const launchFlight = (targetRect) => {
      if (cancelled) return;
      const isCompactMobile = vw <= 560;
      const fallbackW = isCompactMobile ? 108 : 142;
      const fallbackH = fallbackW * (394 / 1120);
      const targetCx = targetRect ? targetRect.left + targetRect.width * 0.5 : vw * 0.5;
      const targetCy = targetRect ? targetRect.top + targetRect.height * 0.5 : isCompactMobile ? 42 : 44;
      const targetH = targetRect ? targetRect.height : fallbackH;
      const targetW = targetRect ? targetRect.width : fallbackW;

      onPortalTargetResolved?.({
        x: Math.round(targetCx),
        y: Math.round(targetCy),
      });

      const dx = targetCx - srcCx;
      const dy = targetCy - srcCy;
      const scaleW = srcRect.width > 0 ? targetW / srcRect.width : 0.42;
      const scaleH = srcRect.height > 0 ? targetH / srcRect.height : 0.42;
      const uniformScale = Math.max(0.22, Math.min(1.0, Math.min(scaleW, scaleH)));

      if (typeof logoEl.animate === 'function') {
        activeAnim = logoEl.animate(
          [
            {
              transform: 'translate3d(0px, 0px, 0) scale(1)',
            },
            {
              transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${uniformScale.toFixed(4)})`,
            },
          ],
          {
            duration: 740,
            delay: 140,
            easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
            fill: 'forwards',
          }
        );
      }
    };

    const pollForTarget = () => {
      if (cancelled) return;
      const found = findHeaderLogoRect();
      pollFrames += 1;
      if (found || pollFrames >= 32) {
        launchFlight(found);
        return;
      }
      rafId = window.requestAnimationFrame(pollForTarget);
    };

    rafId = window.requestAnimationFrame(pollForTarget);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (activeAnim) activeAnim.cancel();
    };
  }, [isPortalExiting, onPortalTargetResolved]);

  useEffect(() => {
    if (cooldownSec <= 0) return undefined;
    const timer = setInterval(() => {
      setCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  useEffect(() => {
    if (resetCooldownSec <= 0) return undefined;
    const timer = setInterval(() => {
      setResetCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resetCooldownSec]);

  const clearFieldError = (key) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSelectSignupGender = (nextGender) => {
    const g = nextGender === 'female' ? 'female' : nextGender === 'male' ? 'male' : null;
    const resolved = regGender === g ? null : g;
    setRegGender(resolved);
  };

  const executeLogin = async () => {
    if (loading) return;
    setError('');
    const nextFieldErrors = {};
    if (!username.trim()) {
      nextFieldErrors.username = isEn
        ? 'Please enter your username or email.'
        : '아이디 또는 이메일을 입력해 주세요.';
    }
    if (!password) {
      nextFieldErrors.password = isEn
        ? 'Please enter your password.'
        : '비밀번호를 입력해 주세요.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      triggerValidationShake();
      if (nextFieldErrors.username) {
        usernameRef.current?.focus();
      } else {
        passwordRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setLastAttempt('login');
    setLoadingAction('login');
    try {
      const askedAt = Date.now();
      const data = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setStoredToken(data.token);
      triggerHaptic('light');
      capturePendingLogoFlight(brandLogoRef.current);
      onLoginSuccess(data.user, null, {
        askedAt,
        sessionRef: typeof data?.sessionRef === 'string' ? data.sessionRef : null,
      });
    } catch (err) {
      const msg = localizeApiMessage(err.message, lang);
      const errCode = String(err?.data?.code || err?.code || '');
      if (errCode.startsWith('CBT_INVITE_')) {
        setFieldErrors({ cbtInviteCode: msg });
        cbtInviteCodeRef.current?.focus();
      } else {
        setError(msg);
      }
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const handleLoginSubmit = (e) => {
    e.preventDefault();
    executeLogin();
  };

  const isEmbedMode = isLiveAppEmbedSession();
  const [backdropReady, setBackdropReady] = useState(false);

  // Defer Three.js LoginBackdropCanvas mount until after first DOM paint (standalone only)
  useEffect(() => {
    if (isEmbedMode) return undefined;
    return scheduleAfterFirstPaint(() => {
      setBackdropReady(true);
    });
  }, [isEmbedMode]);

  // Idle-prefetch sample wardrobe & Studio chunk while Login is displayed so Demo entry has 0ms garment wait
  useEffect(() => {
    let cancelIdle = null;
    const cancelPaint = scheduleAfterFirstPaint(() => {
      cancelIdle = scheduleIdleTask(() => {
        void prefetchSampleGarments();
        void import('./OutfitStudioView.jsx').catch(() => {});
        void import('../services/vton2DService.ts')
          .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
          .catch(() => {});
      }, 450);
    });
    const handleEmbedMoodSync = (event) => {
      const nextMood = event?.detail?.mood;
      if (nextMood === 'luxury' || nextMood === 'aurora') {
        setLoginMotionVariant(nextMood);
      }
    };
    if (isEmbedMode) {
      window.addEventListener('ainvtry:embed-sync', handleEmbedMoodSync);
    }
    return () => {
      cancelPaint();
      cancelIdle?.();
      if (isEmbedMode) {
        window.removeEventListener('ainvtry:embed-sync', handleEmbedMoodSync);
      }
    };
  }, [isEmbedMode]);

  const enterSampleDemo = async (sampleLink = null) => {
    if (loading) return;
    setError('');
    setFieldErrors({});
    setLoadingAction('sample');
    triggerHaptic('light');

    // Kick off sample garment & showcase 360° model prefetch immediately alongside auth handshake
    void prefetchSampleGarments();
    void import('../services/vton2DService.ts')
      .then((m) => m.loadShowcaseDemoVtonSlices('stylized_isometric'))
      .catch(() => {});

    let deadlineId = 0;
    try {
      const data = await Promise.race([
        apiFetch('/auth/site-demo', {
          method: 'POST',
          body: JSON.stringify({ embed: isEmbedMode }),
          timeoutMs: DEMO_LOGIN_HARD_TIMEOUT_MS,
        }),
        new Promise((resolve) => {
          deadlineId = window.setTimeout(() => resolve(null), DEMO_LOGIN_HARD_TIMEOUT_MS);
        }),
      ]);
      if (deadlineId) window.clearTimeout(deadlineId);

      if (data && typeof data === 'object' && data.token && data.user) {
        setStoredToken(String(data.token));
        capturePendingLogoFlight(brandLogoRef.current);
        onLoginSuccess(data.user, sampleLink);
        return;
      }

      if (isEmbedMode) {
        setStoredToken(null);
        setSampleDemoMode(true);
        onLoginSuccess(EMBED_SITE_DEMO_FALLBACK_USER);
        return;
      }
      capturePendingLogoFlight(brandLogoRef.current);
      onEnterSampleDemo?.(sampleLink);
    } catch {
      if (deadlineId) window.clearTimeout(deadlineId);
      if (isEmbedMode) {
        setStoredToken(null);
        setSampleDemoMode(true);
        onLoginSuccess(EMBED_SITE_DEMO_FALLBACK_USER);
        return;
      }
      capturePendingLogoFlight(brandLogoRef.current);
      onEnterSampleDemo?.(sampleLink);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleEnterSampleDemo = () => enterSampleDemo();
  const enterInitialSampleDemo = useEffectEvent(enterSampleDemo);
  useEffect(() => {
    const sampleLink = resolveSampleLink(window.location);
    if (!sampleLink) return undefined;
    const timer = window.setTimeout(() => {
      void enterInitialSampleDemo(isEmbedMode ? null : sampleLink);
      const url = new URL(window.location.href);
      url.searchParams.delete('try');
      window.history.replaceState(window.history.state, '', url);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isEmbedMode]);

  // One-tap onboarding demo: a shared account reset to onboarding step 1 on every entry.
  const handleEnterOnboardingDemo = async () => {
    if (loading) return;
    setError('');
    setFieldErrors({});
    setLoadingAction('onboarding');
    triggerHaptic('light');
    try {
      const askedAt = Date.now();
      const data = await apiFetch('/auth/onboarding-demo', {
        method: 'POST',
        body: JSON.stringify({}),
        timeoutMs: DEMO_LOGIN_HARD_TIMEOUT_MS,
      });
      if (!data?.token || !data?.user) throw new Error('missing onboarding demo session');
      setStoredToken(String(data.token));
      capturePendingLogoFlight(brandLogoRef.current);
      onLoginSuccess(data.user, null, {
        askedAt,
        sessionRef: typeof data?.sessionRef === 'string' ? data.sessionRef : null,
      });
    } catch {
      setError(
        isEn
          ? "We couldn't open the onboarding demo. Please try again in a moment."
          : '온보딩 데모를 열지 못했어요. 잠시 후 다시 시도해 주세요.'
      );
    } finally {
      setLoadingAction(null);
    }
  };

  const handleGoogleSignIn = async () => {
    if (loading) return;
    setError('');
    setFieldErrors({});
    const trimmedInviteCode = cbtInviteCode.trim();

    // Production same-origin OAuth 2.0 Authorization Code + PKCE flow (Safari ITP & iOS/Android safe)
    if (
      typeof window !== 'undefined' &&
      !isLiveAppEmbedSession() &&
      serverAuthConfig?.googleOAuthCodeFlowEnabled &&
      (browserDeletion || isMountedUnderAppRoute() || !isGoogleSignInConfigured())
    ) {
      setLastAttempt('google');
      setLoadingAction('google');
      triggerHaptic('light');
      const baseStartUrl = buildGoogleOAuthStartUrl({
        returnTo: browserDeletion
          ? WEB_DELETION_PATH
          : pendingInviteToken ? buildInviteRoutePath(pendingInviteToken, '/app') : '/app',
        apiBaseUrl: getConfiguredApiBaseUrl() || '/api',
      });
      const startUrl = trimmedInviteCode
        ? `${baseStartUrl}&inviteCode=${encodeURIComponent(trimmedInviteCode)}`
        : baseStartUrl;
      try {
        const result = await openExternalOAuthUrl(startUrl);
        if (result === 'native_browser') setLoadingAction(null);
      } catch (err) {
        setLoadingAction(null);
        setError(localizeApiMessage(err?.message || String(err || ''), lang));
      }
      return;
    }

    // Resolve public client ID from either build-time VITE_GOOGLE_CLIENT_ID or runtime /api/auth/config
    const resolvedGoogleClientId =
      getGoogleClientId() ||
      (serverAuthConfig?.googleClientId ? getGoogleClientId(serverAuthConfig.googleClientId) : null);

    // If Google Client ID is not configured (e.g. GitHub Pages static demo), surface fallback modal
    if (!resolvedGoogleClientId) {
      setGoogleFallbackOpen(true);
      return;
    }

    setLastAttempt('google');
    setLoadingAction('google');
    try {
      const credential = await requestGoogleIdToken({ clientId: resolvedGoogleClientId });
      const askedAt = Date.now();
      const data = await apiFetch('/auth/google', {
        method: 'POST',
        body: JSON.stringify({
          credential,
          ...(trimmedInviteCode ? { inviteCode: trimmedInviteCode } : {}),
        }),
      });
      setStoredToken(data.token);
      triggerHaptic('light');
      capturePendingLogoFlight(brandLogoRef.current);
      onLoginSuccess(data.user, null, {
        askedAt,
        sessionRef: typeof data?.sessionRef === 'string' ? data.sessionRef : null,
      });
    } catch (err) {
      const errCode = String(err?.data?.code || err?.code || '').toUpperCase();
      if (err?.reason === 'not_configured') {
        setGoogleFallbackOpen(true);
      } else if (errCode === 'ACCOUNT_EMAIL_CONFLICT' || err?.status === 409) {
        setError(formatOAuthErrorMessage('account_email_conflict', lang));
        setEmailConflictOpen(true);
      } else if (err?.reason !== 'dismissed') {
        setError(localizeApiMessage(err.message, lang));
        triggerValidationShake();
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const externalBrowserUrl =
    !isEmbedMode && inAppBrowser.isInApp && typeof window !== 'undefined'
      ? buildExternalBrowserUrl(window.location.href)
      : null;

  const handleCopyInAppUrl = async () => {
    if (typeof window === 'undefined') return;
    const href = window.location.href;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(href);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied && typeof document !== 'undefined') {
      try {
        const area = document.createElement('textarea');
        area.value = href;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand('copy');
        document.body.removeChild(area);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      triggerHaptic('light');
      setCopiedInAppUrl(true);
      if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = setTimeout(() => setCopiedInAppUrl(false), 2400);
    }
  };

  const loadAppleSignInSdk = () =>
    new Promise((resolve, reject) => {
      if (typeof window === 'undefined') {
        reject(new Error('Browser window unavailable'));
        return;
      }
      if (window.AppleID?.auth) {
        resolve(window.AppleID.auth);
        return;
      }
      const existing = /** @type {HTMLScriptElement | null} */ (
        document.querySelector('script[data-appleid-auth-sdk="true"]')
      );
      const script = existing || document.createElement('script');
      script.addEventListener('load', () => {
        if (window.AppleID?.auth) resolve(window.AppleID.auth);
        else {
          script.remove();
          reject(new Error('Apple Auth SDK did not initialize'));
        }
      }, { once: true });
      script.addEventListener('error', () => {
        script.remove();
        reject(new Error('Failed to load Apple Auth SDK'));
      }, { once: true });
      if (existing) return;
      script.src =
        'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';
      script.async = true;
      script.defer = true;
      script.dataset.appleidAuthSdk = 'true';
      document.head.appendChild(script);
    });

  const handleAppleSignIn = async () => {
    if (loading || !showAppleSignIn) return;
    setError('');
    setFieldErrors({});
    const resolvedAppleClientId = String(
      // The API verifies the token audience against its own APPLE_CLIENT_ID, so prefer it.
      serverAuthConfig?.appleClientId || import.meta.env.VITE_APPLE_CLIENT_ID || ''
    ).trim();
    if (!isDev && !hasAppleClientId && !resolvedAppleClientId) {
      setError(
        isEn
          ? 'Apple Sign-In is not available in this build. Please sign in with Google or email.'
          : '이 빌드에서는 Apple 로그인을 사용할 수 없어요. Google이나 이메일로 로그인해 주세요.'
      );
      triggerValidationShake();
      return;
    }

    const trimmedInviteCode = cbtInviteCode.trim();
    setLastAttempt('apple');
    setLoadingAction('apple');
    try {
      let bodyPayload = null;
      if (resolvedAppleClientId) {
        const appleAuth = await loadAppleSignInSdk();
        appleAuth.init({
          clientId: resolvedAppleClientId,
          scope: 'name email',
          redirectURI: window.location.origin + (browserDeletion ? WEB_DELETION_PATH : '/app'),
          usePopup: true,
        });
        const appleRes = await appleAuth.signIn();
        const idToken = String(appleRes?.authorization?.id_token || '').trim();
        if (!idToken) {
          throw new Error(
            isEn
              ? 'Could not receive Apple identity token. Please try again.'
              : 'Apple 인증 토큰을 받지 못했습니다. 다시 시도해 주세요.'
          );
        }
        const firstName = String(appleRes?.user?.name?.firstName || '').trim();
        const lastName = String(appleRes?.user?.name?.lastName || '').trim();
        const combinedName = [lastName, firstName].filter(Boolean).join(' ').trim();
        // One-time code: the server swaps it for a refresh token so account deletion can
        // revoke Sign in with Apple (App Store 5.1.1(v)).
        const authorizationCode = String(appleRes?.authorization?.code || '').trim();
        bodyPayload = {
          id_token: idToken,
          ...(authorizationCode ? { code: authorizationCode } : {}),
          ...(combinedName ? { fullName: combinedName } : {}),
          ...(trimmedInviteCode ? { inviteCode: trimmedInviteCode } : {}),
        };
      } else {
        // Explicit localhost dev sandbox only (blocked on server in production)
        bodyPayload = {
          appleSub: 'apple_hig_member_01',
          email: 'apple.user@privaterelay.appleid.com',
          fullName: isEn ? 'Apple Member' : 'Apple 사용자',
          ...(trimmedInviteCode ? { inviteCode: trimmedInviteCode } : {}),
        };
      }

      const askedAt = Date.now();
      const data = await apiFetch('/auth/apple', {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });
      setStoredToken(data.token);
      triggerHaptic('light');
      capturePendingLogoFlight(brandLogoRef.current);
      onLoginSuccess(data.user, null, {
        askedAt,
        sessionRef: typeof data?.sessionRef === 'string' ? data.sessionRef : null,
      });
    } catch (err) {
      if (err?.error === 'popup_closed_by_user' || err?.error === 'user_cancelled_authorize') {
        return;
      }
      setError(localizeApiMessage(err?.message || String(err || ''), lang));
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const handleOpenForgotPassword = () => {
    setError('');
    setFieldErrors({});
    setResetSuccessMessage('');
    setResetInfoMessage('');
    if (!resetEmail && username.trim().includes('@')) {
      setResetEmail(username.trim());
    }
    setResetMode(true);
    triggerHaptic('selection');
    setTimeout(() => {
      resetEmailRef.current?.focus();
    }, 20);
  };

  const handleCloseForgotPassword = () => {
    setResetMode(false);
    setResetCodeSent(false);
    setResetCode('');
    setResetNewPassword('');
    setResetDevPreviewCode('');
    setResetInfoMessage('');
    setError('');
    setFieldErrors({});
    triggerHaptic('selection');
  };

  const handleRequestPasswordReset = async () => {
    if (loading || resetCooldownSec > 0) return;
    setError('');
    setResetInfoMessage('');
    const cleanEmail = resetEmail.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFieldErrors((prev) => ({
        ...prev,
        resetEmail: isEn
          ? 'Please enter the email address for your account.'
          : '가입한 이메일 주소를 입력해 주세요.',
      }));
      triggerValidationShake();
      resetEmailRef.current?.focus();
      return;
    }

    clearFieldError('resetEmail');
    setLastAttempt('reset-request');
    setLoadingAction('reset-request');
    try {
      const res = await apiFetch('/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail }),
      });
      setResetCodeSent(true);
      setResetCooldownSec(Number(res?.resendCooldownSec || 60));
      if (isDev && res?.devPreviewCode) {
        setResetDevPreviewCode(String(res.devPreviewCode));
        setResetCode(String(res.devPreviewCode));
      }
      setResetInfoMessage(
        isEn
          ? 'If this email has an account, a 6-digit code will arrive. If it does not come in a few minutes, check spam or request it again.'
          : '가입된 이메일이면 6자리 코드가 도착해요. 몇 분이 지나도 없으면 스팸함을 확인하거나 다시 요청해 주세요.'
      );
      triggerHaptic('light');
      setTimeout(() => {
        resetCodeRef.current?.focus();
      }, 20);
    } catch (err) {
      setError(localizeApiMessage(err.message, lang));
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const executeConfirmPasswordReset = async () => {
    if (loading) return;
    setError('');
    const cleanEmail = resetEmail.trim();
    const cleanCode = resetCode.trim();
    const nextErrors = {};

    if (!cleanEmail || !cleanEmail.includes('@')) {
      nextErrors.resetEmail = isEn
        ? 'Please enter a valid email address.'
        : '유효한 이메일 주소를 입력해 주세요.';
    }
    if (!cleanCode) {
      nextErrors.resetCode = isEn
        ? 'Please enter the 6-digit reset code.'
        : '6자리 재설정 코드를 입력해 주세요.';
    }
    if (resetNewPassword.length < 6) {
      nextErrors.resetNewPassword = isEn
        ? 'New password must be at least 6 characters.'
        : '새 비밀번호는 6자 이상 입력해 주세요.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      triggerValidationShake();
      if (nextErrors.resetEmail) {
        resetEmailRef.current?.focus();
      } else if (nextErrors.resetCode) {
        resetCodeRef.current?.focus();
      } else {
        resetPasswordRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setLastAttempt('reset-confirm');
    setLoadingAction('reset-confirm');
    try {
      await apiFetch('/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify({
          email: cleanEmail,
          code: cleanCode,
          newPassword: resetNewPassword,
        }),
      });
      setUsername(cleanEmail);
      setPassword('');
      setResetMode(false);
      setResetCodeSent(false);
      setResetCode('');
      setResetNewPassword('');
      setResetDevPreviewCode('');
      setResetInfoMessage('');
      setResetSuccessMessage(
        isEn
          ? 'Your password has been changed. Sign in with the new one.'
          : '비밀번호를 바꿨어요. 새 비밀번호로 로그인해 주세요.'
      );
      triggerHaptic('medium');
      setTimeout(() => {
        passwordRef.current?.focus();
      }, 20);
    } catch (err) {
      setError(localizeApiMessage(err.message, lang));
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const handleConfirmPasswordReset = (e) => {
    e.preventDefault();
    executeConfirmPasswordReset();
  };

  const handleSendOtp = async () => {
    if (loading || cooldownSec > 0) return;
    setError('');
    const cleanEmail = regEmail.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFieldErrors((prev) => ({
        ...prev,
        regEmail: isEn
          ? 'Please enter a valid email address.'
          : '유효한 이메일 주소를 입력해 주세요.',
      }));
      triggerValidationShake();
      regEmailRef.current?.focus();
      return;
    }

    clearFieldError('regEmail');
    setLastAttempt('otp-send');
    setLoadingAction('otp-send');
    try {
      const res = await apiFetch('/auth/send-verification', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail }),
      });
      setOtpSent(true);
      setOtpVerified(false);
      setCooldownSec(Number(res.resendCooldownSec || 60));
      if (isDev && res.devPreviewCode) {
        setDevPreviewCode(res.devPreviewCode);
        setOtpCode(res.devPreviewCode);
      }
      triggerHaptic('light');
    } catch (err) {
      setError(localizeApiMessage(err.message, lang));
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const handleVerifyOtp = async () => {
    if (loading || otpVerified) return;
    setError('');
    if (!otpCode.trim()) {
      setFieldErrors((prev) => ({
        ...prev,
        otpCode: isEn
          ? 'Please enter the 6-digit verification code.'
          : '6자리 인증코드를 입력해 주세요.',
      }));
      triggerValidationShake();
      regOtpRef.current?.focus();
      return;
    }

    clearFieldError('otpCode');
    setLastAttempt('otp-verify');
    setLoadingAction('otp-verify');
    try {
      await apiFetch('/auth/verify-email-code', {
        method: 'POST',
        body: JSON.stringify({ email: regEmail.trim(), code: otpCode.trim() }),
      });
      setOtpVerified(true);
      clearFieldError('regEmail');
      triggerHaptic('medium');
    } catch (err) {
      setError(localizeApiMessage(err.message, lang));
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const executeRegister = async () => {
    if (loading) return;
    setError('');
    const nextErrors = {};
    const trimmedInviteCode = cbtInviteCode.trim();
    if (!regEmail.trim() || !regEmail.includes('@')) {
      nextErrors.regEmail = isEn
        ? 'Please enter a valid email address.'
        : '유효한 이메일 주소를 입력해 주세요.';
    } else if (!otpVerified) {
      if (otpSent) {
        nextErrors.otpCode = isEn
          ? 'Please click Verify to confirm your 6-digit email code first.'
          : '먼저 인증코드 우측의 확인 버튼을 눌러 이메일 인증을 완료해 주세요.';
      } else {
        nextErrors.regEmail = isEn
          ? 'Please request and verify your email code first.'
          : '먼저 코드 발송을 눌러 이메일 인증을 진행해 주세요.';
      }
    }

    if (regPassword.length < 6) {
      nextErrors.regPassword = isEn
        ? 'Password must be at least 6 characters.'
        : '비밀번호는 최소 6자 이상 입력해 주세요.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      triggerValidationShake();
      if (nextErrors.regEmail) {
        regEmailRef.current?.focus();
      } else if (nextErrors.otpCode) {
        regOtpRef.current?.focus();
      } else if (nextErrors.cbtInviteCode) {
        cbtInviteCodeRef.current?.focus();
      } else {
        regPasswordRef.current?.focus();
      }
      return;
    }

    setFieldErrors({});
    setLastAttempt('register');
    setLoadingAction('register');
    try {
      const resolvedName = regDisplayName.trim() || regEmail.trim().split('@')[0];
      const trimmedHeight = regHeightCm.trim();
      const trimmedWeight = regWeightKg.trim();
      const parsedHeight = trimmedHeight ? Number(trimmedHeight) : Number.NaN;
      const parsedWeight = trimmedWeight ? Number(trimmedWeight) : Number.NaN;
      const askedAt = Date.now();
      const data = await apiFetch('/auth/register-email', {
        method: 'POST',
        body: JSON.stringify({
          email: regEmail.trim(),
          code: otpCode.trim(),
          password: regPassword,
          displayName: resolvedName,
          closetName:
            regClosetName.trim() || (isEn ? `${resolvedName}'s Closet` : `${resolvedName}의 옷장`),
          ...(regGender ? { gender: regGender } : {}),
          ...(Number.isFinite(parsedHeight) && parsedHeight > 0 ? { heightCm: parsedHeight } : {}),
          ...(Number.isFinite(parsedWeight) && parsedWeight > 0 ? { weightKg: parsedWeight } : {}),
          ...(trimmedInviteCode ? { inviteCode: trimmedInviteCode } : {}),
        }),
      });
      setStoredToken(data.token);
      triggerHaptic('medium');
      capturePendingLogoFlight(brandLogoRef.current);
      onLoginSuccess(data.user, null, {
        askedAt,
        sessionRef: typeof data?.sessionRef === 'string' ? data.sessionRef : null,
      });
    } catch (err) {
      const msg = localizeApiMessage(err.message, lang);
      const errCode = String(err?.data?.code || err?.code || '');
      if (errCode.startsWith('CBT_INVITE_')) {
        setFieldErrors({ cbtInviteCode: msg });
        cbtInviteCodeRef.current?.focus();
      } else {
        setError(msg);
      }
      triggerValidationShake();
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCompleteRegister = (e) => {
    e.preventDefault();
    executeRegister();
  };

  const handleRetryAfterError = () => {
    setError('');
    if (lastAttempt === 'login') {
      executeLogin();
      return;
    }
    if (lastAttempt === 'google') {
      handleGoogleSignIn();
      return;
    }
    if (lastAttempt === 'apple') {
      handleAppleSignIn();
      return;
    }
    if (lastAttempt === 'otp-send') {
      handleSendOtp();
      return;
    }
    if (lastAttempt === 'otp-verify') {
      handleVerifyOtp();
      return;
    }
    if (lastAttempt === 'register') {
      executeRegister();
      return;
    }
    if (lastAttempt === 'reset-request') {
      handleRequestPasswordReset();
      return;
    }
    if (lastAttempt === 'reset-confirm') {
      executeConfirmPasswordReset();
      return;
    }
    if (authMode === 'login') {
      if (resetMode) {
        resetEmailRef.current?.focus();
      } else {
        usernameRef.current?.focus();
      }
    } else {
      regEmailRef.current?.focus();
    }
  };

  const isIntro = authStage === 'intro';

  const handleGetStarted = () => {
    if (!isIntro) return;
    triggerHaptic('selection');
    void import('./OutfitStudioView.jsx');
    setAuthStage('auth');
  };

  const embedDemoLabel = isEn ? 'Try without signing in' : '로그인 없이 체험하기';
  const sampleDemoRow = (
    <div className="atelier-sample-demo-row">
      <button
        id={CARBON_DOM_CONTRACT.sampleDemoButtonId}
        type="button"
        aria-label={isEmbedMode ? embedDemoLabel : isEn ? 'Experience with Sample Closet' : CARBON_DOM_CONTRACT.sampleDemoAriaLabel}
        className={isEmbedMode ? 'atelier-demo-gold-btn is-primary' : 'atelier-demo-gold-btn'}
        disabled={loading}
        aria-busy={loadingAction === 'sample'}
        onClick={handleEnterSampleDemo}
      >
        {loadingAction === 'sample' ? (
          <>
            <Loader2 size={16} className="atelier-spin" />
            <span>{isEn ? 'Entering demo...' : '데모 진입 중...'}</span>
          </>
        ) : (
          <span>{isEmbedMode ? embedDemoLabel : isEn ? 'Explore with Sample Closet' : '샘플 옷장으로 체험하기'}</span>
        )}
      </button>
      {!isEmbedMode && (
        <button
          id="login-onboarding-demo-btn"
          type="button"
          className="atelier-onboarding-demo-btn"
          disabled={loading}
          aria-busy={loadingAction === 'onboarding'}
          onClick={handleEnterOnboardingDemo}
        >
          {loadingAction === 'onboarding' ? (
            <>
              <Loader2 size={14} className="atelier-spin" />
              <span>{isEn ? 'Preparing onboarding...' : '온보딩 준비 중...'}</span>
            </>
          ) : (
            <span>{isEn ? 'Try onboarding from the start' : '온보딩 처음부터 체험하기'}</span>
          )}
        </button>
      )}
    </div>
  );

  return (
    <div
      ref={authRootRef}
      className={`atelier-auth-root ${isPortalExiting ? 'is-portal-exiting' : ''}`}
      data-auth-theme={effectiveTheme}
      data-auth-stage={authStage}
      data-portal-phase={portalPhase}
      data-embed-mode={isEmbedMode ? 'true' : undefined}
    >
      {/* Instant zero-WebGL silk gradient on first paint & embed mode; Three.js cloth mounts after first paint in standalone */}
      {isEmbedMode || !backdropReady ? (
        <div
          className="atelier-backdrop-stage is-webgl-fallback"
          data-motion-theme={effectiveTheme}
          data-motion-variant={loginMotionVariant}
          aria-hidden="true"
        >
          <div className="atelier-dither-veil" />
        </div>
      ) : (
        <Suspense
          fallback={
            <div
              className="atelier-backdrop-stage is-webgl-fallback"
              data-motion-theme={effectiveTheme}
              data-motion-variant={loginMotionVariant}
              aria-hidden="true"
            />
          }
        >
          <LoginBackdropCanvas
            effectiveTheme={effectiveTheme}
            lang={lang}
            stage={isPortalExiting ? 'portal' : authStage}
            paused={portalPhase === 'revealing'}
            motionVariant={loginMotionVariant}
            variantChangeOrigin={variantChangeOrigin}
            waveLink={logoWaveLink}
          />
        </Suspense>
      )}

      {/* Top Utility Controls: Rendered only in standalone app (parent site topbar controls silk/theme/lang in embed mode) */}
      {!isEmbedMode && (
        <header className="atelier-topbar">
          <div className="atelier-utility-group">
            <button
              type="button"
              className="atelier-utility-btn atelier-silk-toggle-btn"
              data-motion-option={loginMotionVariant}
              aria-label={
                isEn
                  ? `Switch silk backdrop (${loginMotionVariant === 'luxury' ? 'Luxury' : 'Aurora'})`
                  : `실크 배경 전환 (현재 ${loginMotionVariant === 'luxury' ? '럭셔리' : '오로라'})`
              }
              onClick={(e) => {
                triggerHaptic('selection');
                if (typeof window !== 'undefined') {
                  const vw = Math.max(1, window.innerWidth);
                  const vh = Math.max(1, window.innerHeight);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const cx = rect.left + rect.width * 0.5;
                  const cy = rect.top + rect.height * 0.5;
                  setVariantChangeOrigin({
                    x: (cx / vw) * 2 - 1,
                    y: -((cy / vh) * 2 - 1),
                    seq: Date.now(),
                  });
                }
                setLoginMotionVariant((prev) => (prev === 'luxury' ? 'aurora' : 'luxury'));
              }}
            >
              <Sparkles size={14} />
              <span>
                {loginMotionVariant === 'luxury'
                  ? isEn
                    ? 'Luxury'
                    : '럭셔리'
                  : isEn
                    ? 'Aurora'
                    : '오로라'}
              </span>
            </button>
          </div>

          <div className="atelier-utility-group">
            <button
              id={CARBON_DOM_CONTRACT.loginThemeToggleId}
              type="button"
              className="atelier-utility-btn"
              aria-label={isEn ? 'Toggle light or dark mode' : '라이트/다크 모드 전환'}
              onClick={onToggleTheme}
            >
              {effectiveTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              <span>
                {effectiveTheme === 'dark'
                  ? isEn
                    ? 'Light'
                    : '라이트'
                  : isEn
                    ? 'Dark'
                    : '다크'}
              </span>
            </button>

            <button
              id={CARBON_DOM_CONTRACT.loginLangToggleId}
              type="button"
              className="atelier-utility-btn"
              aria-label={isEn ? 'Switch language' : '언어 전환'}
              onClick={() => onChangeLang?.(lang === 'ko' ? 'en' : 'ko')}
            >
              <Globe size={15} />
              <span>{lang === 'ko' ? 'EN' : 'KO'}</span>
            </button>
          </div>
        </header>
      )}

      <main className="atelier-auth-stage" data-auth-stage={authStage}>
        <div className="atelier-auth-column" data-auth-stage={authStage}>
          {/* Dual-Theme iNVTRY Logo — Centered in Intro, Glides Upward on Get Started */}
          <div className="atelier-hero">
            <h1 className="sr-only">{tr(lang, 'brandTitle')}</h1>
            <StartLogo
              ref={brandLogoRef}
              effectiveTheme={effectiveTheme}
              alt={tr(lang, 'brandTitle')}
              live={!isPortalExiting && backdropReady}
              embed={isEmbedMode}
              waveLink={logoWaveLink}
            />
          </div>

          {/* Rimowa-Style Upward Reveal Container: Transparent -> Opaque Auth Monolith */}
          <div
            className={`atelier-auth-reveal ${isIntro ? 'is-hidden' : 'is-revealed'}`}
            aria-hidden={isIntro}
            inert={isIntro}
          >
            {/* Centered Adaptive Frosted-Glass Auth Monolith */}
            <section
              className={`atelier-monolith ${isShaking ? 'is-shaking' : ''}`}
              aria-label={
                isEmbedMode
                  ? isEn
                    ? 'Trial panel'
                    : '체험 시작 패널'
                  : isEn
                    ? 'Authentication panel'
                    : '로그인 및 회원가입 패널'
              }
            >
            {isEmbedMode ? (
              <>
                {sampleDemoRow}
                {error && (
                  <div role="status" aria-live="polite" className="atelier-inline-note">
                    <div className="atelier-inline-note-main">
                      <AlertCircle size={14} className="atelier-inline-note-icon" />
                      <p className="atelier-inline-note-text">{error}</p>
                    </div>
                    <button
                      type="button"
                      className="atelier-inline-note-retry-btn"
                      disabled={loading}
                      onClick={handleEnterSampleDemo}
                    >
                      <RotateCcw size={12} />
                      <span>{isEn ? 'Retry' : '다시 시도'}</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
            {/* In-App Browser (KakaoTalk / Instagram / Naver) External Browser Guard */}
            {inAppBrowser.isInApp && (
              <div
                id="inapp-browser-warning-banner"
                role="region"
                aria-label={isEn ? 'External browser guidance' : '외부 브라우저 안내'}
                className="atelier-inapp-banner"
              >
                <div className="atelier-inapp-banner-head">
                  <AlertCircle size={15} className="atelier-inapp-banner-icon" aria-hidden="true" />
                  <div className="atelier-inapp-banner-copy">
                    <p className="atelier-inapp-banner-title">
                      {isEn
                        ? `Google Sign-In may be blocked inside ${inAppBrowser.appName || 'this in-app browser'}.`
                        : `${inAppBrowser.appName || '인앱'} 브라우저에서는 Google 로그인이 제한될 수 있습니다.`}
                    </p>
                    <p className="atelier-inapp-banner-desc">
                      {externalBrowserUrl
                        ? isEn
                          ? 'Open this page in Chrome or Safari to sign in with Google.'
                          : 'Chrome 또는 Safari 등 외부 브라우저에서 열면 Google 로그인을 바로 이용할 수 있습니다.'
                        : isEn
                          ? 'Tap the menu (⋯) to open in Safari, or copy the link below.'
                          : '우측 상단 ⋯ 메뉴에서 Safari · Chrome으로 열거나 아래에서 링크를 복사해 주세요.'}
                    </p>
                  </div>
                </div>
                <div className="atelier-inapp-banner-actions">
                  {externalBrowserUrl && (
                    <a
                      id="inapp-open-external-btn"
                      href={externalBrowserUrl}
                      className="atelier-inapp-action-btn is-primary"
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      <span>{isEn ? 'Open in Browser' : '외부 브라우저로 열기'}</span>
                    </a>
                  )}
                  <button
                    id="inapp-copy-link-btn"
                    type="button"
                    className={`atelier-inapp-action-btn ${externalBrowserUrl ? '' : 'is-primary'}`}
                    onClick={handleCopyInAppUrl}
                  >
                    {copiedInAppUrl ? (
                      <>
                        <Check size={14} aria-hidden="true" />
                        <span>{isEn ? 'Link Copied' : '링크 복사됨'}</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" />
                        <span>{isEn ? 'Copy Link' : '링크 복사'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Top Priority: Google Sign-in and Apple Sign-in Stack */}
            {deletionLine}
            <div className="atelier-social-stack">
              <GoogleSignInButton
                id={GOOGLE_SIGN_IN_BTN_ID}
                onClick={handleGoogleSignIn}
                disabled={loading}
                loading={loadingAction === 'google'}
                lang={lang}
              />

              {showAppleSignIn && (
                <button
                  id={CARBON_DOM_CONTRACT.appleSignInBtnId}
                  type="button"
                  aria-label="Sign in with Apple"
                  className="atelier-secondary-btn"
                  disabled={loading}
                  aria-busy={loadingAction === 'apple'}
                  onClick={handleAppleSignIn}
                >
                  {loadingAction === 'apple' ? (
                    <Loader2 size={16} className="atelier-spin" />
                  ) : (
                    <svg
                      width="15"
                      height="18"
                      viewBox="0 0 170 202"
                      fill="currentColor"
                      aria-hidden="true"
                      style={{ flexShrink: 0, marginTop: -2 }}
                    >
                      <path d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.92.22-9.84-1.95-14.75-6.52-3.13-2.73-7.04-7.41-11.73-14.04-5.03-7.08-9.17-15.29-12.41-24.65-3.47-10.11-5.2-19.9-5.2-29.38 0-10.86 2.71-20.22 8.13-28.07 4.25-6.27 9.91-11.22 16.99-14.84 7.08-3.62 14.72-5.49 22.92-5.61 4.48 0 10.35 1.39 17.61 4.14 7.26 2.75 11.94 4.17 14.04 4.26 1.56 0 6.84-1.64 15.83-4.91 8.49-3.04 15.65-4.3 21.48-3.8 15.87 1.28 27.79 7.55 35.75 18.8-14.2 8.6-21.22 20.62-21.05 36.06.17 12.02 4.49 22.02 12.96 29.99 3.86 3.67 8.47 6.5 13.84 8.5-1.11 3.24-2.29 6.32-3.54 9.24zM119.22 31.01c0 9.42-3.44 18.21-10.31 26.36-8.28 9.69-18.31 15.27-29.21 14.37-.14-1.13-.22-2.32-.22-3.58 0-9.04 3.93-18.71 10.92-26.64 3.49-4.01 7.93-7.34 13.32-10 5.38-2.62 10.48-4.07 15.29-4.35.14 1.3.21 2.58.21 3.84z" />
                    </svg>
                  )}
                  <span>
                    {loadingAction === 'apple'
                      ? isEn
                        ? 'Connecting with Apple...'
                        : 'Apple 계정 연결 중...'
                      : isEn
                        ? appleClientIdAvailable
                          ? 'Continue with Apple'
                          : 'Continue with Apple (Sandbox)'
                        : appleClientIdAvailable
                          ? 'Apple로 계속하기'
                          : 'Apple로 계속하기 (개발 샌드박스)'}
                  </span>
                </button>
              )}
            </div>

            {/* '또는' Divider */}
            <div className="atelier-divider">
              <span>{isEn ? 'or with account' : '또는'}</span>
            </div>

            {/* 2-Way Segmented Control: Sign In | Sign Up */}
            <div
              className="atelier-segmented"
              role="tablist"
              aria-label={isEn ? 'Authentication mode' : '인증 방식 선택'}
            >
              <button
                id={CARBON_DOM_CONTRACT.authTabLoginId}
                type="button"
                role="tab"
                aria-selected={authMode === 'login'}
                aria-controls="auth-panel-login"
                className={`atelier-seg-tab ${authMode === 'login' ? 'is-active' : ''}`}
                onClick={() => {
                  setAuthMode('login');
                  setResetMode(false);
                  setError('');
                  setFieldErrors({});
                }}
              >
                <span>{isEn ? 'Sign In' : '로그인'}</span>
              </button>

              <button
                id={CARBON_DOM_CONTRACT.authTabRegisterId}
                type="button"
                role="tab"
                aria-selected={authMode === 'register'}
                aria-controls="auth-panel-register"
                className={`atelier-seg-tab ${authMode === 'register' ? 'is-active' : ''}`}
                onClick={() => {
                  setAuthMode('register');
                  setResetMode(false);
                  setResetSuccessMessage('');
                  setError('');
                  setFieldErrors({});
                }}
              >
                <span>{isEn ? 'Sign Up' : '회원가입'}</span>
              </button>
            </div>

            {/* Mode 1: Minimal Sign-In Form + Inline Forgot Password Flow */}
            {authMode === 'login' && !resetMode && (
              <form
                id="auth-panel-login"
                role="tabpanel"
                aria-labelledby={CARBON_DOM_CONTRACT.authTabLoginId}
                onSubmit={handleLoginSubmit}
                noValidate
                className="atelier-form"
              >
                {resetSuccessMessage && (
                  <div role="status" aria-live="polite" className="atelier-inline-note">
                    <div className="atelier-inline-note-main">
                      <CheckCircle2 size={14} className="atelier-inline-note-icon" />
                      <p className="atelier-inline-note-text">{resetSuccessMessage}</p>
                    </div>
                  </div>
                )}

                <AuthFieldInput
                  ref={usernameRef}
                  id="login-username"
                  value={username}
                  onValueChange={(next) => {
                    setUsername(next);
                    clearFieldError('username');
                  }}
                  lang={lang}
                  errorText={fieldErrors.username}
                  placeholder={isEn ? 'Username or email' : '아이디 또는 이메일'}
                  aria-label={isEn ? 'Username or email' : '아이디 또는 이메일'}
                  autoComplete="username"
                  disabled={loading}
                />

                <AuthFieldInput
                  ref={passwordRef}
                  id="login-password"
                  type="password"
                  value={password}
                  onValueChange={(next) => {
                    setPassword(next);
                    clearFieldError('password');
                  }}
                  lang={lang}
                  errorText={fieldErrors.password}
                  placeholder={isEn ? 'Password' : '비밀번호'}
                  aria-label={isEn ? 'Password' : '비밀번호'}
                  autoComplete="current-password"
                  disabled={loading}
                />

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    marginTop: '-4px',
                  }}
                >
                  <button
                    id="forgot-password-toggle-btn"
                    type="button"
                    disabled={loading}
                    onClick={handleOpenForgotPassword}
                    style={{
                      minHeight: '36px',
                      padding: '4px 6px',
                      border: 0,
                      background: 'transparent',
                      color: 'var(--atelier-ink-secondary)',
                      fontFamily: 'inherit',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: loading ? 'not-allowed' : 'pointer',
                      textDecoration: 'underline',
                      textUnderlineOffset: '3px',
                    }}
                  >
                    {isEn ? 'Forgot password?' : '비밀번호를 잊으셨나요?'}
                  </button>
                </div>

                {/* Slim Inline System Note at bottom of form (role="status", aria-live="polite") */}
                {error && (
                  <div role="status" aria-live="polite" className="atelier-inline-note">
                    <div className="atelier-inline-note-main">
                      <AlertCircle size={14} className="atelier-inline-note-icon" />
                      <p className="atelier-inline-note-text">{error}</p>
                    </div>
                    <button
                      type="button"
                      className="atelier-inline-note-retry-btn"
                      disabled={loading}
                      onClick={handleRetryAfterError}
                    >
                      <RotateCcw size={12} />
                      <span>{isEn ? 'Retry' : '다시 시도'}</span>
                    </button>
                  </div>
                )}

                <button
                  id="login-submit-btn"
                  type="submit"
                  className="atelier-primary-btn"
                  disabled={loading}
                  aria-busy={loadingAction === 'login'}
                >
                  {loadingAction === 'login' ? (
                    <>
                      <Loader2 size={18} className="atelier-spin" />
                      <span>{isEn ? 'Signing in...' : '로그인 확인 중...'}</span>
                    </>
                  ) : (
                    <span>{tr(lang, 'loginSubmit')}</span>
                  )}
                </button>
              </form>
            )}

            {authMode === 'login' && resetMode && (
              <form
                id="auth-panel-password-reset"
                role="tabpanel"
                aria-labelledby={CARBON_DOM_CONTRACT.authTabLoginId}
                onSubmit={handleConfirmPasswordReset}
                noValidate
                className="atelier-form"
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <strong
                    style={{
                      fontSize: '14.5px',
                      fontWeight: 700,
                      color: 'var(--atelier-ink-primary)',
                    }}
                  >
                    {isEn ? 'Reset password' : '비밀번호 재설정'}
                  </strong>
                  <button
                    id="forgot-password-back-btn"
                    type="button"
                    disabled={loading}
                    onClick={handleCloseForgotPassword}
                    style={{
                      minHeight: '36px',
                      padding: '4px 6px',
                      border: 0,
                      background: 'transparent',
                      color: 'var(--atelier-ink-secondary)',
                      fontFamily: 'inherit',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: loading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {isEn ? 'Back to sign in' : '로그인으로'}
                  </button>
                </div>

                <p
                  style={{
                    margin: 0,
                    fontSize: '12.5px',
                    lineHeight: 1.5,
                    color: 'var(--atelier-ink-secondary)',
                    wordBreak: 'keep-all',
                  }}
                >
                  {isEn
                    ? 'Enter your email and we will send a 6-digit reset code.'
                    : '가입한 이메일을 입력하면 6자리 재설정 코드를 보내드릴게요.'}
                </p>

                <div className="atelier-inline-row">
                  <AuthFieldInput
                    ref={resetEmailRef}
                    id="reset-email-input"
                    type="email"
                    value={resetEmail}
                    onValueChange={(next) => {
                      setResetEmail(next);
                      clearFieldError('resetEmail');
                    }}
                    lang={lang}
                    errorText={fieldErrors.resetEmail}
                    placeholder="name@example.com"
                    aria-label={isEn ? 'Account email' : '가입 이메일'}
                    autoComplete="email"
                    disabled={loading}
                  />

                  <button
                    id="reset-send-code-btn"
                    type="button"
                    className="atelier-inline-btn"
                    disabled={loading || resetCooldownSec > 0}
                    aria-busy={loadingAction === 'reset-request'}
                    onClick={handleRequestPasswordReset}
                  >
                    {loadingAction === 'reset-request' ? (
                      <Loader2 size={15} className="atelier-spin" />
                    ) : (
                      <Mail size={15} />
                    )}
                    <span>
                      {loadingAction === 'reset-request'
                        ? isEn
                          ? 'Sending...'
                          : '발송 중...'
                        : resetCooldownSec > 0
                          ? isEn
                            ? `Resend ${resetCooldownSec}s`
                            : `재발송 ${resetCooldownSec}초`
                          : resetCodeSent
                            ? isEn
                              ? 'Resend'
                              : '재발송'
                            : isEn
                              ? 'Send Code'
                              : '코드 발송'}
                    </span>
                  </button>
                </div>

                {resetInfoMessage && (
                  <div role="status" aria-live="polite" className="atelier-inline-note">
                    <div className="atelier-inline-note-main">
                      <CheckCircle2 size={14} className="atelier-inline-note-icon" />
                      <p className="atelier-inline-note-text">{resetInfoMessage}</p>
                    </div>
                  </div>
                )}

                {isDev && resetDevPreviewCode && (
                  <span className="atelier-dev-otp-hint">
                    {isEn
                      ? `Local dev code: ${resetDevPreviewCode}`
                      : `로컬 테스트 코드: ${resetDevPreviewCode}`}
                  </span>
                )}

                {resetCodeSent && (
                  <>
                    <AuthFieldInput
                      ref={resetCodeRef}
                      id="reset-code-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      tabular
                      value={resetCode}
                      onValueChange={(next) => {
                        setResetCode(next);
                        clearFieldError('resetCode');
                      }}
                      lang={lang}
                      errorText={fieldErrors.resetCode}
                      placeholder={isEn ? '6-digit reset code' : '6자리 재설정 코드'}
                      aria-label={isEn ? '6-digit reset code' : '6자리 재설정 코드'}
                      autoComplete="one-time-code"
                      disabled={loading}
                    />

                    <AuthFieldInput
                      ref={resetPasswordRef}
                      id="reset-new-password-input"
                      type="password"
                      value={resetNewPassword}
                      onValueChange={(next) => {
                        setResetNewPassword(next);
                        clearFieldError('resetNewPassword');
                      }}
                      lang={lang}
                      errorText={fieldErrors.resetNewPassword}
                      placeholder={isEn ? 'New password (6+ chars)' : '새 비밀번호 (6자 이상)'}
                      aria-label={isEn ? 'New password' : '새 비밀번호'}
                      autoComplete="new-password"
                      disabled={loading}
                    />
                  </>
                )}

                {error && (
                  <div role="status" aria-live="polite" className="atelier-inline-note">
                    <div className="atelier-inline-note-main">
                      <AlertCircle size={14} className="atelier-inline-note-icon" />
                      <p className="atelier-inline-note-text">{error}</p>
                    </div>
                    <button
                      type="button"
                      className="atelier-inline-note-retry-btn"
                      disabled={loading}
                      onClick={handleRetryAfterError}
                    >
                      <RotateCcw size={12} />
                      <span>{isEn ? 'Retry' : '다시 시도'}</span>
                    </button>
                  </div>
                )}

                {resetCodeSent && (
                  <button
                    id="reset-confirm-btn"
                    type="submit"
                    className="atelier-primary-btn"
                    disabled={loading}
                    aria-busy={loadingAction === 'reset-confirm'}
                  >
                    {loadingAction === 'reset-confirm' ? (
                      <>
                        <Loader2 size={18} className="atelier-spin" />
                        <span>{isEn ? 'Updating password...' : '비밀번호 변경 중...'}</span>
                      </>
                    ) : (
                      <span>{isEn ? 'Update password' : '비밀번호 변경'}</span>
                    )}
                  </button>
                )}
              </form>
            )}

            {/* Mode 2: Progressive Sign-Up Form with Anthropometric Avatar Setup */}
            {authMode === 'register' && (
              <form
                id="auth-panel-register"
                role="tabpanel"
                aria-labelledby={CARBON_DOM_CONTRACT.authTabRegisterId}
                onSubmit={handleCompleteRegister}
                noValidate
                className="atelier-form"
              >
                <ol
                  className="atelier-signup-stepper"
                  aria-label={isEn ? 'Sign-up progress' : '회원가입 단계'}
                >
                  <li
                    className={`atelier-signup-step ${
                      otpVerified ? 'is-done' : 'is-current'
                    }`}
                  >
                    <span className="atelier-signup-step-num">01</span>
                    <span>{isEn ? 'Verify Email' : '이메일 인증'}</span>
                  </li>
                  <li
                    className={`atelier-signup-step ${
                      otpVerified && Boolean(regDisplayName.trim() || regHeightCm)
                        ? 'is-done'
                        : otpVerified
                          ? 'is-current'
                          : ''
                    }`}
                  >
                    <span className="atelier-signup-step-num">02</span>
                    <span>{isEn ? 'Fit Profile' : '피팅 프로필'}</span>
                  </li>
                  <li
                    className={`atelier-signup-step ${
                      regPassword.length >= 6
                        ? 'is-done'
                        : otpVerified
                          ? 'is-current'
                          : ''
                    }`}
                  >
                    <span className="atelier-signup-step-num">03</span>
                    <span>{isEn ? 'Password' : '비밀번호'}</span>
                  </li>
                </ol>

                <div className="atelier-inline-row">
                  <AuthFieldInput
                    ref={regEmailRef}
                    id="register-email-input"
                    type="email"
                    value={regEmail}
                    onValueChange={(next) => {
                      setRegEmail(next);
                      setOtpVerified(false);
                      clearFieldError('regEmail');
                    }}
                    lang={lang}
                    errorText={fieldErrors.regEmail}
                    placeholder="name@example.com"
                    aria-label={isEn ? 'Email address' : '이메일 주소'}
                    autoComplete="email"
                    disabled={loading}
                  />

                  <button
                    id="send-otp-btn"
                    type="button"
                    className="atelier-inline-btn"
                    disabled={loading || cooldownSec > 0}
                    aria-busy={loadingAction === 'otp-send'}
                    onClick={handleSendOtp}
                  >
                    {loadingAction === 'otp-send' ? (
                      <Loader2 size={15} className="atelier-spin" />
                    ) : (
                      <Mail size={15} />
                    )}
                    <span>
                      {loadingAction === 'otp-send'
                        ? isEn
                          ? 'Sending...'
                          : '발송 중...'
                        : cooldownSec > 0
                          ? isEn
                            ? `Resend ${cooldownSec}s`
                            : `재발송 ${cooldownSec}초`
                          : otpSent
                            ? isEn
                              ? 'Resend'
                              : '재발송'
                            : isEn
                              ? 'Send Code'
                              : '코드 발송'}
                    </span>
                  </button>
                </div>

                {otpSent && (
                  <div className="atelier-field-block">
                    <div className="atelier-inline-row">
                      <AuthFieldInput
                        ref={regOtpRef}
                        id="register-otp-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        tabular
                        value={otpCode}
                        onValueChange={(next) => {
                          setOtpCode(next);
                          clearFieldError('otpCode');
                        }}
                        lang={lang}
                        errorText={fieldErrors.otpCode}
                        placeholder={isEn ? '6-digit code' : '6자리 인증코드'}
                        aria-label={isEn ? '6-digit verification code' : '6자리 인증코드'}
                        autoComplete="one-time-code"
                        disabled={loading || otpVerified}
                      />

                      <button
                        id="verify-otp-btn"
                        type="button"
                        className={`atelier-inline-btn ${otpVerified ? 'is-verified' : ''}`}
                        disabled={loading || otpVerified}
                        aria-busy={loadingAction === 'otp-verify'}
                        onClick={handleVerifyOtp}
                      >
                        {otpVerified ? (
                          <>
                            <CheckCircle2 size={15} />
                            <span>{isEn ? 'Verified' : '인증됨'}</span>
                          </>
                        ) : loadingAction === 'otp-verify' ? (
                          <>
                            <Loader2 size={15} className="atelier-spin" />
                            <span>{isEn ? 'Checking...' : '확인 중...'}</span>
                          </>
                        ) : (
                          <>
                            <KeyRound size={15} />
                            <span>{isEn ? 'Verify' : '확인'}</span>
                          </>
                        )}
                      </button>
                    </div>

                    {isDev && devPreviewCode && !otpVerified && (
                      <span className="atelier-dev-otp-hint">
                        {isEn
                          ? `Local dev code: ${devPreviewCode}`
                          : `로컬 테스트 코드: ${devPreviewCode}`}
                      </span>
                    )}
                  </div>
                )}

                <span
                  style={{
                    fontSize: '12px',
                    color: 'var(--atelier-ink-secondary)',
                    marginBottom: '-6px',
                  }}
                >
                  {isEn ? 'Gender (optional)' : '성별 (선택)'}
                </span>
                <div
                  className="atelier-segmented"
                  role="radiogroup"
                  aria-label={isEn ? 'Select gender (optional)' : '성별 선택 (선택)'}
                >
                  {[
                    { key: 'male', label: isEn ? 'Male' : '남성' },
                    { key: 'female', label: isEn ? 'Female' : '여성' },
                  ].map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      data-signup-gender={g.key}
                      aria-pressed={regGender === g.key}
                      className={`atelier-seg-tab ${regGender === g.key ? 'is-active' : ''}`}
                      disabled={loading}
                      onClick={() => handleSelectSignupGender(g.key)}
                    >
                      <span>{g.label}</span>
                    </button>
                  ))}
                </div>

                <div className="atelier-anthro-grid">
                  <AuthFieldInput
                    id="register-name-input"
                    type="text"
                    value={regDisplayName}
                    onValueChange={setRegDisplayName}
                    lang={lang}
                    placeholder={isEn ? 'Nickname' : '닉네임'}
                    aria-label={isEn ? 'Display name' : '이름 / 닉네임'}
                    autoComplete="nickname"
                    disabled={loading}
                  />

                  <AuthFieldInput
                    id="register-height-input"
                    type="number"
                    min={BODY_LIMITS.heightCm.min}
                    max={BODY_LIMITS.heightCm.max}
                    clearable={false}
                    tabular
                    unitSuffix="cm"
                    value={regHeightCm}
                    onValueChange={setRegHeightCm}
                    lang={lang}
                    placeholder={regGender === 'female' ? '164' : '176'}
                    aria-label={isEn ? 'Height (cm)' : '신장 (cm)'}
                    disabled={loading}
                  />

                  <AuthFieldInput
                    id="register-weight-input"
                    type="number"
                    min={BODY_LIMITS.weightKg.min}
                    max={BODY_LIMITS.weightKg.max}
                    clearable={false}
                    tabular
                    unitSuffix="kg"
                    value={regWeightKg}
                    onValueChange={setRegWeightKg}
                    lang={lang}
                    placeholder={regGender === 'female' ? '52' : '70'}
                    aria-label={isEn ? 'Weight (kg)' : '체중 (kg)'}
                    disabled={loading}
                  />
                </div>

                <AuthFieldInput
                  ref={regPasswordRef}
                  id="register-password-input"
                  type="password"
                  value={regPassword}
                  onValueChange={(next) => {
                    setRegPassword(next);
                    clearFieldError('regPassword');
                  }}
                  lang={lang}
                  errorText={fieldErrors.regPassword}
                  placeholder={isEn ? 'Password (6+ chars)' : '비밀번호 (6자 이상)'}
                  aria-label={isEn ? 'Password' : '비밀번호'}
                  autoComplete="new-password"
                  disabled={loading}
                />

                {cbtGateStatus.gateEnabled && (
                  <AuthFieldInput
                    ref={cbtInviteCodeRef}
                    id="register-cbt-invite-code-input"
                    type="text"
                    value={cbtInviteCode}
                    onValueChange={(next) => {
                      setCbtInviteCode(next);
                      clearFieldError('cbtInviteCode');
                    }}
                    lang={lang}
                    errorText={fieldErrors.cbtInviteCode}
                    placeholder={
                      isEn
                        ? cbtGateStatus.required
                          ? 'CBT Invite Code (optional if allowlisted)'
                          : 'CBT Invite Code (optional)'
                        : cbtGateStatus.required
                          ? 'CBT 초대 코드 (사전 승인 이메일은 생략 가능)'
                          : 'CBT 초대 코드 (선택)'
                    }
                    aria-label={isEn ? 'CBT Invite Code' : 'CBT 초대 코드'}
                    autoComplete="off"
                    disabled={loading}
                  />
                )}

                {/* Slim Inline System Note at bottom of register form */}
                {error && (
                  <div role="status" aria-live="polite" className="atelier-inline-note">
                    <div className="atelier-inline-note-main">
                      <AlertCircle size={14} className="atelier-inline-note-icon" />
                      <p className="atelier-inline-note-text">{error}</p>
                    </div>
                    <button
                      type="button"
                      className="atelier-inline-note-retry-btn"
                      disabled={loading}
                      onClick={handleRetryAfterError}
                    >
                      <RotateCcw size={12} />
                      <span>{isEn ? 'Retry' : '다시 시도'}</span>
                    </button>
                  </div>
                )}

                <button
                  id="complete-register-btn"
                  type="submit"
                  className="atelier-primary-btn"
                  disabled={loading}
                  aria-busy={loadingAction === 'register'}
                >
                  {loadingAction === 'register' ? (
                    <>
                      <Loader2 size={18} className="atelier-spin" />
                      <span>{isEn ? 'Creating account...' : '계정 생성 중...'}</span>
                    </>
                  ) : (
                    <span>{isEn ? 'Create Account' : '회원가입 완료'}</span>
                  )}
                </button>
              </form>
            )}

            {sampleDemoRow}
              </>
            )}
          </section>

          {/* Store Compliance Legal Footer (>= 48px Touch Targets) */}
          <footer className="atelier-legal-footer">
            <button
              id="login-privacy-policy-btn"
              type="button"
              className="atelier-legal-btn"
              onClick={() => setLegalModalDoc('privacy')}
            >
              {isEn ? 'Privacy Policy' : '개인정보처리방침'}
            </button>
            <span className="atelier-legal-dot" aria-hidden="true">
              ·
            </span>
            <button
              id="login-terms-btn"
              type="button"
              className="atelier-legal-btn"
              onClick={() => setLegalModalDoc('terms')}
            >
              {isEn ? 'Terms of Service' : '이용약관'}
            </button>
          </footer>
          </div>
        </div>
      </main>

      {/* Boro-Style Bottom "Get started" Intro Pill Dock */}
      <div
        className={`atelier-intro-dock ${isIntro ? 'is-visible' : 'is-dismissed'}`}
        aria-hidden={!isIntro}
        inert={!isIntro}
      >
        {deletionLine}
        <button
          id={CARBON_DOM_CONTRACT.introGetStartedBtnId}
          type="button"
          className="atelier-get-started-btn"
          aria-label={isEn ? 'Get started' : '시작하기'}
          onClick={handleGetStarted}
        >
          <span>{isEn ? 'Get started' : '시작하기'}</span>
        </button>
      </div>

      <GoogleSignInFallbackModal
        open={googleFallbackOpen}
        onClose={() => setGoogleFallbackOpen(false)}
        onSampleDemo={handleEnterSampleDemo}
        onContinueWithEmail={() => {
          setAuthMode('login');
          usernameRef.current?.focus();
        }}
        lang={lang}
      />

      <AccountEmailConflictModal
        open={emailConflictOpen}
        onClose={() => setEmailConflictOpen(false)}
        onContinueWithEmail={() => {
          setAuthMode('login');
          setAuthStage('auth');
          usernameRef.current?.focus();
        }}
        lang={lang}
      />

      <LegalDisclosureModal
        open={Boolean(legalModalDoc)}
        initialDoc={legalModalDoc || 'privacy'}
        onClose={() => setLegalModalDoc(null)}
        lang={lang}
      />
    </div>
  );
}
