import { ACCOUNT_CHANGED } from '../shared/memberConfirmation.js';
import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  Box,
  CloudOff,
  FileText,
  Globe,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Unlink,
} from 'lucide-react';
import { CARBON_DOM_CONTRACT } from '../contracts/carbonDesignContract.ts';
import {
  clearMemberLooksOnAccountDeletion,
  resolveManualSignOutDecision,
} from '../services/deviceMemberData.ts';
import { normalizeDeviceMemberId } from '../services/deviceOwner.ts';
import { clearPushSignedOut } from '../services/pushSubscription.ts';
import { translateSubTypeLabel } from '../services/skinToneAnalyzer.ts';
import { canAccessAdminMegascansLab } from '../three/megascans/megascansCatalog.ts';
import {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  apiFetch,
  flushPendingOfflineSync,
  getConfiguredApiBaseUrl,
  getCurrentSessionRef,
  getStoredToken,
  hasUserPermission,
  isLiveAppEmbedSession,
  isSiteDemoUser,
  setStoredToken,
} from '../utils/api.ts';
import {
  buildGoogleOAuthStartUrl,
  detectAppBasePath,
  toAppPath,
} from '../utils/appRouter.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import { ACCOUNT_DELETE_CARD_SELECTOR } from '../utils/accountDeletionLink.ts';
import { localizeApiMessage, localizeUserName, tx } from '../utils/i18n.ts';
import {
  applyThemePreference,
  emitStatusCapsule,
  getStoredThemePreference,
  isNativeCapacitorApp,
  isNativeCapacitorShellSync,
  openExternalOAuthUrl,
  shouldShowNotificationSettings,
  triggerHaptic,
} from '../utils/nativeBridge.ts';
import {
  captureOfflineAuthContext,
  getOfflineQueueCount,
  isOfflineAuthContextSameMember,
  purgeAllLocalUserData,
} from '../utils/offlineSync.ts';
import {
  DEFAULT_NAV_OPACITY,
  ECONOMY_STATE_EVENT,
  MAX_NAV_OPACITY,
  MIN_NAV_OPACITY,
  adjustAdminCurrencyBalance,
  getStoredNavOpacity,
  loadStoredEconomyState,
  resetAdminFreeDraw,
  saveStoredNavOpacity,
  setAdminAttendanceStreak,
  setAdminCurrencyBalance,
} from '../utils/stageBackgroundCatalog.ts';
import { runCircularThemeTransition } from '../utils/themeTransition.ts';
import {
  canDisableWeatherGlass,
  formatWeatherSurfaceBadge,
  getCurrentWeatherSurfaceState,
  setWeatherGlassDisabled,
  subscribeWeatherSurface,
} from '../utils/weatherSurfaceTheme.ts';
import BrandLogo from './auth/BrandLogo.tsx';
import AiConnectorSettingsPanel from './ai/AiConnectorSettingsPanel.tsx';
import AiConsentSettingRow from './common/AiConsentSettingRow.tsx';
import { LegalDisclosureModal, ResponsiveSheetModal } from './common/AppUI.jsx';

/**
 * Account Settings, Language Switcher, 1-Tap Profile Shortcut, Theme Appearance,
 * Offline Sync Status & Immediate Permanent Account Deletion
 */
function AccountSettingsContent({
  onClose,
  user,
  skinProfile,
  bodySpec,
  theme = 'light',
  lang = 'ko',
  onChangeLang,
  onOpenProfile,
  onOpenOnboarding,
  onClearStarterCapsule,
  onOpenSampleImport,
  onOpenAdminPage,
  onOpenMegascansLab,
  onRequestPremiumFeature,
  onOpenProSubscription,
  onOpenCareArchive,
  onOpenClosetAi,
  onLogout,
  onAccountDeleted,
  onOpenLegalDoc,
  onUserUpdated,
}) {
  const [themePref, setThemePref] = useState(() => getStoredThemePreference());
  const [navOpacity, setNavOpacity] = useState(() => getStoredNavOpacity());
  const [weatherSurface, setWeatherSurface] = useState(() => getCurrentWeatherSurfaceState());
  const [queueCount, setQueueCount] = useState(0);
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [hasSharedClosetGarments, setHasSharedClosetGarments] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checkingLogout, setCheckingLogout] = useState(false);
  const [logoutLookConfirmCount, setLogoutLookConfirmCount] = useState(0);
  const [logoutLookConfirmUnconfirmed, setLogoutLookConfirmUnconfirmed] = useState(false);
  // The question belongs to the member it was asked for.
  const shownMemberIdRef = useRef(normalizeDeviceMemberId(user?.id));
  useEffect(() => {
    shownMemberIdRef.current = normalizeDeviceMemberId(user?.id);
    setLogoutLookConfirmUnconfirmed(false);
    setLogoutLookConfirmCount(0);
  }, [user?.id]);
  const [syncing, setSyncing] = useState(false);
  const canToggleWeatherGlass = canDisableWeatherGlass(user);

  useEffect(() => subscribeWeatherSurface(setWeatherSurface), []);

  const handleToggleWeatherGlass = () => {
    triggerHaptic('selection');
    if (weatherSurface.disabled) {
      const res = setWeatherGlassDisabled(false, user);
      setWeatherSurface(res.state);
      emitStatusCapsule(
        tx(lang, '실시간 날씨 글래스를 켰어요', 'Live weather glass enabled')
      );
      return;
    }

    if (!canToggleWeatherGlass) {
      if (isSiteDemo || user?.isSampleDemo) {
        emitStatusCapsule(
          tx(
            lang,
            '클린 글래스 전환은 로그인한 Pro 계정에서 쓸 수 있어요',
            'Sign in with a Pro account to use Clean Glass'
          )
        );
        return;
      }
      if (typeof onRequestPremiumFeature === 'function') {
        onRequestPremiumFeature('weather_glass_control', () => {
          const unlocked = setWeatherGlassDisabled(true, {
            ...(user || {}),
            isPremium: true,
          });
          setWeatherSurface(unlocked.state);
          emitStatusCapsule(
            tx(lang, '클린 글래스로 바꿨어요', 'Switched to Clean Glass')
          );
        });
      } else {
        onOpenProSubscription?.();
      }
      return;
    }

    const res = setWeatherGlassDisabled(true, user);
    setWeatherSurface(res.state);
    if (res.allowed) {
      emitStatusCapsule(
        tx(lang, '클린 글래스로 바꿨어요', 'Switched to Clean Glass')
      );
    }
  };
  const isAdminUser =
    user?.role === 'admin' ||
    user?.username === 'admin' ||
    hasUserPermission(user, 'admin:manage_roles');
  const canOpenMegascansLab = isAdminUser && canAccessAdminMegascansLab(user);
  const isSiteDemo = isSiteDemoUser(user);
  const isSampleAccount = Boolean(user?.isSampleDemo || isSiteDemo);
  const isEmbedDemo = isLiveAppEmbedSession() && isSampleAccount;
  // 샘플 체험 계정에서는 비밀번호 변경과 계정 삭제 항목을 숨깁니다.
  const canChangePassword = !isSampleAccount && !isEmbedDemo;
  const canDeleteAccount = !isSampleAccount && !isEmbedDemo;
  const [economyState, setEconomyState] = useState(() => loadStoredEconomyState());
  const [adminCurrencyInput, setAdminCurrencyInput] = useState(() =>
    String(loadStoredEconomyState().iBalance ?? 0)
  );
  const [rbacOverview, setRbacOverview] = useState(null);
  const [rbacSelectedRole, setRbacSelectedRole] = useState('site_demo');
  const [rbacSaving, setRbacSaving] = useState(false);
  const [passwordSectionOpen, setPasswordSectionOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const canManageLinkedAccounts = Boolean(user) && !user?.isSampleDemo && !isSiteDemo;
  // Native push is not wired yet: hide notification toggles inside the iOS/Android app.
  const [isNativeShell, setIsNativeShell] = useState(() => isNativeCapacitorShellSync());
  useEffect(() => {
    let active = true;
    void isNativeCapacitorApp().then((native) => {
      if (active && native) setIsNativeShell(true);
    });
    return () => {
      active = false;
    };
  }, []);
  const showNotificationSettings = shouldShowNotificationSettings({
    canManageAccount: canManageLinkedAccounts,
    isNativeShell,
  });
  const [providersState, setProvidersState] = useState(() => ({
    loaded: false,
    hasPassword: (user?.authProvider || 'email') === 'email',
    canUnlinkGoogle: false,
    providers: Array.isArray(user?.linkedProviders) ? user.linkedProviders : [],
  }));
  const [googleOAuthCodeFlowEnabled, setGoogleOAuthCodeFlowEnabled] = useState(false);
  const [confirmUnlinkGoogle, setConfirmUnlinkGoogle] = useState(false);
  const [unlinkingGoogle, setUnlinkingGoogle] = useState(false);
  const [notifRetryNonce, setNotifRetryNonce] = useState(0);
  const [notifPrefs, setNotifPrefs] = useState(() => ({
    loaded: false,
    prefsKnown: false,
    saving: false,
    dailyWeatherEnabled: false,
    dailyWeatherHourKst: 7,
    sleeperWeeklyEnabled: false,
    subscriptionCount: 0,
    vapidPublicKey: null,
    dailyWeatherLive: false,
  }));

  useEffect(() => {
    if (!canDeleteAccount || !user || !(Number(user?.id) > 0)) {
      setHasSharedClosetGarments(false);
      return undefined;
    }
    let active = true;
    setHasSharedClosetGarments(false);
    apiFetch('/closets', { timeoutMs: 3500 })
      .then((res) => {
        if (!active || !res || typeof res !== 'object') return;
        const found =
          Array.isArray(res.realClosets) &&
          res.realClosets.some(
            (c) =>
              c?.closetType === 'shared' &&
              Number(c?.memberCount || 0) > 1 &&
              Number(c?.myItemCount || 0) > 0
          );
        setHasSharedClosetGarments(Boolean(found));
      })
      .catch(() => {
        if (active) setHasSharedClosetGarments(false);
      });
    return () => {
      active = false;
    };
  }, [canDeleteAccount, user?.id]);

  useEffect(() => {
    let active = true;
    getOfflineQueueCount()
      .then((c) => {
        if (active) setQueueCount(c);
      })
      .catch(() => {
        if (active) setQueueCount(0);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!showNotificationSettings) return undefined;
    let active = true;
    apiFetch('/notifications/prefs', { timeoutMs: 3500 })
      .then((res) => {
        if (!active) return;
        if (
          !res ||
          typeof res !== 'object' ||
          res._fromOfflineCache ||
          !res.prefs ||
          typeof res.prefs !== 'object'
        ) {
          setNotifPrefs((prev) => ({ ...prev, loaded: true, prefsKnown: false }));
          return;
        }
        const p = res.prefs;
        setNotifPrefs({
          loaded: true,
          prefsKnown: true,
          saving: false,
          dailyWeatherEnabled: Boolean(p.dailyWeatherEnabled),
          dailyWeatherHourKst: Number(p.dailyWeatherHourKst ?? 7),
          sleeperWeeklyEnabled: Boolean(p.sleeperWeeklyEnabled),
          subscriptionCount: Number(p.subscriptionCount || 0),
          vapidPublicKey: res.vapidPublicKey || null,
          dailyWeatherLive: Boolean(res.dailyWeatherLive),
        });
      })
      .catch(() => {
        if (active) setNotifPrefs((prev) => ({ ...prev, loaded: true, prefsKnown: false }));
      });
    return () => {
      active = false;
    };
  }, [showNotificationSettings, notifRetryNonce]);

  const registerWebPushIfAvailable = async (vapidPublicKey) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    let timerId;
    try {
      let permission = window.Notification.permission;
      if (permission === 'default') {
        permission = await window.Notification.requestPermission();
      }
      if (permission !== 'granted') return false;
      if (!vapidPublicKey || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        return false;
      }
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => {
          timerId = window.setTimeout(() => resolve(null), 3000);
        }),
      ]);
      if (!registration) return false;
      const padding = '='.repeat((4 - (vapidPublicKey.length % 4)) % 4);
      const base64 = (vapidPublicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
      const raw = window.atob(base64);
      const keyArray = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) {
        keyArray[i] = raw.charCodeAt(i);
      }
      const existingSub = await registration.pushManager.getSubscription();
      const subscription =
        existingSub ||
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyArray,
        }));
      const json = subscription.toJSON();
      if (json?.endpoint) {
        const subRes = await apiFetch('/notifications/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            endpoint: json.endpoint,
            keys: json.keys || {},
            platform: 'web',
          }),
        });
        const subscribed = Boolean(subRes?.ok === true && !subRes?.offlineQueued);
        // The server now ties this device to the signed-in member, so an old sign-out mark ends here.
        if (subscribed) await clearPushSignedOut();
        return subscribed;
      }
      return false;
    } catch {
      // Preference still saves cleanly even when browser push or VAPID is unavailable
      return false;
    } finally {
      if (timerId !== undefined) window.clearTimeout(timerId);
    }
  };

  const handleToggleNotification = async (field) => {
    if (
      notifPrefs.saving ||
      !notifPrefs.prefsKnown ||
      (field !== 'daily_weather' && field !== 'sleeper_weekly')
    ) {
      return;
    }
    // 아직 보내지 않는 알림은 새로 켤 수 없고, 켜 둔 것은 끌 수 있어요.
    if (
      (field === 'sleeper_weekly' && !notifPrefs.sleeperWeeklyEnabled) ||
      (field === 'daily_weather' && !notifPrefs.dailyWeatherEnabled && !notifPrefs.dailyWeatherLive)
    ) {
      return;
    }
    const nextDaily =
      field === 'daily_weather' ? !notifPrefs.dailyWeatherEnabled : notifPrefs.dailyWeatherEnabled;
    const nextSleeper =
      field === 'sleeper_weekly' ? !notifPrefs.sleeperWeeklyEnabled : notifPrefs.sleeperWeeklyEnabled;
    const enabling = field === 'daily_weather' && nextDaily;

    setNotifPrefs((prev) => ({
      ...prev,
      saving: true,
      dailyWeatherEnabled: nextDaily,
      sleeperWeeklyEnabled: nextSleeper,
    }));
    triggerHaptic('selection');

    let pushRegistered = false;
    const revertNotifPrefs = () => {
      setNotifPrefs((prev) => ({
        ...prev,
        saving: false,
        dailyWeatherEnabled:
          field === 'daily_weather' ? !nextDaily : prev.dailyWeatherEnabled,
        sleeperWeeklyEnabled:
          field === 'sleeper_weekly' ? !nextSleeper : prev.sleeperWeeklyEnabled,
        ...(pushRegistered
          ? { subscriptionCount: Math.max(1, Number(prev.subscriptionCount || 0)) }
          : {}),
      }));
      triggerHaptic('warning');
    };
    const notUpdatedMessage = () =>
      enabling
        ? tx(
            lang,
            '연결되면 다시 시도해 주세요. 알림이 아직 켜지지 않았어요.',
            'Try again when online. Alerts are not on yet.'
          )
        : tx(
            lang,
            '연결되면 다시 시도해 주세요. 알림 설정이 아직 바뀌지 않았어요.',
            'Try again when online. Notification setting was not changed yet.'
          );
    try {
      if (enabling && notifPrefs.vapidPublicKey) {
        pushRegistered = await registerWebPushIfAvailable(notifPrefs.vapidPublicKey);
      }
      const patchBody =
        field === 'daily_weather'
          ? { dailyWeatherEnabled: nextDaily }
          : { sleeperWeeklyEnabled: nextSleeper };
      const res = await apiFetch('/notifications/prefs', {
        method: 'PUT',
        body: JSON.stringify(patchBody),
      });
      if (res?.offlineQueued) {
        revertNotifPrefs();
        emitStatusCapsule(notUpdatedMessage());
        return;
      }
      const saved = res?.prefs || {};
      const savedSubscriptionCount = Number(
        saved.subscriptionCount ?? notifPrefs.subscriptionCount ?? 0
      );
      setNotifPrefs((prev) => ({
        ...prev,
        loaded: true,
        prefsKnown: true,
        saving: false,
        dailyWeatherEnabled:
          saved.dailyWeatherEnabled !== undefined ? Boolean(saved.dailyWeatherEnabled) : nextDaily,
        sleeperWeeklyEnabled:
          saved.sleeperWeeklyEnabled !== undefined ? Boolean(saved.sleeperWeeklyEnabled) : nextSleeper,
        subscriptionCount: pushRegistered
          ? Math.max(1, savedSubscriptionCount)
          : savedSubscriptionCount,
      }));
      emitStatusCapsule(
        !enabling
          ? tx(lang, '알림 설정을 껐어요', 'Notification paused')
          : pushRegistered || savedSubscriptionCount > 0
            ? tx(lang, '알림 설정을 켰어요', 'Notification enabled')
            : tx(
                lang,
                '설정은 저장했지만 이 기기로는 알림이 오지 않아요. 브라우저 알림 권한을 확인해 주세요.',
                'Saved, but alerts cannot reach this device. Check the browser notification permission.'
              )
      );
    } catch (err) {
      revertNotifPrefs();
      emitStatusCapsule(
        err?.isBackendUnavailable
          ? notUpdatedMessage()
          : localizeApiMessage(err?.message, lang) ||
              tx(lang, '알림 설정을 저장하지 못했어요', 'Could not save notification preference')
      );
    }
  };

  useEffect(() => {
    if (!canManageLinkedAccounts || isAdminUser) return undefined;
    let active = true;
    Promise.all([
      apiFetch('/auth/providers').catch(() => null),
      apiFetch('/auth/config', { timeoutMs: 3500 }).catch(() => null),
    ]).then(([provRes, cfgRes]) => {
      if (!active) return;
      if (provRes && typeof provRes === 'object') {
        setProvidersState({
          loaded: true,
          hasPassword: Boolean(provRes.hasPassword),
          canUnlinkGoogle: Boolean(provRes.canUnlinkGoogle),
          providers: Array.isArray(provRes.providers) ? provRes.providers : [],
        });
      } else {
        setProvidersState((prev) => ({ ...prev, loaded: true }));
      }
      if (cfgRes && typeof cfgRes === 'object') {
        setGoogleOAuthCodeFlowEnabled(Boolean(cfgRes.googleOAuthCodeFlowEnabled));
      }
    });
    return () => {
      active = false;
    };
  }, [canManageLinkedAccounts, isAdminUser]);

  const googleIdentity = providersState.providers.find((p) => p?.provider === 'google') || null;

  const handleLinkGoogleAccount = () => {
    if (!googleOAuthCodeFlowEnabled || typeof window === 'undefined') return;
    triggerHaptic('selection');
    const appBase = detectAppBasePath();
    const returnTo = toAppPath('/', appBase);
    const startUrl = buildGoogleOAuthStartUrl({
      returnTo,
      mode: 'link',
      apiBaseUrl: getConfiguredApiBaseUrl() || '/api',
    });
    void openExternalOAuthUrl(startUrl);
  };

  const handleUnlinkGoogleAccount = async () => {
    if (unlinkingGoogle || !providersState.canUnlinkGoogle) return;
    setUnlinkingGoogle(true);
    try {
      await apiFetch('/auth/providers/google', { method: 'DELETE' });
      const refreshed = await apiFetch('/auth/providers').catch(() => null);
      if (refreshed && typeof refreshed === 'object') {
        setProvidersState({
          loaded: true,
          hasPassword: Boolean(refreshed.hasPassword),
          canUnlinkGoogle: Boolean(refreshed.canUnlinkGoogle),
          providers: Array.isArray(refreshed.providers) ? refreshed.providers : [],
        });
      } else {
        setProvidersState((prev) => ({
          ...prev,
          canUnlinkGoogle: false,
          providers: prev.providers.filter((p) => p?.provider !== 'google'),
        }));
      }
      setConfirmUnlinkGoogle(false);
      triggerHaptic('light');
      emitStatusCapsule(
        tx(lang, 'Google 계정 연결이 해제되었습니다', 'Google account unlinked')
      );
    } catch (err) {
      triggerHaptic('warning');
      emitStatusCapsule(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, 'Google 연결 해제에 실패했습니다', 'Failed to unlink Google account')
      );
    } finally {
      setUnlinkingGoogle(false);
    }
  };

  useEffect(() => {
    if (!isAdminUser || typeof window === 'undefined') return undefined;
    const syncEconomy = (ev) => {
      const next = ev?.detail || loadStoredEconomyState();
      setEconomyState(next);
      setAdminCurrencyInput(String(next.iBalance ?? 0));
    };
    window.addEventListener(ECONOMY_STATE_EVENT, syncEconomy);
    return () => window.removeEventListener(ECONOMY_STATE_EVENT, syncEconomy);
  }, [isAdminUser]);

  useEffect(() => {
    if (!isAdminUser) return undefined;
    let active = true;
    apiFetch('/admin/roles')
      .then((data) => {
        if (active && data?.roles) {
          setRbacOverview(data);
        }
      })
      .catch(() => {
        // Admin RBAC overview unavailable in offline mode
      });
    return () => {
      active = false;
    };
  }, [isAdminUser]);

  const handleToggleRolePermission = async (roleCode, permCode) => {
    if (!rbacOverview || rbacSaving) return;
    const targetRole = rbacOverview.roles.find((r) => r.code === roleCode);
    if (!targetRole) return;
    const hasPerm = targetRole.permissions.includes(permCode);
    const nextPerms = hasPerm
      ? targetRole.permissions.filter((p) => p !== permCode)
      : [...targetRole.permissions, permCode];
    setRbacSaving(true);
    try {
      const res = await apiFetch(`/admin/roles/${encodeURIComponent(roleCode)}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissions: nextPerms }),
      });
      setRbacOverview((prev) =>
        prev
          ? {
              ...prev,
              roles: prev.roles.map((r) =>
                r.code === roleCode
                  ? { ...r, permissions: Array.isArray(res?.permissions) ? res.permissions : nextPerms }
                  : r
              ),
            }
          : prev
      );
      emitStatusCapsule(tx(lang, '역할 권한이 저장되었습니다', 'Role permissions updated'));
    } catch (err) {
      emitStatusCapsule(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '권한 변경 실패', 'Failed to update permissions')
      );
    } finally {
      setRbacSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (changingPassword) return;
    setPasswordError('');

    if (!currentPassword) {
      setPasswordError(tx(lang, '현재 비밀번호를 입력해 주세요.', 'Enter your current password.'));
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setPasswordError(
        tx(
          lang,
          '새 비밀번호는 6자 이상 128자 이하로 입력해 주세요.',
          'New password must be 6–128 characters.'
        )
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(
        tx(lang, '새 비밀번호 확인이 일치하지 않습니다.', 'New passwords do not match.')
      );
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError(
        tx(
          lang,
          '새 비밀번호는 현재 비밀번호와 다르게 설정해 주세요.',
          'New password must differ from current password.'
        )
      );
      return;
    }

    const passwordAuthContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
    setChangingPassword(true);
    try {
      const res = await apiFetch('/auth/password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      if (!isOfflineAuthContextSameMember(passwordAuthContext)) return;
      if (res?.token) {
        setStoredToken(res.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordError('');
      setPasswordSectionOpen(false);
      triggerHaptic('success');
      emitStatusCapsule(
        res?.mcpAppsRevoked
          ? tx(
              lang,
              '비밀번호를 변경했어요. 다른 기기는 로그아웃되었고, 연결한 외부 AI 앱도 다시 연결해야 해요.',
              'Password updated. Other devices were signed out, and connected AI apps need to be connected again.'
            )
          : tx(
              lang,
              '비밀번호를 변경했어요. 다른 기기는 로그아웃되었어요.',
              'Password updated. Other devices were signed out.'
            )
      );
    } catch (err) {
      if (!isOfflineAuthContextSameMember(passwordAuthContext)) return;
      triggerHaptic('warning');
      setPasswordError(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '비밀번호 변경에 실패했습니다.', 'Failed to change password.')
      );
    } finally {
      setChangingPassword(false);
    }
  };

  const handleChangeUserRole = async (targetUserId, nextRoleCode) => {
    if (!rbacOverview || rbacSaving) return;
    setRbacSaving(true);
    try {
      await apiFetch(`/admin/users/${encodeURIComponent(String(targetUserId))}/role`, {
        method: 'PUT',
        body: JSON.stringify({ roleCode: nextRoleCode }),
      });
      setRbacOverview((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) =>
                Number(u.id) === Number(targetUserId) ? { ...u, role: nextRoleCode } : u
              ),
            }
          : prev
      );
      emitStatusCapsule(tx(lang, '사용자 권한이 변경되었습니다', 'User role updated'));
    } catch (err) {
      emitStatusCapsule(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '사용자 역할 변경 실패', 'Failed to update user role')
      );
    } finally {
      setRbacSaving(false);
    }
  };

  const handleThemeSelect = (nextPref, event) => {
    triggerHaptic('selection');
    runCircularThemeTransition({
      event,
      applyTheme: () => {
        setThemePref(nextPref);
        applyThemePreference(nextPref);
      },
    });
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await flushPendingOfflineSync();
      const left = await getOfflineQueueCount();
      setQueueCount(left);
      emitStatusCapsule(
        left > 0
          ? tx(
              lang,
              `아직 ${left}건을 보내지 못했어요. 잠시 후 다시 시도해 주세요.`,
              `${left} change(s) not sent yet. Try again in a moment.`
            )
          : tx(lang, '동기화 완료', 'Sync complete')
      );
    } catch (err) {
      emitStatusCapsule(
        localizeApiMessage(err?.message, lang) || tx(lang, '동기화 오류', 'Sync failed')
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleLogoutClick = async () => {
    if (checkingLogout) return;
    if (user?.isSampleDemo || isSiteDemo) {
      onClose?.();
      onLogout?.();
      return;
    }
    const memberId = normalizeDeviceMemberId(user?.id);
    if (!memberId) {
      onClose?.();
      onLogout?.();
      return;
    }
    setCheckingLogout(true);
    try {
      const decision = await resolveManualSignOutDecision(memberId);
      // Another member may have signed in while this waited: the press was not theirs.
      if (shownMemberIdRef.current !== memberId) return;
      if (decision.action === 'confirm' && decision.count > 0) {
        setLogoutLookConfirmUnconfirmed(false);
        setLogoutLookConfirmCount(decision.count);
        return;
      }
      if (decision.action === 'unconfirmed') {
        setLogoutLookConfirmCount(0);
        setLogoutLookConfirmUnconfirmed(true);
        return;
      }
      onClose?.();
      onLogout?.({ keepLookAlbum: decision.action === 'proceed_keep' });
    } finally {
      setCheckingLogout(false);
    }
  };

  const handleImmediatePermanentDelete = async () => {
    const deleteAuthContext = captureOfflineAuthContext({ getAuthTokenFn: getStoredToken });
    const requestReload = () => {
      setConfirmDeleteStep(false);
      emitStatusCapsule(localizeApiMessage(ACCOUNT_CHANGED.error, lang));
    };
    if (String(user?.id) !== deleteAuthContext.memberId || !isOfflineAuthContextSameMember(deleteAuthContext)) {
      requestReload();
      return;
    }
    const deletingOwnerId = normalizeDeviceMemberId(user?.id);
    const deletingSessionRef = getCurrentSessionRef();
    setDeleting(true);
    try {
      if (!user?.isSampleDemo) {
        const res = await apiFetch('/auth/account', {
          method: 'DELETE',
          body: JSON.stringify({ confirmPermanentDelete: true, expectedMemberId: Number(user.id) }),
        });
        if (res?.ok !== true || res?.purged !== true) {
          if (!isOfflineAuthContextSameMember(deleteAuthContext)) return;
          triggerHaptic('warning');
          emitStatusCapsule(localizeApiMessage(ACCOUNT_DELETE_UNCONFIRMED_MESSAGE, lang));
          return;
        }
        if (!isOfflineAuthContextSameMember(deleteAuthContext)) {
          let earlyLookDeleteOk = true;
          if (deletingOwnerId) {
            try {
              const earlyRes = await clearMemberLooksOnAccountDeletion(deletingOwnerId, {
                closedRef: deletingSessionRef,
              });
              earlyLookDeleteOk = Boolean(earlyRes && earlyRes.ok);
            } catch {
              earlyLookDeleteOk = false;
            }
          } else {
            earlyLookDeleteOk = false;
          }
          emitStatusCapsule(
            earlyLookDeleteOk
              ? tx(lang, '이전 계정이 삭제되었습니다', 'The earlier account was deleted')
              : tx(
                  lang,
                  '이 기기의 사진을 지우지 못했어요. 브라우저 설정에서 사이트 데이터를 지워 주세요.',
                  "Photos on this device could not be deleted. Clear this site's data in the browser settings."
                )
          );
          return;
        }
      }
      let lookDeleteResult = { ok: true, deleted: 0 };
      if (!user?.isSampleDemo) {
        if (deletingOwnerId) {
          try {
            const res = await clearMemberLooksOnAccountDeletion(deletingOwnerId, {
              closedRef: deletingSessionRef,
            });
            lookDeleteResult =
              res && typeof res.ok === 'boolean'
                ? { ok: res.ok, deleted: Number(res.deleted) || 0 }
                : { ok: false, deleted: 0 };
          } catch {
            // 사진첩 삭제 오류가 나머지 계정 삭제 정리를 막지 않게 한다.
            lookDeleteResult = { ok: false, deleted: 0 };
          }
        } else {
          lookDeleteResult = { ok: false, deleted: 0 };
        }
      }
      const { finished } = await purgeAllLocalUserData({
        isTarget: () => isOfflineAuthContextSameMember(deleteAuthContext),
      });
      if (!finished) {
        emitStatusCapsule(
          !lookDeleteResult.ok
            ? tx(
                lang,
                '이 기기의 사진을 지우지 못했어요. 브라우저 설정에서 사이트 데이터를 지워 주세요.',
                "Photos on this device could not be deleted. Clear this site's data in the browser settings."
              )
            : tx(lang, '이전 계정이 삭제되었습니다', 'The earlier account was deleted')
        );
        return;
      }
      triggerHaptic('heavy');
      emitStatusCapsule(
        !lookDeleteResult.ok
          ? tx(
              lang,
              '계정은 삭제했어요. 이 기기의 피팅 사진은 지우지 못했어요. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요.',
              "Your account was deleted. The fitting photos on this device couldn't be deleted. Please clear this site's data in your browser settings."
            )
          : lookDeleteResult.deleted > 0
            ? tx(
                lang,
                '계정이 삭제되었습니다. 이 기기의 피팅 사진도 지웠어요. 다른 기기에 남긴 사진은 그 기기에서 직접 지워 주세요.',
                'Account deleted. Fitting photos on this device were deleted too. Please delete any photos kept on other devices directly on those devices.'
              )
            : tx(lang, '계정이 삭제되었습니다.', 'Account deleted.')
      );
      onAccountDeleted?.();
    } catch (err) {
      if (err?.data?.code === ACCOUNT_CHANGED.code || !isOfflineAuthContextSameMember(deleteAuthContext)) {
        requestReload();
        return;
      }
      emitStatusCapsule(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '계정 삭제 오류', 'Failed to delete account')
      );
    } finally {
      setDeleting(false);
    }
  };

  const subTypeText =
    lang === 'en'
      ? translateSubTypeLabel(skinProfile?.subTypeLabelKo, skinProfile?.personalColor)
      : skinProfile?.subTypeLabelKo || '가을 웜 뮤트';
  const hasMeasuredValue = (v) =>
    v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) > 0;
  const isRealMember = Boolean(user && !user.isSampleDemo);
  const isHeightEstimated = isRealMember && !hasMeasuredValue(user?.heightCm);
  const isWeightEstimated = isRealMember && !hasMeasuredValue(user?.weightKg);
  const estimatedLabel = tx(lang, '추정', 'estimated');
  const bodyMeasureSuffix = bodySpec
    ? ` · ${bodySpec.heightCm}cm${isHeightEstimated ? ` ${estimatedLabel}` : ''} · ${bodySpec.weightKg}kg${isWeightEstimated ? ` ${estimatedLabel}` : ''}`
    : '';
  const bodyMeasureSlashSuffix = bodySpec
    ? ` · ${bodySpec.heightCm}cm${isHeightEstimated ? ` ${estimatedLabel}` : ''} / ${bodySpec.weightKg}kg${isWeightEstimated ? ` ${estimatedLabel}` : ''}`
    : '';

  return (
    <div className="hig-item-detail-body">
      {/* User Summary + Role Badge + Official iNVTRY Brand Signature */}
      <div className="hig-sheet-card">
        <div className="hig-sheet-row-between">
          <div>
            <div className="hig-headline">
              {localizeUserName(user?.displayName, lang) || tx(lang, '사용자', 'Member')}
            </div>
            <div className="hig-caption tabular-nums">
              @{user?.username || 'wardrobe'}
              {bodyMeasureSuffix}
            </div>
            <div className="hig-caption" style={{ marginTop: 4, fontWeight: 620 }}>
              <ShieldCheck size={12} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
              {lang === 'en'
                ? user?.roleMeta?.nameEn || (isSiteDemo ? 'Site Demo Role' : user?.role || 'Member')
                : user?.roleMeta?.nameKo || (isSiteDemo ? '사이트 데모 권한' : user?.role || '일반 회원')}
              {user?.isPremium && !isSiteDemo ? (
                <span
                  style={{
                    marginLeft: 6,
                    padding: '2px 7px',
                    borderRadius: 999,
                    fontSize: 10.5,
                    fontWeight: 700,
                    background: theme === 'dark' ? '#f5f5f7' : '#1d1d1f',
                    color: theme === 'dark' ? '#111113' : '#ffffff',
                  }}
                >
                  {user?.subscriptionSource === 'cbt_free'
                    ? tx(lang, '프리미엄 · CBT', 'Premium · CBT')
                    : tx(lang, '프리미엄', 'Premium')}
                </span>
              ) : null}
            </div>
          </div>
          <BrandLogo effectiveTheme={theme} className="is-compact" alt="iNVTRY" />
        </div>
        {!isSiteDemo && (onOpenProSubscription || onRequestPremiumFeature) && (
          <button
            type="button"
            className="hig-secondary-btn"
            data-account-pro-billing-btn="true"
            data-account-cbt-upgrade-btn="true"
            style={{ width: '100%', marginTop: 12, justifyContent: 'space-between' }}
            onClick={() => {
              if (onOpenProSubscription) {
                onClose?.();
                onOpenProSubscription();
              } else {
                onRequestPremiumFeature?.('general');
              }
            }}
          >
            <span>
              {user?.isPremium
                ? tx(lang, '멤버십 · AI 사용량 확인', 'Membership & AI Usage')
                : tx(lang, '멤버십 · AI 사용량 및 Pro 업그레이드', 'Membership, AI Usage & Pro')}
            </span>
            <span style={{ fontSize: 11, fontWeight: 700 }}>
              {user?.isPremium ? tx(lang, 'Pro', 'Pro') : tx(lang, '보기', 'View')}
            </span>
          </button>
        )}
        {isSiteDemo && (
          <div className="hig-caption" style={{ marginTop: 8, opacity: 0.85 }}>
            {tx(
              lang,
              '사이트 데모 전용 계정입니다. 샘플 옷장 둘러보기, 가상 피팅, 통계 체험이 가능하며 저장·삭제·AI 합성은 제한됩니다.',
              'Mapped to the Site Demo role. Browse the sample wardrobe, try on outfits, and view stats while write/delete/AI synthesis remain protected.'
            )}
          </div>
        )}
      </div>

      {/* Phase 2: Always-On 옷장 AI 커넥터 (OpenRouter PKCE · Pro AI 크레딧 · Remote MCP) */}
      {canManageLinkedAccounts && (
        <AiConnectorSettingsPanel
          lang={lang}
          onOpenClosetAi={
            onOpenClosetAi
              ? () => {
                  onClose?.();
                  onOpenClosetAi();
                }
              : undefined
          }
        />
      )}

      {/* Admin Dedicated Management Page Entry */}
      {isAdminUser && onOpenAdminPage && (
        <div className="hig-sheet-card" data-admin-page-shortcut="true">
          <div className="hig-sheet-row-between" style={{ gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={16} />
              <div>
                <div className="hig-body" style={{ fontWeight: 700 }}>
                  {tx(lang, '관리자 권한 관리 페이지', 'Admin Access Management Page')}
                </div>
                <div className="hig-caption">
                  {tx(
                    lang,
                    '사용자별 메뉴 접근 권한 및 메뉴 내 개별 버튼 권한을 설정합니다.',
                    'Configure per-user menu access and per-menu button permissions.'
                  )}
                </div>
              </div>
            </div>
            <button
              id="settings-open-admin-page-btn"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                triggerHaptic('selection');
                onClose?.();
                onOpenAdminPage?.();
              }}
            >
              <span>{tx(lang, '관리 페이지 열기', 'Open Admin')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Admin Only: Quixel Megascans Three.js PBR & GLB Lab */}
      {canOpenMegascansLab && onOpenMegascansLab && (
        <div className="hig-sheet-card" data-admin-megascans-shortcut="true">
          <div className="hig-sheet-row-between" style={{ gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Box size={16} />
              <div>
                <div className="hig-body" style={{ fontWeight: 700 }}>
                  {tx(lang, 'Quixel Megascans 3D 랩', 'Quixel Megascans 3D Lab')}
                </div>
                <div className="hig-caption">
                  {tx(
                    lang,
                    'Fab.com PBR 텍스처·GLB 드래그&드롭 검증 및 slot.config.json 생성',
                    'Drag & drop Fab.com PBR textures or GLB models to calibrate slots & export config.'
                  )}
                </div>
              </div>
            </div>
            <button
              id="settings-open-megascans-lab-btn"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                triggerHaptic('selection');
                onClose?.();
                onOpenMegascansLab?.();
              }}
            >
              <span>{tx(lang, '3D 랩 열기', 'Open 3D Lab')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Linked Sign-In Accounts (Google OAuth 2.0 PKCE Link / Unlink) */}
      {canManageLinkedAccounts && (
        <div className="hig-sheet-card" data-linked-accounts-card="true">
          <div className="hig-sheet-row-between" style={{ gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Link2 size={15} aria-hidden="true" />
              <div>
                <div className="hig-body" style={{ fontWeight: 680 }}>
                  {tx(lang, '연결된 로그인 계정', 'Linked Sign-In Accounts')}
                </div>
                <div className="hig-caption">
                  {isAdminUser
                    ? tx(
                        lang,
                        '관리자 계정은 보안 정책상 소셜 로그인 연동이 비활성화되어 있습니다.',
                        'Social sign-in linking is disabled for administrator accounts by security policy.'
                      )
                    : tx(
                        lang,
                        'Google 계정을 연결하면 한 번의 터치로 안전하게 로그인할 수 있습니다.',
                        'Connect Google to sign in securely with a single tap.'
                      )}
                </div>
              </div>
            </div>
          </div>

          {!isAdminUser && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginTop: 10,
                paddingTop: 10,
                borderTop: '1px solid var(--border-subtle, rgba(128,128,128,0.16))',
              }}
            >
              <div className="hig-sheet-row-between" style={{ gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    style={{ flexShrink: 0 }}
                  >
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#34A853"
                      d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                    />
                  </svg>
                  <div style={{ minWidth: 0 }}>
                    <div className="hig-body" style={{ fontWeight: 640 }}>
                      Google
                    </div>
                    <div
                      className="hig-caption tabular-nums"
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {!providersState.loaded
                        ? tx(lang, '연동 상태 확인 중…', 'Checking status…')
                        : googleIdentity
                          ? googleIdentity.email
                            ? tx(
                                lang,
                                `연결됨 · ${googleIdentity.email}`,
                                `Connected · ${googleIdentity.email}`
                              )
                            : tx(lang, '연결됨', 'Connected')
                          : tx(lang, '연결되지 않음', 'Not connected')}
                    </div>
                  </div>
                </div>

                {googleIdentity ? (
                  confirmUnlinkGoogle ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={unlinkingGoogle}
                        onClick={() => setConfirmUnlinkGoogle(false)}
                      >
                        <span>{tx(lang, '취소', 'Cancel')}</span>
                      </button>
                      <button
                        id="settings-confirm-unlink-google-btn"
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={unlinkingGoogle}
                        onClick={handleUnlinkGoogleAccount}
                      >
                        <span>
                          {unlinkingGoogle
                            ? tx(lang, '해제 중…', 'Unlinking…')
                            : tx(lang, '해제 확인', 'Confirm')}
                        </span>
                      </button>
                    </div>
                  ) : (
                    <button
                      id="settings-unlink-google-btn"
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!providersState.canUnlinkGoogle || unlinkingGoogle}
                      onClick={() => setConfirmUnlinkGoogle(true)}
                      style={{ flexShrink: 0 }}
                    >
                      <Unlink size={14} aria-hidden="true" />
                      <span>{tx(lang, '연결 해제', 'Unlink')}</span>
                    </button>
                  )
                ) : (
                  <button
                    id="settings-link-google-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!providersState.loaded || !googleOAuthCodeFlowEnabled}
                    onClick={handleLinkGoogleAccount}
                    style={{ flexShrink: 0 }}
                  >
                    <Link2 size={14} aria-hidden="true" />
                    <span>{tx(lang, 'Google 계정 연결', 'Connect Google')}</span>
                  </button>
                )}
              </div>

              {providersState.loaded && googleIdentity && !providersState.canUnlinkGoogle && (
                <div className="hig-caption" style={{ opacity: 0.78 }}>
                  {tx(
                    lang,
                    '유일한 로그인 수단인 Google 계정은 계정 보호를 위해 연결을 해제할 수 없습니다.',
                    'Google is your only sign-in method and cannot be unlinked.'
                  )}
                </div>
              )}

              {providersState.loaded && !googleIdentity && !googleOAuthCodeFlowEnabled && (
                <div className="hig-caption" style={{ opacity: 0.78 }}>
                  {tx(
                    lang,
                    '현재 서버 환경에 Google OAuth 설정이 아직 활성화되지 않았습니다.',
                    'Google OAuth linking is not enabled on this server environment yet.'
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Password Change (guarded by btn:account:password) */}
      {canChangePassword && (
        <div className="hig-sheet-card" data-password-change-card="true">
          <div className="hig-sheet-row-between">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={15} />
              <div>
                <div className="hig-body" style={{ fontWeight: 680 }}>
                  {tx(lang, '비밀번호 변경', 'Change Password')}
                </div>
                <div className="hig-caption">
                  {tx(
                    lang,
                    '변경 즉시 기존 기기의 로그인 세션이 모두 만료됩니다.',
                    'Updating revokes all existing sessions across devices.'
                  )}
                </div>
              </div>
            </div>
            <button
              id="settings-toggle-password-btn"
              type="button"
              className={`btn ${passwordSectionOpen ? 'btn-secondary' : 'btn-primary'} btn-sm`}
              onClick={() => {
                if (!passwordSectionOpen && !guardUserPermission(user, 'btn:account:password')) {
                  return;
                }
                setPasswordSectionOpen((v) => !v);
                setPasswordError('');
              }}
            >
              <span>
                {passwordSectionOpen ? tx(lang, '닫기', 'Close') : tx(lang, '변경', 'Change')}
              </span>
            </button>
          </div>

          {passwordSectionOpen && (
            <form
              onSubmit={handleChangePassword}
              style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}
              noValidate
            >
              <input
                id="settings-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={tx(lang, '현재 비밀번호', 'Current password')}
                className="hig-native-input"
                required
              />
              <input
                id="settings-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={tx(lang, '새 비밀번호 (6자 이상)', 'New password (6+ chars)')}
                className="hig-native-input"
                required
              />
              <input
                id="settings-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={tx(lang, '새 비밀번호 확인', 'Confirm new password')}
                className="hig-native-input"
                required
              />

              {passwordError && (
                <div
                  role="alert"
                  className="hig-caption"
                  style={{ color: 'var(--accent-danger, #c62828)', fontWeight: 600 }}
                >
                  {passwordError}
                </div>
              )}

              <button
                id="settings-change-password-btn"
                type="submit"
                disabled={changingPassword}
                className="btn btn-primary btn-sm btn-full"
              >
                <span>
                  {changingPassword
                    ? tx(lang, '변경 중…', 'Updating…')
                    : tx(lang, '새 비밀번호 저장', 'Save New Password')}
                </span>
              </button>
            </form>
          )}
        </div>
      )}

      {/* 1-Tap Shortcut to Photo · Skin Tone · Body Profile */}
      <div className="hig-sheet-card">
        <div className="hig-sheet-row-between">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              className="hig-profile-quick-swatch"
              style={{
                width: 28,
                height: 28,
                backgroundColor: skinProfile?.skinToneHex || '#DFBA9B',
              }}
            />
            <div>
              <div className="hig-body" style={{ fontWeight: 680 }}>
                {tx(lang, '사진 · 피부톤 · 체형 설정', 'Photo, Skin Tone & Body Profile')}
              </div>
              <div className="hig-caption tabular-nums">
                {subTypeText} · {skinProfile?.skinToneHex || '#DFBA9B'}
                {bodyMeasureSlashSuffix}
              </div>
            </div>
          </div>
        </div>

        <div className="account-profile-shortcut-actions">
          <button
            id="settings-open-profile-btn"
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              onClose?.();
              onOpenProfile?.('skin');
            }}
          >
            <Palette size={14} />
            <span>{tx(lang, '본인 사진 변경 · 피부톤', 'Change Photo & Skin')}</span>
          </button>
          <button
            id="settings-open-body-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              onClose?.();
              onOpenProfile?.('body');
            }}
          >
            <SlidersHorizontal size={14} />
            <span>{tx(lang, '체형 설정', 'Body Profile')}</span>
          </button>
        </div>

        {canManageLinkedAccounts && (
          <AiConsentSettingRow
            user={user}
            lang={lang}
            theme={theme}
            onUserUpdated={onUserUpdated}
          />
        )}
      </div>

      {/* Explicit 2-Pill Language Switcher (한국어 / English) */}
      <div className="hig-sheet-card">
        <div className="hig-caption">
          <Globe size={13} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
          {tx(lang, '언어 (Language)', 'Language')}
        </div>
        <div className="hig-grid-2">
          {[
            { key: 'ko', label: lang === 'en' ? 'Korean' : '한국어' },
            { key: 'en', label: 'English' },
          ].map((opt) => (
            <button
              key={opt.key}
              type="button"
              data-lang-btn={opt.key}
              aria-pressed={lang === opt.key}
              className={`btn ${lang === opt.key ? 'btn-primary' : 'btn-secondary'} btn-sm`}
              onClick={() => {
                triggerHaptic('selection');
                onChangeLang?.(opt.key);
              }}
            >
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Bottom Navigation Bar Transparency Control (Default 50%) */}
      <div className="hig-sheet-card" data-nav-opacity-card="true">
        <div className="hig-sheet-row-between" style={{ marginBottom: 8 }}>
          <label htmlFor="settings-nav-opacity-slider" className="hig-caption" style={{ fontWeight: 620 }}>
            {tx(lang, '하단 내비게이션 바 불투명도', 'Bottom Navigation Bar Opacity')}
          </label>
          <span
            className="hig-caption tabular-nums"
            data-nav-opacity-value="true"
            style={{ fontWeight: 720, color: 'var(--ink-primary)' }}
          >
            {Math.round(navOpacity * 100)}%
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input
            id="settings-nav-opacity-slider"
            data-nav-opacity-slider="true"
            type="range"
            min={MIN_NAV_OPACITY}
            max={MAX_NAV_OPACITY}
            step={0.05}
            value={navOpacity}
            aria-label={tx(
              lang,
              '하단 내비게이션 바 불투명도 조절',
              'Adjust bottom navigation bar opacity'
            )}
            onChange={(e) => {
              const nextVal = saveStoredNavOpacity(Number(e.target.value));
              setNavOpacity(nextVal);
            }}
            style={{ flex: 1, accentColor: 'var(--ink-primary)', minHeight: 28 }}
          />
          <button
            type="button"
            data-nav-opacity-reset="true"
            className="btn btn-secondary btn-sm tabular-nums"
            disabled={Math.abs(navOpacity - DEFAULT_NAV_OPACITY) < 0.01}
            onClick={() => {
              triggerHaptic('selection');
              const resetVal = saveStoredNavOpacity(DEFAULT_NAV_OPACITY);
              setNavOpacity(resetVal);
            }}
          >
            <span>{tx(lang, '기본 50%', 'Default 50%')}</span>
          </button>
        </div>
        <div
          className="hig-sheet-row-between"
          data-weather-glass-setting-row="true"
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: '1px solid var(--card-border, rgba(128,128,128,0.16))',
            gap: 12,
            alignItems: 'center',
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              className="hig-caption"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 620,
                color: 'var(--ink-primary)',
              }}
            >
              <span>{tx(lang, '실시간 날씨 글래스', 'Live Weather Glass')}</span>
              {!canToggleWeatherGlass && (
                <span
                  data-weather-glass-pro-badge="true"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    padding: '1px 6px',
                    borderRadius: 999,
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    letterSpacing: '0.02em',
                    border: '1px solid var(--card-border, rgba(128,128,128,0.28))',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <Lock size={10} aria-hidden="true" />
                  <span>Pro</span>
                </span>
              )}
            </div>
            <div
              className="hig-caption tabular-nums"
              data-weather-glass-live-status="true"
              style={{ marginTop: 2, wordBreak: 'keep-all' }}
            >
              {weatherSurface.disabled
                ? tx(lang, '클린 글래스 적용 중', 'Clean glass active')
                : canToggleWeatherGlass
                  ? formatWeatherSurfaceBadge(weatherSurface, lang)
                  : tx(
                      lang,
                      `${formatWeatherSurfaceBadge(weatherSurface, lang)} · 끄기는 Pro에서 쓸 수 있어요`,
                      `${formatWeatherSurfaceBadge(weatherSurface, lang)} · Turn off with Pro`
                    )}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={!weatherSurface.disabled}
            aria-label={
              canToggleWeatherGlass
                ? tx(lang, '실시간 날씨 글래스 켜기 또는 끄기', 'Toggle live weather glass')
                : tx(
                    lang,
                    '실시간 날씨 글래스 끄기 (Pro 전용)',
                    'Turn off live weather glass (Pro only)'
                  )
            }
            data-weather-glass-toggle="true"
            data-weather-glass-pro-locked={!canToggleWeatherGlass ? 'true' : 'false'}
            onClick={handleToggleWeatherGlass}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 44,
              minHeight: 44,
              padding: 0,
              border: 0,
              background: 'transparent',
              flexShrink: 0,
              cursor: 'pointer',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                position: 'relative',
                display: 'inline-block',
                width: 44,
                height: 26,
                borderRadius: 999,
                border: '1px solid var(--border-subtle, rgba(128,128,128,0.28))',
                background: !weatherSurface.disabled
                  ? theme === 'dark'
                    ? '#f5f5f7'
                    : '#111111'
                  : theme === 'dark'
                    ? 'rgba(255,255,255,0.12)'
                    : 'rgba(0,0,0,0.08)',
                transition: 'background-color 180ms ease',
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  top: 2,
                  left: !weatherSurface.disabled ? 20 : 2,
                  width: 20,
                  height: 20,
                  borderRadius: '50%',
                  background: !weatherSurface.disabled
                    ? theme === 'dark'
                      ? '#111111'
                      : '#ffffff'
                    : theme === 'dark'
                      ? '#e5e5ea'
                      : '#ffffff',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.24)',
                  transition: 'left 180ms ease',
                }}
              />
            </span>
          </button>
        </div>
      </div>

      {/* Wave 4: Push & Daily Weather / Weekly Sleeper Reminder Preferences */}
      {showNotificationSettings && (
        <div className="hig-sheet-card" data-account-notifications-card="true">
          <div className="hig-caption" style={{ marginBottom: 8 }}>
            <Bell size={13} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
            {tx(lang, '알림 설정', 'Notifications')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[
              {
                field: 'daily_weather',
                checked: notifPrefs.dailyWeatherEnabled,
                unavailable: !notifPrefs.dailyWeatherLive && !notifPrefs.dailyWeatherEnabled,
                title: notifPrefs.dailyWeatherLive
                  ? tx(
                      lang,
                      '매일 아침 날씨 코디 알림 (07:30)',
                      'Morning Weather Outfit Alert (07:30)'
                    )
                  : tx(
                      lang,
                      '매일 아침 날씨 코디 알림 (준비 중)',
                      'Morning Weather Outfit Alert (coming later)'
                    ),
                desc: notifPrefs.dailyWeatherLive
                  ? tx(
                      lang,
                      '출근 전 오늘 기온에 맞는 추천 코디를 알려드려요.',
                      'Daily outfit pick matched to morning weather.'
                    )
                  : tx(
                      lang,
                      '아직 보내지 않아요. 오늘 날씨에 맞는 코디는 코디 화면에서 볼 수 있어요.',
                      'Not sent yet. See outfits for today’s weather on the Outfits screen.'
                    ),
              },
              {
                field: 'sleeper_weekly',
                checked: notifPrefs.sleeperWeeklyEnabled,
                unavailable: !notifPrefs.sleeperWeeklyEnabled,
                title: tx(
                  lang,
                  '잠자는 옷 주간 알림 (준비 중)',
                  'Weekly Idle Wardrobe Reminder (coming later)'
                ),
                desc: tx(
                  lang,
                  '아직 보내지 않아요. 안 입은 옷은 옷장 통계의 잠자는 옷 깨우기에서 볼 수 있어요.',
                  'Not sent yet. See unworn pieces under Wake Up Unworn Pieces in your wardrobe stats.'
                ),
              },
            ].map((item) => (
              <div
                key={item.field}
                className="hig-sheet-row-between"
                style={{ gap: 12, alignItems: 'center' }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    className="hig-body"
                    style={{ fontWeight: 620, wordBreak: 'keep-all' }}
                  >
                    {item.title}
                  </div>
                  <div className="hig-caption" style={{ wordBreak: 'keep-all' }}>
                    {item.desc}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={item.checked}
                  aria-label={item.title}
                  data-notif-toggle={item.field}
                  disabled={notifPrefs.saving || !notifPrefs.prefsKnown || item.unavailable}
                  onClick={() => void handleToggleNotification(item.field)}
                  style={{
                    position: 'relative',
                    width: 44,
                    height: 26,
                    borderRadius: 999,
                    border: '1px solid var(--border-subtle, rgba(128,128,128,0.28))',
                    background: item.checked
                      ? theme === 'dark'
                        ? '#f5f5f7'
                        : '#111111'
                      : theme === 'dark'
                        ? 'rgba(255,255,255,0.12)'
                        : 'rgba(0,0,0,0.08)',
                    padding: 0,
                    flexShrink: 0,
                    opacity: !notifPrefs.prefsKnown || item.unavailable ? 0.55 : 1,
                    cursor: notifPrefs.saving
                      ? 'wait'
                      : !notifPrefs.prefsKnown || item.unavailable
                        ? 'not-allowed'
                        : 'pointer',
                    transition: 'background-color 180ms ease',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 2,
                      left: item.checked ? 20 : 2,
                      width: 20,
                      height: 20,
                      borderRadius: '50%',
                      background: item.checked
                        ? theme === 'dark'
                          ? '#111111'
                          : '#ffffff'
                        : theme === 'dark'
                          ? '#e5e5ea'
                          : '#ffffff',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.22)',
                      transition: 'left 180ms ease',
                    }}
                  />
                </button>
              </div>
            ))}
          </div>
          {notifPrefs.loaded && !notifPrefs.prefsKnown && (
            <div
              className="hig-sheet-row-between"
              data-notif-load-error="true"
              style={{ marginTop: 10, gap: 10, alignItems: 'center' }}
            >
              <span className="hig-caption" style={{ wordBreak: 'keep-all' }}>
                {tx(
                  lang,
                  '알림 설정을 불러오지 못했어요.',
                  'Could not load notification settings.'
                )}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-notif-retry-btn="true"
                onClick={() => {
                  triggerHaptic('selection');
                  setNotifPrefs((prev) => ({ ...prev, loaded: false, prefsKnown: false }));
                  setNotifRetryNonce((n) => n + 1);
                }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{tx(lang, '다시 불러오기', 'Reload')}</span>
              </button>
            </div>
          )}
          {notifPrefs.loaded &&
            notifPrefs.prefsKnown &&
            !notifPrefs.saving &&
            notifPrefs.dailyWeatherLive &&
            notifPrefs.dailyWeatherEnabled &&
            Number(notifPrefs.subscriptionCount) === 0 && (
              <div className="hig-caption" style={{ marginTop: 10, wordBreak: 'keep-all' }}>
                {tx(
                  lang,
                  '연결된 기기가 없어 알림이 오지 않아요. 브라우저 알림을 허용한 뒤 껐다가 다시 켜 주세요.',
                  'No device is connected, so no alert will arrive. Allow browser notifications, then turn this off and on.'
                )}
              </div>
            )}
        </div>
      )}

      {/* Wave 6: Stitch UI-8 Variant B — Wardrobe Care & Data Backup Hub */}
      {onOpenCareArchive && (
        <div className="hig-sheet-card" data-account-care-archive-card="true">
          <div className="hig-caption" style={{ marginBottom: 6 }}>
            <Archive size={13} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
            {tx(lang, '의류 케어 · 내 옷장 백업', 'Wardrobe Care & Backup')}
          </div>
          <p className="hig-caption" style={{ margin: '0 0 10px', wordBreak: 'keep-all' }}>
            {tx(
              lang,
              '환절기 보관 체크리스트, 소재별 세탁 가이드와 JSON·CSV·룩북 백업을 한곳에서 이용해요.',
              'Seasonal storage checklist, fabric care guides, and JSON/CSV/Lookbook exports.'
            )}
          </p>
          <div className="hig-grid-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-open-care-btn="true"
              onClick={() => {
                triggerHaptic('selection');
                onClose?.();
                onOpenCareArchive('care');
              }}
            >
              <span>{tx(lang, '의류 케어', 'Wardrobe Care')}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-open-backup-btn="true"
              onClick={() => {
                triggerHaptic('selection');
                onClose?.();
                onOpenCareArchive('backup');
              }}
            >
              <span>{tx(lang, '데이터 백업', 'Data Backup')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Light / Dark / System Appearance */}
      <div className="hig-sheet-card">
        <div className="hig-caption">{tx(lang, '화면 테마', 'Appearance')}</div>
        <div className="hig-grid-3">
          {[
            { key: 'light', label: tx(lang, '라이트', 'Light'), icon: <Sun size={14} /> },
            { key: 'dark', label: tx(lang, '다크', 'Dark'), icon: <Moon size={14} /> },
            { key: 'system', label: tx(lang, '시스템', 'System'), icon: <Sparkles size={14} /> },
          ].map((opt) => (
            <button
              key={opt.key}
              id={`theme-mode-${opt.key}-btn`}
              type="button"
              className={`btn ${themePref === opt.key ? 'btn-primary' : 'btn-secondary'} btn-sm`}
              onClick={(e) => handleThemeSelect(opt.key, e)}
            >
              {opt.icon}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Offline-First Sync & Sample Closet Import */}
      <div className="hig-sheet-card">
        <div className="hig-sheet-row-between">
          <div>
            <div className="hig-body" style={{ fontWeight: 600 }}>
              {tx(lang, '오프라인 캐시 동기화', 'Offline Cache Sync')}
            </div>
            <div className="hig-caption tabular-nums">
              {tx(
                lang,
                `대기 중인 로컬 작업 ${queueCount}건 · IndexedDB 활성화됨`,
                `${queueCount} queued local actions · IndexedDB active`
              )}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={syncing}
            onClick={handleSyncNow}
          >
            {syncing ? <CloudOff size={14} /> : <RefreshCw size={14} />}
            <span>{tx(lang, '동기화', 'Sync')}</span>
          </button>
        </div>

        {!user?.isSampleDemo && !isSiteDemo && (onOpenOnboarding || onOpenSampleImport || (Number(user?.starterCapsuleCount || 0) > 0 && onClearStarterCapsule)) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {onOpenOnboarding && (
              <button
                id="settings-open-onboarding-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  triggerHaptic('selection');
                  onClose?.();
                  onOpenOnboarding?.();
                }}
              >
                {tx(lang, '온보딩 가이드 다시 실행', 'Re-run Setup Guide')}
              </button>
            )}
            {Number(user?.starterCapsuleCount || 0) > 0 && onClearStarterCapsule && (
              <button
                id="settings-clear-starter-capsule-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  triggerHaptic('selection');
                  onClearStarterCapsule?.();
                }}
              >
                {tx(
                  lang,
                  `스타터 캡슐 정리 (${user.starterCapsuleCount}벌)`,
                  `Clear Starter Capsule (${user.starterCapsuleCount})`
                )}
              </button>
            )}
            {onOpenSampleImport && (
              <button
                id="settings-open-sample-import-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  if (!guardUserPermission(user, 'btn:closet:sample_import')) return;
                  onClose?.();
                  onOpenSampleImport?.();
                }}
              >
                {tx(lang, '샘플 아이템 선택 가져오기', 'Import Sample Closet Items')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Admin Only: i Currency & Draw / Streak Testing Panel */}
      {isAdminUser && (
        <div className="hig-sheet-card" data-admin-economy-panel="true">
          <div className="hig-sheet-row-between" style={{ marginBottom: 8 }}>
            <div>
              <div className="hig-body" style={{ fontWeight: 700 }}>
                {tx(lang, '관리자 테스트 · 재화(i) 및 출석 조정', 'Admin QA · Currency (i) & Streak')}
              </div>
              <div className="hig-caption tabular-nums" data-admin-current-i="true">
                {tx(
                  lang,
                  `현재 보유: ${economyState.iBalance} i · 연속 출석: ${economyState.attendanceStreak}일`,
                  `Current: ${economyState.iBalance} i · Streak: ${economyState.attendanceStreak}d`
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {[-50, -10, 10, 50, 100].map((delta) => (
              <button
                key={delta}
                type="button"
                data-admin-i-delta={String(delta)}
                className="btn btn-secondary btn-sm tabular-nums"
                onClick={() => {
                  triggerHaptic('selection');
                  const next = adjustAdminCurrencyBalance(delta);
                  setEconomyState(next);
                  setAdminCurrencyInput(String(next.iBalance));
                  emitStatusCapsule(
                    tx(lang, `재화 ${next.iBalance} i로 변경됨`, `Balance set to ${next.iBalance} i`)
                  );
                }}
              >
                {delta > 0 ? `+${delta} i` : `${delta} i`}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <input
              type="number"
              min={0}
              max={99999}
              step={1}
              data-admin-i-input="true"
              className="hig-native-input tabular-nums"
              value={adminCurrencyInput}
              aria-label={tx(lang, '보유 재화 i 직접 입력', 'Set exact i balance')}
              onChange={(e) => setAdminCurrencyInput(e.target.value)}
              style={{ flex: 1, minHeight: 40 }}
            />
            <button
              type="button"
              data-admin-i-apply="true"
              className="btn btn-primary btn-sm"
              onClick={() => {
                triggerHaptic('medium');
                const next = setAdminCurrencyBalance(Number(adminCurrencyInput));
                setEconomyState(next);
                setAdminCurrencyInput(String(next.iBalance));
                emitStatusCapsule(
                  tx(lang, `보유 재화 ${next.iBalance} i 적용`, `Applied ${next.iBalance} i`)
                );
              }}
            >
              <span>{tx(lang, '직접 적용', 'Apply')}</span>
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              data-admin-reset-free-draw="true"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                triggerHaptic('selection');
                const next = resetAdminFreeDraw();
                setEconomyState(next);
                emitStatusCapsule(
                  tx(lang, '오늘의 무료 뽑기 초기화됨', 'Daily free draw reset')
                );
              }}
            >
              <span>{tx(lang, '무료 뽑기 초기화', 'Reset Free Draw')}</span>
            </button>
            {[0, 6, 29].map((streakVal) => (
              <button
                key={streakVal}
                type="button"
                data-admin-streak-set={String(streakVal)}
                className="btn btn-secondary btn-sm tabular-nums"
                onClick={() => {
                  triggerHaptic('selection');
                  const next = setAdminAttendanceStreak(streakVal);
                  setEconomyState(next);
                  emitStatusCapsule(
                    tx(lang, `연속 출석 ${next.attendanceStreak}일 설정`, `Streak set to ${next.attendanceStreak}d`)
                  );
                }}
              >
                <span>{tx(lang, `연속 ${streakVal}일`, `Streak ${streakVal}d`)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Admin Only: RBAC Role & User-Permission Management */}
      {isAdminUser && rbacOverview && (
        <div className="hig-sheet-card" data-admin-rbac-panel="true">
          <div className="hig-body" style={{ fontWeight: 700, marginBottom: 4 }}>
            <ShieldCheck size={14} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
            {tx(lang, '권한 관리 (RBAC)', 'Role & Permission Management (RBAC)')}
          </div>
          <div className="hig-caption" style={{ marginBottom: 8 }}>
            {tx(
              lang,
              '역할별 허용 권한과 사용자 매핑을 실시간으로 관리합니다.',
              'Manage permissions per role and assign user role mappings.'
            )}
          </div>

          <div className="hig-grid-3" style={{ marginBottom: 10 }}>
            {rbacOverview.roles.map((roleItem) => (
              <button
                key={roleItem.code}
                type="button"
                className={`btn ${rbacSelectedRole === roleItem.code ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                onClick={() => setRbacSelectedRole(roleItem.code)}
              >
                <span>{lang === 'en' ? roleItem.nameEn : roleItem.nameKo}</span>
              </button>
            ))}
          </div>

          {(() => {
            const activeRole = rbacOverview.roles.find((r) => r.code === rbacSelectedRole);
            if (!activeRole) return null;
            return (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {rbacOverview.permissions.map((perm) => {
                  const granted = activeRole.permissions.includes(perm.code);
                  const lockedAdminPerm =
                    activeRole.code === 'admin' &&
                    (perm.code === 'admin:manage_roles' || perm.code === 'admin:manage_users');
                  return (
                    <button
                      key={perm.code}
                      type="button"
                      disabled={rbacSaving || lockedAdminPerm}
                      className={`btn ${granted ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                      style={{ fontSize: 11, padding: '4px 8px' }}
                      onClick={() => handleToggleRolePermission(activeRole.code, perm.code)}
                    >
                      <span>{lang === 'en' ? perm.nameEn : perm.nameKo}</span>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          <div className="hig-caption" style={{ fontWeight: 620, marginBottom: 6 }}>
            {tx(lang, '사용자 권한 매핑', 'User Role Mapping')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {rbacOverview.users.map((u) => (
              <div key={u.id} className="hig-sheet-row-between" style={{ gap: 8 }}>
                <span className="hig-caption tabular-nums" style={{ fontWeight: 600 }}>
                  @{u.username}
                </span>
                <select
                  aria-label={`${u.username} role`}
                  value={u.role}
                  disabled={rbacSaving || u.username === 'admin'}
                  onChange={(e) => handleChangeUserRole(u.id, e.target.value)}
                  className="hig-native-input"
                  style={{ maxWidth: 160, minHeight: 32, padding: '4px 8px', fontSize: 12 }}
                >
                  {rbacOverview.roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {lang === 'en' ? r.nameEn : r.nameKo}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Legal Disclosures: Privacy Policy & Terms of Service */}
      <div className="hig-grid-2">
        <button
          id="settings-privacy-policy-btn"
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onOpenLegalDoc?.('privacy')}
        >
          <ShieldCheck size={14} />
          <span>{tx(lang, '개인정보처리방침', 'Privacy Policy')}</span>
        </button>
        <button
          id="settings-terms-btn"
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onOpenLegalDoc?.('terms')}
        >
          <FileText size={14} />
          <span>{tx(lang, '이용약관', 'Terms of Service')}</span>
        </button>
      </div>

      {/* Logout */}
      {!isEmbedDemo && (
        logoutLookConfirmUnconfirmed || logoutLookConfirmCount > 0 ? (
          <div className="hig-sheet-card" data-logout-look-album-confirm="true" role="alert">
            <div className="hig-body" style={{ fontWeight: 700 }}>
              {logoutLookConfirmUnconfirmed
                ? tx(
                    lang,
                    '이 기기에 남은 피팅 사진이 있는지 확인하지 못했어요. 로그아웃하면 이 계정의 사진을 지워 볼게요.',
                    "Could not check whether fitting photos are kept on this device. Signing out will try to delete this account's photos."
                  )
                : tx(
                    lang,
                    `이 기기의 피팅 사진 ${logoutLookConfirmCount}장을 지우고 로그아웃할까요?`,
                    `Delete ${logoutLookConfirmCount} ${logoutLookConfirmCount === 1 ? 'fitting photo' : 'fitting photos'} on this device and sign out?`
                  )}
            </div>
            <p className="hig-caption">
              {tx(
                lang,
                '남기면 같은 계정으로 다시 로그인했을 때 보여요. 암호로 잠기지는 않아요.',
                "If you keep them, they appear when you sign back in to the same account. They aren't locked with a password."
              )}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-full"
                style={{ minHeight: 44 }}
                data-logout-look-album-btn="delete"
                onClick={() => {
                  setLogoutLookConfirmUnconfirmed(false);
                  setLogoutLookConfirmCount(0);
                  onClose?.();
                  onLogout?.({ keepLookAlbum: false });
                }}
              >
                {tx(lang, '지우고 로그아웃', 'Delete and sign out')}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-full"
                style={{ minHeight: 44 }}
                data-logout-look-album-btn="keep"
                onClick={() => {
                  setLogoutLookConfirmUnconfirmed(false);
                  setLogoutLookConfirmCount(0);
                  onClose?.();
                  onLogout?.({ keepLookAlbum: true });
                }}
              >
                {tx(lang, '남기고 로그아웃', 'Keep and sign out')}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-full"
                style={{ minHeight: 44 }}
                onClick={() => {
                  setLogoutLookConfirmUnconfirmed(false);
                  setLogoutLookConfirmCount(0);
                }}
              >
                {tx(lang, '취소', 'Cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button
            id="account-logout-btn"
            type="button"
            className="btn btn-secondary btn-full"
            disabled={checkingLogout}
            onClick={() => void handleLogoutClick()}
          >
            <LogOut size={16} />
            <span>
              {user?.isSampleDemo || isSiteDemo
                ? tx(lang, '데모 종료 및 로그인 화면으로 이동', 'Exit Demo & Go to Sign In')
                : tx(lang, '로그아웃', 'Sign Out')}
            </span>
          </button>
        )
      )}

      {/* Stores require account deletion inside the app. Backups keep copies until they expire, as the privacy page says. */}
      {canDeleteAccount && (
        <div className="hig-sheet-card" data-account-delete-card="true">
          <div className="hig-caption" style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
            {tx(lang, '회원 탈퇴', 'Delete account')}
          </div>
          <p className="hig-caption">
            {tx(
              lang,
              '탈퇴하면 서버의 옷, 프로필, 코디 기록, 캘린더 기록을 바로 삭제하며 복구할 수 없습니다. 사진 파일은 바로 삭제하고, 실패하면 정기적으로 다시 시도합니다. 이 기기에 저장된 앱 데이터도 삭제를 시도합니다.',
              'Deleting your account erases your garments, profile, outfits and calendar logs from our servers right away, and this cannot be undone. Photo files are deleted right away and, if that fails, retried regularly. We also try to clear the app data saved on this device.'
            )}
          </p>
          <p className="hig-caption" data-account-delete-look-album-notice="true">
            {tx(
              lang,
              '이 기기에 남긴 피팅 사진도 함께 지워져요. 다른 기기에 남긴 사진은 그 기기에서 직접 지워 주세요.',
              'Fitting photos kept on this device are deleted too. Please delete any photos kept on other devices directly on those devices.'
            )}
          </p>
          <p className="hig-caption" data-account-delete-backup-notice="true">
            {tx(
              lang,
              '클라우드 업체의 백업에는 백업이 만료될 때까지 사본이 남을 수 있습니다.',
              "Our cloud provider's backups may hold a copy until they expire."
            )}
          </p>
          {hasSharedClosetGarments && (
            <p className="hig-caption" data-account-delete-shared-notice="true">
              {tx(
                lang,
                '공유 옷장에 올린 옷과 사진은 남은 멤버에게 계속 보여요. 지우려면 탈퇴 전에 옷장에서 옷을 빼 주세요. 옷 사진(앞·뒤·원본·영수증), 메모, 가격은 남고, 올린 사람 이름과 직접 남긴 세탁·수선 기록은 지워져요. 공유 옷장의 저장된 코디, 캘린더 기록, 여행 짐 목록, 쇼핑 확인 기록도 지워지지 않고 남은 멤버에게 남아요.',
                'Items and photos you added to a shared closet stay visible to remaining members. Remove them before deleting your account if you want them gone. Garment photos (front, back, original, receipt), notes, and prices stay; your name and the wash or repair records you added are deleted. Saved outfits, calendar records, packing lists, and shopping checks in a shared closet are not deleted and stay with the remaining members.'
              )}
            </p>
          )}

          {!confirmDeleteStep ? (
            <button
              id={CARBON_DOM_CONTRACT.initiateDeleteAccountBtnId}
              type="button"
              className="hig-danger-outline-btn"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                if (!guardUserPermission(user, 'btn:account:delete')) return;
                setConfirmDeleteStep(true);
              }}
            >
              <Trash2 size={14} />
              <span>
                {tx(
                  lang,
                  '회원 탈퇴하고 내 정보 지우기',
                  'Delete account and my data'
                )}
              </span>
            </button>
          ) : (
            <div className="hig-sheet-row-between">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setConfirmDeleteStep(false)}
              >
                {tx(lang, '취소', 'Cancel')}
              </button>
              <button
                id={CARBON_DOM_CONTRACT.confirmPermanentDeleteBtnId}
                type="button"
                className="btn btn-primary btn-sm"
                disabled={deleting}
                onClick={handleImmediatePermanentDelete}
              >
                <Trash2 size={14} />
                <span>
                  {deleting
                    ? tx(lang, '지우는 중...', 'Deleting...')
                    : tx(lang, '탈퇴 확인', 'Confirm deletion')}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AccountSettingsSheet({
  open,
  onClose,
  user,
  skinProfile,
  bodySpec,
  theme = 'light',
  lang = 'ko',
  onChangeLang,
  onOpenProfile,
  onOpenOnboarding,
  onClearStarterCapsule,
  onOpenSampleImport,
  onOpenAdminPage,
  onOpenMegascansLab,
  onRequestPremiumFeature,
  onOpenProSubscription,
  onOpenCareArchive,
  onOpenClosetAi,
  onLogout,
  onAccountDeleted,
  onUserUpdated,
  focusSection = null,
}) {
  const [legalDoc, setLegalDoc] = useState(null);

  // Opened from a deletion link: bring the deletion card into view
  useEffect(() => {
    if (!open || focusSection !== 'delete' || typeof window === 'undefined') return undefined;
    const timer = window.setTimeout(() => {
      document.querySelector(ACCOUNT_DELETE_CARD_SELECTOR)?.scrollIntoView({ block: 'center' });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [open, focusSection]);

  return (
    <>
      <ResponsiveSheetModal
        open={open}
        onClose={onClose}
        lang={lang}
        eyebrow="ACCOUNT"
        title={tx(lang, '계정 설정', 'Account Settings')}
        maxWidth={500}
      >
        {open && (
          <AccountSettingsContent
            key={user?.id}
            onClose={onClose}
            user={user}
            skinProfile={skinProfile}
            bodySpec={bodySpec}
            theme={theme}
            lang={lang}
            onChangeLang={onChangeLang}
            onOpenProfile={onOpenProfile}
            onOpenOnboarding={onOpenOnboarding}
            onClearStarterCapsule={onClearStarterCapsule}
            onOpenSampleImport={onOpenSampleImport}
            onOpenAdminPage={onOpenAdminPage}
            onOpenMegascansLab={onOpenMegascansLab}
            onRequestPremiumFeature={onRequestPremiumFeature}
            onOpenProSubscription={onOpenProSubscription}
            onOpenCareArchive={onOpenCareArchive}
            onOpenClosetAi={onOpenClosetAi}
            onLogout={onLogout}
            onAccountDeleted={onAccountDeleted}
            onOpenLegalDoc={setLegalDoc}
            onUserUpdated={onUserUpdated}
          />
        )}
      </ResponsiveSheetModal>

      <LegalDisclosureModal
        open={Boolean(legalDoc)}
        initialDoc={legalDoc || 'privacy'}
        onClose={() => setLegalDoc(null)}
        lang={lang}
      />
    </>
  );
}
