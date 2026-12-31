import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  TrendingUp,
  Moon,
  CheckSquare,
  FileText,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Info,
  Pin,
  PinOff,
  RefreshCw,
  Download,
  Settings,
  Bell,
  Minus,
  Square,
  X as XIcon,
  ShieldAlert,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { AppModule, OfficialDocument, Task, User } from './types';
import {
  clearAccessToken,
  deleteOfficialDocumentRecord,
  deleteTaskRecord,
  getGrantedScopes,
  loadOfficialDocuments,
  loadTasks,
  logUserActivity,
  saveOfficialDocument,
  saveTask,
  subscribeToAuth,
} from './services/firebaseService';
import {
  DRIVE_FILE_SCOPE,
  DualAuthError,
  FIREBASE_DESKTOP_SYNC_WARNING,
  FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
  FirebaseAudienceErrorInfo,
  cancelPendingDesktopAuth,
  extractFirebaseAudienceError,
  getValidGoogleAccessToken,
  isDesktopRuntime,
  reopenPendingDesktopAuth,
  requestAdditionalGoogleScopes,
  restoreDesktopAuthSilently,
  retryDesktopFirebaseSync,
  signInWithGoogleDualMode,
  signOutGoogleDualMode,
} from './services/authService';
import { ensureDesktopBridge, isTauriRuntime } from './services/desktopBridge';
import { driveService } from './services/driveService';
import { KhmerCalendar } from './components/KhmerCalendar';
import { WorkProgressKPI } from './components/WorkProgressKPI';
import { KpiPopupNotification } from './components/KpiPopupNotification';
import { UpdateToast } from './components/UpdateToast';
import { GoogleAuthWaitingModal, GooglePrivacyModal } from './components/GoogleAuthModals';
import { DesktopFirebaseSyncModal } from './components/DesktopFirebaseSyncModal';
import { UnauthorizedDomainModal } from './components/UnauthorizedDomainModal';
import { PwaInstallBanner, PwaInstallButton } from './components/PwaInstallPrompt';
import { ErrorBoundary } from './components/ErrorBoundary';
import { KpiDataProvider, useKpiData } from './context/KpiDataContext';
import { JustUpdatedInfo, UpdaterStatusPayload } from './electron';
import {
  KpiNotification,
  RevokedAccountRecord,
} from './types/kpi';
import {
  checkIfEmailRevoked,
  forceWipeLocalUserData,
  isSystemAdminEmail,
  markAllKpiNotificationsRead,
  markKpiNotificationRead,
  normalizeEmail,
} from './services/kpiService';

const LazyTaskManagement = React.lazy(() =>
  import('./components/TaskManagement').then((m) => ({ default: m.TaskManagement }))
);
const LazyOfficialDocumentManagement = React.lazy(() =>
  import('./components/OfficialDocumentManagement').then((m) => ({
    default: m.OfficialDocumentManagement,
  }))
);
const LazyUpdateModal = React.lazy(() =>
  import('./components/UpdateModal').then((m) => ({ default: m.UpdateModal }))
);
const LazyGoogleOAuthSettingsModal = React.lazy(() =>
  import('./components/GoogleOAuthSettingsModal').then((m) => ({
    default: m.GoogleOAuthSettingsModal,
  }))
);

const ModuleLoadingFallback: React.FC = () => (
  <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs font-medium text-slate-500">
    Đang mở phân hệ...
  </div>
);

const GUEST_USER: User = {
  id: 'guest',
  name: 'Khách (Lưu cục bộ)',
  email: '',
  picture: '',
};

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
  actionLabel?: string;
  onAction?: () => void;
}

const NAV_ITEMS: Array<{
  id: AppModule;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'kpi', label: 'Tiến độ công việc', shortLabel: 'Tiến độ', icon: TrendingUp },
  { id: 'calendar_khmer', label: 'Lịch Khmer', shortLabel: 'Lịch Khmer', icon: Moon },
  { id: 'tasks', label: 'Quản lý công việc', shortLabel: 'Công việc', icon: CheckSquare },
  { id: 'documents', label: 'Quản lý văn bản', shortLabel: 'Văn bản', icon: FileText },
];

const GoogleLogoSvg = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

interface SafelistModalState extends FirebaseAudienceErrorInfo {
  errorMessage?: string | null;
}

interface MyWorkAppProps {
  user: User;
  setUser: React.Dispatch<React.SetStateAction<User>>;
  isAuthenticated: boolean;
  setIsAuthenticated: React.Dispatch<React.SetStateAction<boolean>>;
  revokedLockRecord: RevokedAccountRecord | null;
  setRevokedLockRecord: React.Dispatch<React.SetStateAction<RevokedAccountRecord | null>>;
  safelistModalInfo: SafelistModalState | null;
  setSafelistModalInfo: React.Dispatch<React.SetStateAction<SafelistModalState | null>>;
  deduplicateToast: (
    message: string,
    type?: 'success' | 'error' | 'info',
    action?: { label: string; onClick: () => void }
  ) => void;
  toasts: ToastItem[];
  setToasts: React.Dispatch<React.SetStateAction<ToastItem[]>>;
}

function MyWorkAppContent({
  user,
  setUser,
  isAuthenticated,
  setIsAuthenticated,
  revokedLockRecord,
  setRevokedLockRecord,
  safelistModalInfo,
  setSafelistModalInfo,
  deduplicateToast,
  toasts,
  setToasts,
}: MyWorkAppProps) {
  const [activeModule, setActiveModule] = useState<AppModule>('kpi');

  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [grantedScopes, setGrantedScopes] = useState<string[]>([]);
  const [firebaseSynced, setFirebaseSynced] = useState(true);
  const [firebaseSyncWarning, setFirebaseSyncWarning] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const isSigningInRef = useRef(false);
  const [showAuthWaiting, setShowAuthWaiting] = useState(false);
  const [authWaitingMode, setAuthWaitingMode] = useState<'popup' | 'syncing'>('popup');
  const [isRetryingFirebaseSync, setIsRetryingFirebaseSync] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showOAuthSettings, setShowOAuthSettings] = useState(false);
  const [showUnauthorizedDomain, setShowUnauthorizedDomain] = useState(false);
  const desktopSessionActiveRef = useRef(false);

  const isTauri = isTauriRuntime();
  const isElectron = isDesktopRuntime();
  const desktopApi = isElectron ? ensureDesktopBridge() : undefined;
  const isWindowsElectron = isElectron && (desktopApi?.platform === 'win32' || isTauri || !desktopApi?.platform);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [documents, setDocuments] = useState<OfficialDocument[]>([]);

  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [dismissedUpdateToast, setDismissedUpdateToast] = useState(false);
  const [isApplyingOta, setIsApplyingOta] = useState(false);
  const [autoApplyCountdown, setAutoApplyCountdown] = useState<number | null>(null);
  const [autoApplyDeferred, setAutoApplyDeferred] = useState(false);
  const [justUpdatedInfo, setJustUpdatedInfo] = useState<JustUpdatedInfo | null>(null);
  const [updaterStatus, setUpdaterStatus] = useState<UpdaterStatusPayload>({
    state: 'idle',
    currentVersion: '1.0.0',
  });

  // KPI state provided by keep-alive KpiDataProvider (zero reload on tab switch)
  const {
    kpiAccount,
    kpiRole,
    systemRole,
    kpiAccounts,
    kpiAssignments,
    kpiNotifications,
    revokedAdmins,
    isInitialLoading: isLoadingKpi,
    isSyncing: isSyncingKpi,
    cloudSyncStatus,
    cloudErrorCode,
    cloudErrorMessage,
    lastDiagnosticError,
    syncNotice: kpiSyncNotice,
    clearSyncNotice: clearKpiSyncNotice,
    reportCloudError,
    refreshKpiRole,
    checkRoleFromServer,
    resetKpiState,
  } = useKpiData();

  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const [dismissedPopupIds, setDismissedPopupIds] = useState<Set<string>>(() => new Set());
  const [focusAssignmentId, setFocusAssignmentId] = useState<string | null>(null);
  const [openSystemAdminTick, setOpenSystemAdminTick] = useState(0);
  const notifDropdownRef = useRef<HTMLDivElement | null>(null);

  const activeManagedAdminsCount = kpiAccounts.filter(
    (a) => a.role === 'admin' && a.isActive !== false && !isSystemAdminEmail(a.email)
  ).length;

  const notify = deduplicateToast;

  // Subscribe to Electron window & auto-updater IPC events
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    void api.window.getAlwaysOnTop().then(setAlwaysOnTop).catch(() => {});
    void api.updater
      .getAppVersion()
      .then((ver) => setUpdaterStatus((prev) => ({ ...prev, currentVersion: ver || prev.currentVersion })))
      .catch(() => {});
    void api.updater
      .getReleasesUrl()
      .then((url) => setUpdaterStatus((prev) => ({ ...prev, releasesUrl: url })))
      .catch(() => {});

    // Signal healthy React mount immediately to disarm the 8-second Auto-Rollback Guard
    if (typeof api.updater.confirmBootHealthy === 'function') {
      void api.updater
        .confirmBootHealthy()
        .then((res) => {
          if (res?.ok) {
            setUpdaterStatus((prev) => ({
              ...prev,
              currentWebVersion: res.webVersion,
              currentCommitCount: res.commitCount,
              currentCommitSha: res.commitSha,
              features: res.features?.length ? res.features : prev.features,
              source: res.source,
            }));
            if (res.justUpdatedInfo) {
              setJustUpdatedInfo(res.justUpdatedInfo);
            }
          }
        })
        .catch(() => {});
    }

    if (typeof api.updater.getOtaInfo === 'function') {
      void api.updater
        .getOtaInfo()
        .then((info) => {
          setUpdaterStatus((prev) => ({
            ...prev,
            currentVersion: info.appVersion || prev.currentVersion,
            currentWebVersion: info.webVersion,
            currentCommitCount: info.commitCount,
            currentCommitSha: info.commitSha,
            features: info.features?.length ? info.features : prev.features,
            source: info.source,
            repoSlug: info.repoSlug,
          }));
        })
        .catch(() => {});
    }

    const unsubPin = api.window.onAlwaysOnTopChanged((val) => {
      setAlwaysOnTop(val);
    });
    const unsubUpdater = api.updater.onStatus((payload) => {
      setUpdaterStatus((prev) => ({ ...prev, ...payload }));
      if (payload.state === 'ota-ready-auto-apply') {
        setJustUpdatedInfo(null);
        setDismissedUpdateToast(false);
        if (payload.autoApplySeconds && payload.autoApplySeconds > 0) {
          setAutoApplyDeferred(false);
          setAutoApplyCountdown(payload.autoApplySeconds);
        } else {
          setAutoApplyCountdown(null);
        }
      } else if (
        payload.state === 'available' ||
        payload.state === 'downloaded' ||
        payload.state === 'ota-available'
      ) {
        setJustUpdatedInfo(null);
        setDismissedUpdateToast(false);
        setAutoApplyCountdown(null);
      }
      if (payload.state === 'rolled-back' && payload.message) {
        setAutoApplyCountdown(null);
        notify(payload.message, 'info');
      }
    });

    return () => {
      unsubPin();
      unsubUpdater();
    };
  }, [notify]);

  const requestDriveRefreshRef = useRef<((scope: string) => Promise<string | null>) | null>(null);

  // Handle Drive token invalidation (401/403) with 1-tap Web/Desktop refresh without losing form data
  useEffect(() => {
    driveService.setDriveTokenInvalidHandler(() => {
      clearAccessToken();
      setHasDriveToken(false);
      notify(
        'Phiên kết nối Google Drive đã hết hạn. Dữ liệu biểu mẫu của bạn vẫn được giữ nguyên.',
        'info',
        {
          label: 'Làm mới phiên Drive (1 chạm)',
          onClick: () => {
            if (requestDriveRefreshRef.current) {
              void requestDriveRefreshRef.current(DRIVE_FILE_SCOPE);
            }
          },
        }
      );
    });
    return () => driveService.setDriveTokenInvalidHandler(null);
  }, [notify]);

  // Subscribe to Firebase Auth state & silently restore Electron encrypted OAuth session
  useEffect(() => {
    const unsubscribe = subscribeToAuth((fbUser, tokenActive) => {
      if (fbUser) {
        setUser(fbUser);
        setIsAuthenticated(true);
        setFirebaseSynced(true);
        setFirebaseSyncWarning(null);
        const scopes = getGrantedScopes();
        setGrantedScopes(scopes);
        setHasDriveToken(tokenActive && scopes.includes(DRIVE_FILE_SCOPE));
      } else {
        // NEVER wipe an active standalone Desktop Google session when Firebase reports null
        if (desktopSessionActiveRef.current) {
          return;
        }
        setUser(GUEST_USER);
        setIsAuthenticated(false);
        setHasDriveToken(false);
        setGrantedScopes([]);
      }
    });

    if (isDesktopRuntime()) {
      void restoreDesktopAuthSilently()
        .then((restored) => {
          if (restored.isSignedIn && restored.user) {
            desktopSessionActiveRef.current = true;
            setUser(restored.user);
            setIsAuthenticated(true);
            setFirebaseSynced(restored.firebaseSynced);
            setFirebaseSyncWarning(restored.firebaseSyncWarning || null);
            setGrantedScopes(restored.grantedScopes);
            setHasDriveToken(restored.hasDriveAccess);
            if (!restored.firebaseSynced && restored.firebaseAudienceError) {
              setSafelistModalInfo({
                ...restored.firebaseAudienceError,
                errorMessage: restored.firebaseAuthErrorMessage || restored.firebaseSyncWarning || null,
              });
            }
          }
        })
        .catch(() => {});
    }

    return unsubscribe;
  }, []);

  // Load tasks & official documents whenever active user changes
  useEffect(() => {
    let active = true;
    const uid = user.id || 'guest';
    (async () => {
      const [loadedTasks, loadedDocs] = await Promise.all([
        loadTasks(uid),
        loadOfficialDocuments(uid),
      ]);
      if (active) {
        setTasks(loadedTasks);
        setDocuments(loadedDocs);
      }
    })();
    return () => {
      active = false;
    };
  }, [user.id]);

  // Real-time lock/active monitoring is handled directly in KpiDataContext via kpi_principals / kpi_staff.

  // Listen to Electron native notification click events
  useEffect(() => {
    const api = window.electronAPI?.notification;
    if (!api?.onClicked) return;
    const unsub = api.onClicked((payload) => {
      if (payload?.assignmentId) {
        setActiveModule('kpi');
        setFocusAssignmentId(payload.assignmentId);
      }
      if (payload?.notificationId && user.email) {
        void markKpiNotificationRead(user, payload.notificationId);
      }
    });
    return unsub;
  }, [user]);

  // Close notification dropdown on outside click
  useEffect(() => {
    if (!showNotifDropdown) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        notifDropdownRef.current &&
        !notifDropdownRef.current.contains(e.target as Node)
      ) {
        setShowNotifDropdown(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showNotifDropdown]);

  const isSysAdminUser = systemRole === 'system_admin';
  const unreadKpiNotifications = isSysAdminUser
    ? []
    : kpiNotifications.filter(
        (n) => !n.isRead && normalizeEmail(n.recipientEmail) === normalizeEmail(user.email)
      );
  const pendingRejectedPopup = isSysAdminUser
    ? null
    : kpiNotifications.find(
        (n) =>
          (n.type === 'TASK_REJECTED' || n.type === 'admin_rejected') &&
          !n.popupDismissed &&
          normalizeEmail(n.recipientEmail) === normalizeEmail(user.email)
      ) || null;
  const activePopupNotification =
    pendingRejectedPopup ||
    unreadKpiNotifications.find((n) => !dismissedPopupIds.has(n.id) && !n.popupDismissed) ||
    null;

  const handleViewPopupNotification = useCallback(
    (notif: KpiNotification) => {
      setDismissedPopupIds((prev) => new Set(prev).add(notif.id));
      void markKpiNotificationRead(user, notif.id);
      setActiveModule('kpi');
      setFocusAssignmentId(notif.taskId || notif.assignmentId);
      setShowNotifDropdown(false);
    },
    [user]
  );

  const handleDismissPopupNotification = useCallback(
    (notif: KpiNotification) => {
      setDismissedPopupIds((prev) => new Set(prev).add(notif.id));
      void markKpiNotificationRead(user, notif.id);
    },
    [user]
  );

  const handleAuthError = useCallback(
    (err: unknown) => {
      const dual = err as Partial<DualAuthError>;
      if (dual?.cancelled) {
        notify(dual.message || 'Bạn đã hủy đăng nhập Google.', 'info');
        return;
      }

      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';

      if (code === 'auth/popup-closed-by-user') {
        notify('Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.', 'info');
        return;
      }

      if (code === 'auth/cancelled-popup-request') {
        notify('Cửa sổ đăng nhập trước đó đã bị hủy do có yêu cầu mới. Vui lòng thử bấm lại một lần.', 'info');
        return;
      }

      if (code === 'auth/popup-blocked') {
        notify(
          'Trình duyệt đã chặn pop-up đăng nhập Google. Hãy bấm biểu tượng pop-up bị chặn trên thanh địa chỉ, chọn "Luôn cho phép" rồi thử lại.',
          'error'
        );
        return;
      }

      if (code === 'auth/configuration-not-found') {
        if (isDesktopRuntime()) {
          // Never surface Firebase Web auth/configuration-not-found as a blocking error on Desktop App
          setFirebaseSynced(false);
          setFirebaseSyncWarning(FIREBASE_DESKTOP_SYNC_WARNING);
          return;
        }
        notify(FIREBASE_WEB_CONFIG_NOT_FOUND_MSG, 'error');
        return;
      }

      if (code === 'auth/unauthorized-domain') {
        if (isDesktopRuntime()) {
          // Desktop App uses Rust OAuth + signInWithCredential and never requires Authorized domains
          setFirebaseSynced(false);
          setFirebaseSyncWarning(FIREBASE_DESKTOP_SYNC_WARNING);
          return;
        }
        setShowUnauthorizedDomain(true);
        return;
      }

      if (code === 'auth/network-request-failed') {
        notify('Không thể kết nối máy chủ Google. Vui lòng kiểm tra kết nối mạng.', 'error');
        return;
      }

      if (dual?.code === 'NOT_CONFIGURED') {
        setShowOAuthSettings(true);
        notify(
          'Chưa cấu hình Google OAuth Desktop Client. Hãy chọn tệp client_secret_*.json để kích hoạt đăng nhập Google.',
          'info'
        );
        return;
      }

      if (dual?.message) {
        notify(dual.message, 'error');
        return;
      }

      console.error('Lỗi đăng nhập Google:', err);
      notify('Không thể đăng nhập Google lúc này. Vui lòng thử lại sau.', 'error');
    },
    [notify]
  );

  const handleGoogleSignIn = useCallback(async (): Promise<string | null> => {
    if (isSigningInRef.current) return null;
    isSigningInRef.current = true;
    setIsSigningIn(true);
    const desktopMode = isDesktopRuntime();
    if (desktopMode) {
      setAuthWaitingMode('popup');
      setShowAuthWaiting(true);
    }
    try {
      const result = await signInWithGoogleDualMode({
        onDesktopSessionReady: () => {
          // Keep loading modal open and switch copy while Firebase Auth sync finishes (no flashing error UI)
          desktopSessionActiveRef.current = true;
          setAuthWaitingMode('syncing');
        },
      });
      // Check immediately if this Gmail was permanently revoked/locked by System Admin
      if (result.firebaseSynced && !isSystemAdminEmail(result.user.email)) {
        const revoked = await checkIfEmailRevoked(result.user, result.user.email);
        if (revoked) {
          forceWipeLocalUserData(result.user.email, result.user.id);
          desktopSessionActiveRef.current = false;
          await signOutGoogleDualMode().catch(() => {});
          setRevokedLockRecord(revoked);
          setIsAuthenticated(false);
          setUser(GUEST_USER);
          notify(
            'Tài khoản Admin của bạn đã bị Chủ sở hữu hệ thống khóa/xóa. Toàn bộ dữ liệu đã được xóa vĩnh viễn và không thể đăng nhập.',
            'error'
          );
          return null;
        }
      }
      setRevokedLockRecord(null);
      if (desktopMode) {
        desktopSessionActiveRef.current = true;
      }
      setUser(result.user);
      setIsAuthenticated(true);
      setFirebaseSynced(result.firebaseSynced);
      setFirebaseSyncWarning(result.firebaseSyncWarning || null);
      setGrantedScopes(result.grantedScopes);
      setHasDriveToken(Boolean(result.accessToken && result.grantedScopes.includes(DRIVE_FILE_SCOPE)));

      if (!result.firebaseSynced) {
        const extracted =
          result.firebaseAudienceError ||
          extractFirebaseAudienceError(result.firebaseAuthErrorMessage, result.desktopClientId);
        if (extracted) {
          setSafelistModalInfo({
            ...extracted,
            errorMessage: result.firebaseAuthErrorMessage || result.firebaseSyncWarning || null,
          });
        }
      } else {
        setSafelistModalInfo(null);
      }

      void logUserActivity(result.user, 'Đăng nhập Google', 'auth', result.user.email);
      notify(
        result.firebaseSynced || !desktopMode
          ? `Đã đăng nhập thành công: ${result.user.name}`
          : `Đã đăng nhập Google thành công: ${result.user.name}`,
        'success'
      );
      return result.accessToken;
    } catch (err) {
      handleAuthError(err);
      return null;
    } finally {
      setShowAuthWaiting(false);
      setAuthWaitingMode('popup');
      isSigningInRef.current = false;
      setIsSigningIn(false);
    }
  }, [handleAuthError, notify, setRevokedLockRecord, setSafelistModalInfo, setIsAuthenticated, setUser]);

  const handleRetryDesktopFirebaseSync = useCallback(async () => {
    if (isRetryingFirebaseSync) return;
    setIsRetryingFirebaseSync(true);
    try {
      const res = await retryDesktopFirebaseSync();
      if (!res) {
        notify('Không tìm thấy phiên token Desktop để thử lại. Vui lòng đăng nhập Google lại.', 'info');
        return;
      }
      setUser(res.user);
      setIsAuthenticated(true);
      setFirebaseSynced(res.firebaseSynced);
      setFirebaseSyncWarning(res.firebaseSyncWarning || null);
      if (res.grantedScopes.length) {
        setGrantedScopes(res.grantedScopes);
      }
      if (res.firebaseSynced) {
        setSafelistModalInfo(null);
        refreshKpiRole();
        notify('Đã đồng bộ Firebase Auth & KPI thành công!', 'success');
      } else {
        const extracted =
          res.firebaseAudienceError ||
          extractFirebaseAudienceError(res.firebaseAuthErrorMessage, res.desktopClientId);
        if (extracted) {
          setSafelistModalInfo({
            ...extracted,
            errorMessage: res.firebaseAuthErrorMessage || res.firebaseSyncWarning || null,
          });
        }
        notify(
          'Firebase vẫn chưa chấp nhận Desktop Client ID. Hãy đảm bảo đã dán đúng Client ID và bấm Save trên Firebase Console.',
          'error'
        );
      }
    } finally {
      setIsRetryingFirebaseSync(false);
    }
  }, [isRetryingFirebaseSync, notify, refreshKpiRole, setIsAuthenticated, setSafelistModalInfo, setUser]);

  const handleRequestScope = useCallback(
    async (scope: string): Promise<string | null> => {
      if (isSigningInRef.current) return null;
      isSigningInRef.current = true;
      setIsSigningIn(true);
      const desktopMode = isDesktopRuntime();
      if (desktopMode) setShowAuthWaiting(true);
      try {
        const result = await requestAdditionalGoogleScopes([scope], {
          loginHint: user.email || undefined,
          onDesktopSessionReady: (session) => {
            desktopSessionActiveRef.current = true;
            setUser(session.user);
            setIsAuthenticated(true);
            setGrantedScopes(session.grantedScopes);
            if (session.grantedScopes.includes(DRIVE_FILE_SCOPE) && session.accessToken) {
              setHasDriveToken(true);
            }
          },
        });
        if (desktopMode) {
          desktopSessionActiveRef.current = true;
        }
        setUser(result.user);
        setIsAuthenticated(true);
        setFirebaseSynced(result.firebaseSynced);
        setFirebaseSyncWarning(result.firebaseSyncWarning || null);
        setGrantedScopes(result.grantedScopes);
        if (result.grantedScopes.includes(DRIVE_FILE_SCOPE) && result.accessToken) {
          setHasDriveToken(true);
        }
        const label =
          scope === DRIVE_FILE_SCOPE
            ? 'Google Drive (drive.file)'
            : scope;
        notify(`Đã kết nối thành công ${label}!`, 'success');
        return result.accessToken;
      } catch (err) {
        handleAuthError(err);
        return null;
      } finally {
        setShowAuthWaiting(false);
        isSigningInRef.current = false;
        setIsSigningIn(false);
      }
    },
    [handleAuthError, notify, user.email]
  );

  useEffect(() => {
    requestDriveRefreshRef.current = handleRequestScope;
  }, [handleRequestScope]);

  const handleRequestDriveAccess = useCallback(
    async (interactive: boolean, requiredScope: string = DRIVE_FILE_SCOPE): Promise<string | null> => {
      try {
        // Always attempt silent token refresh first without flashing the browser waiting modal
        const silent = await getValidGoogleAccessToken(
          requiredScope,
          false,
          user.email || undefined
        );
        if (silent.grantedScopes.length > 0) {
          setGrantedScopes(silent.grantedScopes);
        }
        if (silent.accessToken) {
          if (requiredScope === DRIVE_FILE_SCOPE) {
            setHasDriveToken(true);
          }
          return silent.accessToken;
        }
        if (!interactive) return null;

        if (isElectron) setShowAuthWaiting(true);
        const granted = await getValidGoogleAccessToken(
          requiredScope,
          true,
          user.email || undefined
        );
        if (granted.grantedScopes.length > 0) {
          setGrantedScopes(granted.grantedScopes);
        }
        if (requiredScope === DRIVE_FILE_SCOPE && granted.accessToken) {
          setHasDriveToken(true);
        }
        return granted.accessToken;
      } catch (err) {
        handleAuthError(err);
        return null;
      } finally {
        if (isElectron) setShowAuthWaiting(false);
      }
    },
    [handleAuthError, isElectron, user.email]
  );

  const handleCancelPendingAuth = useCallback(async () => {
    setShowAuthWaiting(false);
    setIsSigningIn(false);
    await cancelPendingDesktopAuth();
    notify('Đã hủy phiên đăng nhập Google.', 'info');
  }, [notify]);

  const handleReopenPendingAuth = useCallback(async () => {
    const ok = await reopenPendingDesktopAuth();
    if (!ok) {
      notify('Không tìm thấy phiên đăng nhập đang chờ.', 'info');
    }
  }, [notify]);

  const handleSignOut = async () => {
    try {
      void logUserActivity(user, 'Đăng xuất & thu hồi token', 'auth');
      desktopSessionActiveRef.current = false;
      await signOutGoogleDualMode();
      setUser(GUEST_USER);
      setIsAuthenticated(false);
      setFirebaseSynced(true);
      setFirebaseSyncWarning(null);
      setHasDriveToken(false);
      setGrantedScopes([]);
      setShowPrivacyModal(false);
      notify('Đã ngắt kết nối và đăng xuất tài khoản Google an toàn.', 'info');
    } catch {
      notify('Không thể đăng xuất lúc này.', 'error');
    }
  };

  const handleSaveTask = useCallback(
    async (task: Task, isNew: boolean): Promise<Task> => {
      // Optimistic update
      setTasks((prev) => {
        const next = isNew
          ? [task, ...prev.filter((t) => t.id !== task.id)]
          : prev.map((t) => (t.id === task.id ? task : t));
        return next;
      });
      const saved = await saveTask(user.id, task, isNew);
      void logUserActivity(
        user,
        isNew ? 'Tạo công việc mới' : 'Cập nhật công việc',
        'task',
        `${saved.title} (${saved.status})`
      );
      return saved;
    },
    [user]
  );

  const handleDeleteTasks = useCallback(
    async (taskIds: string[]): Promise<void> => {
      const idSet = new Set(taskIds);
      setTasks((prev) => prev.filter((t) => !idSet.has(t.id)));
      for (const id of taskIds) {
        await deleteTaskRecord(user.id, id);
      }
      void logUserActivity(
        user,
        'Xóa công việc',
        'task',
        `Đã xóa ${taskIds.length} công việc`
      );
    },
    [user]
  );

  const handleSaveDocument = useCallback(
    async (docItem: OfficialDocument): Promise<OfficialDocument> => {
      setDocuments((prev) => [docItem, ...prev.filter((d) => d.id !== docItem.id)]);
      const saved = await saveOfficialDocument(user.id, docItem);
      void logUserActivity(
        user,
        'Thêm văn bản mới',
        'official_document',
        `${saved.documentType.toUpperCase()} · ${saved.docNumber}`
      );
      return saved;
    },
    [user]
  );

  const handleDeleteDocument = useCallback(
    async (docId: string): Promise<void> => {
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      await deleteOfficialDocumentRecord(user.id, docId);
      void logUserActivity(user, 'Xóa văn bản', 'official_document', `ID: ${docId}`);
    },
    [user]
  );

  const navigateTo = (mod: AppModule) => {
    setActiveModule(mod);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleAlwaysOnTop = async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      const next = await api.window.toggleAlwaysOnTop();
      setAlwaysOnTop(next);
      notify(
        next
          ? 'Đã ghim MY WORK nổi trên tất cả cửa sổ Windows.'
          : 'Đã tắt chế độ ghim nổi cửa sổ.',
        'info'
      );
    } catch {
      notify('Không thể thay đổi chế độ ghim nổi.', 'error');
    }
  };

  const handleCheckUpdates = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      const res = await api.updater.checkForUpdates();
      setUpdaterStatus((prev) => ({ ...prev, ...res }));
    } catch {
      notify('Không thể kiểm tra cập nhật lúc này.', 'error');
    }
  }, [notify]);

  const handleDownloadUpdate = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      await api.updater.downloadUpdate();
    } catch {
      notify('Không thể tải bản cập nhật.', 'error');
    }
  }, [notify]);

  const handleApplyOtaNow = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.updater?.applyOtaNow || isApplyingOta) return;
    setAutoApplyCountdown(null);
    setAutoApplyDeferred(true);
    setIsApplyingOta(true);
    try {
      const res = await api.updater.applyOtaNow();
      if (!res.ok) {
        notify(res.error || 'Không thể áp dụng gói tính năng mới OTA.', 'error');
        setIsApplyingOta(false);
      }
    } catch {
      notify('Không thể áp dụng gói tính năng mới lúc này.', 'error');
      setIsApplyingOta(false);
    }
  }, [isApplyingOta, notify]);

  const handleDeferAutoApply = useCallback(() => {
    setAutoApplyDeferred(true);
    setAutoApplyCountdown(null);
    setDismissedUpdateToast(true);
  }, []);

  // Live 4s -> 0s countdown auto-apply for ready OTA bundles
  useEffect(() => {
    if (
      updaterStatus.state !== 'ota-ready-auto-apply' ||
      autoApplyCountdown === null ||
      autoApplyDeferred ||
      isApplyingOta
    ) {
      return;
    }
    if (autoApplyCountdown <= 0) {
      void handleApplyOtaNow();
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoApplyCountdown((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    updaterStatus.state,
    autoApplyCountdown,
    autoApplyDeferred,
    isApplyingOta,
    handleApplyOtaNow,
  ]);

  const handleInstallUpdate = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      await api.updater.quitAndInstall();
    } catch {
      notify('Không thể khởi động lại để cài đặt bản cập nhật.', 'error');
    }
  }, [notify]);

  const handleOpenUpdateModal = () => {
    setShowUpdateModal(true);
    setDismissedUpdateToast(true);
    if (isElectron && updaterStatus.state === 'idle') {
      void handleCheckUpdates();
    }
  };

  const hasPendingUpdate =
    updaterStatus.state === 'available' ||
    updaterStatus.state === 'downloaded' ||
    updaterStatus.state === 'ota-available' ||
    updaterStatus.state === 'ota-ready-auto-apply';

  const hasFeatureUpdate =
    updaterStatus.state === 'ota-available' || updaterStatus.state === 'ota-ready-auto-apply';

  const isRepoUnreachable = updaterStatus.state === 'repo-unreachable';

  return (
    <div
      className={`min-h-[100dvh] w-full max-w-full overflow-x-hidden flex flex-col bg-[#F4F6F9] text-slate-900 ${
        isWindowsElectron ? 'windows-electron' : ''
      }`}
    >
      {/* Windows Desktop Custom Red Titlebar (Tauri v2 frameless + Electron compatible) */}
      {isWindowsElectron && (
        <div
          data-tauri-drag-region
          className={`sticky top-0 z-40 h-10 bg-[#C1272D] text-white flex items-center justify-between px-3 app-drag-region border-b border-[#A02025] select-none ${
            isTauri ? 'pr-0' : 'pr-[142px]'
          }`}
        >
          <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
            <img
              src="./logo.png"
              alt="Logo MY WORK"
              className="w-5 h-5 rounded object-contain bg-white p-[1px] shrink-0 shadow-sm pointer-events-none"
            />
            <span className="text-xs font-bold tracking-wide truncate pointer-events-none">
              MY WORK · Desktop
            </span>
            <span className="hidden sm:inline text-[10px] text-white/75 font-mono px-1.5 py-0.5 rounded bg-black/15 whitespace-nowrap pointer-events-none">
              Ctrl+Shift+M
            </span>
          </div>

          <div className="flex items-center h-full shrink-0 app-no-drag">
            <button
              type="button"
              onClick={handleToggleAlwaysOnTop}
              title={
                alwaysOnTop
                  ? 'Đang ghim nổi trên màn hình — Nhấn để bỏ ghim'
                  : 'Ghim MY WORK nổi trên tất cả các phần mềm khác'
              }
              className={`app-no-drag inline-flex items-center gap-1.5 px-2.5 py-1 mr-2 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                alwaysOnTop
                  ? 'bg-white text-[#C1272D] shadow-sm'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {alwaysOnTop ? (
                <>
                  <Pin className="w-3.5 h-3.5 fill-current" />
                  <span className="hidden sm:inline">Đang ghim nổi</span>
                </>
              ) : (
                <>
                  <PinOff className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Ghim nổi</span>
                </>
              )}
            </button>

            {isTauri && (
              <div className="flex items-center h-full">
                <button
                  type="button"
                  onClick={() => void desktopApi?.window.minimize()}
                  title="Thu nhỏ"
                  aria-label="Thu nhỏ cửa sổ"
                  className="h-full px-3.5 hover:bg-white/15 transition-colors flex items-center justify-center"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void desktopApi?.window.toggleMaximize()}
                  title="Phóng to / Khôi phục"
                  aria-label="Phóng to hoặc khôi phục cửa sổ"
                  className="h-full px-3.5 hover:bg-white/15 transition-colors flex items-center justify-center"
                >
                  <Square className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void desktopApi?.window.close()}
                  title="Thu xuống khay hệ thống"
                  aria-label="Đóng cửa sổ"
                  className="h-full px-3.5 hover:bg-red-900 transition-colors flex items-center justify-center"
                >
                  <XIcon className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sticky Top Navigation Header */}
      <header
        className={`sticky ${
          isWindowsElectron ? 'top-10 h-16' : 'top-0 min-h-16 pt-[env(safe-area-inset-top)]'
        } z-30 w-full max-w-full min-w-0 bg-white border-b border-slate-200 px-2.5 sm:px-5 xl:px-6 flex items-center justify-between gap-1.5 sm:gap-2 ${
          isWindowsElectron ? 'app-drag-region' : ''
        }`}
      >
        {/* Brand */}
        <button
          type="button"
          onClick={() => navigateTo('kpi')}
          className="app-no-drag flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 text-left group"
        >
          <img
            src="./logo.png"
            alt="Logo MY WORK"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-contain bg-white p-0.5 shadow-sm border border-slate-200/80 group-hover:scale-[1.03] transition-transform"
          />
          <span className="text-sm sm:text-lg font-extrabold tracking-tight text-slate-900">
            MY WORK
          </span>
        </button>

        {/* Wide Window (>= 960px): 4 Module Navigation Tabs inline in Header */}
        <nav
          aria-label="Điều hướng 4 phân hệ"
          className="app-no-drag hidden min-[960px]:flex items-center gap-1 min-w-0"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            const needsSignInDot =
              !isAuthenticated && (item.id === 'tasks' || item.id === 'documents');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                title={
                  needsSignInDot
                    ? `${item.label} — Đăng nhập Google để tự động đồng bộ Drive & Lịch`
                    : item.label
                }
                className={`relative inline-flex items-center gap-1.5 px-2.5 2xl:px-3.5 py-2 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-[#C1272D] bg-red-50'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="2xl:hidden">{item.shortLabel}</span>
                <span className="hidden 2xl:inline">{item.label}</span>
                {needsSignInDot && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  />
                )}
                {isActive && (
                  <motion.span
                    layoutId="activeNavUnderline"
                    className="absolute bottom-0 left-3 right-3 h-0.5 bg-[#C1272D] rounded-full"
                    transition={{ duration: 0.15 }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Account, Update & Drive Status */}
        <div className="app-no-drag flex items-center gap-1 sm:gap-1.5 xl:gap-2 shrink-0 min-w-0">
          {/* Web/PWA Install Button (hidden on Desktop & standalone) */}
          <PwaInstallButton />

          {/* Update Button */}
          <button
            type="button"
            onClick={handleOpenUpdateModal}
            title={
              hasFeatureUpdate
                ? `Có tính năng mới ${updaterStatus.webVersion || ''}`
                : hasPendingUpdate
                ? `Có bản cập nhật mới v${updaterStatus.version || ''}`
                : isRepoUnreachable
                ? 'Chưa đọc được gói cập nhật từ GitHub (kho có thể đang Private)'
                : `Phiên bản ${updaterStatus.currentWebVersion || `v${updaterStatus.currentVersion}`} — Kiểm tra cập nhật`
            }
            className={`relative inline-flex items-center gap-1 p-1.5 sm:px-2 sm:py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              hasPendingUpdate
                ? 'bg-red-50 border-red-200 text-[#C1272D] hover:bg-red-100'
                : isRepoUnreachable
                ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {updaterStatus.state === 'checking' || updaterStatus.state === 'ota-downloading' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : hasPendingUpdate ? (
              <Download className="w-3.5 h-3.5" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span className="hidden 2xl:inline">
              {hasFeatureUpdate
                ? 'Có tính năng mới'
                : hasPendingUpdate
                ? 'Có bản mới'
                : 'Cập nhật'}
            </span>
            <span className="hidden sm:inline text-[11px] font-mono tabular-nums opacity-80">
              v{updaterStatus.currentVersion}
            </span>
            {hasPendingUpdate && (
              <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#C1272D] opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#C1272D]" />
              </span>
            )}
            {!hasPendingUpdate && isRepoUnreachable && (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 inline-flex rounded-full h-2.5 w-2.5 bg-amber-500 ring-2 ring-white"
              />
            )}
          </button>

          {/* KPI Notification Bell (Header) — hidden for System Admin */}
          {isAuthenticated && !isSysAdminUser && (
            <div ref={notifDropdownRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowNotifDropdown((v) => !v)}
                title={
                  unreadKpiNotifications.length > 0
                    ? `Bạn có ${unreadKpiNotifications.length} thông báo tiến độ công việc chưa đọc`
                    : 'Thông báo tiến độ công việc & KPI'
                }
                aria-label="Thông báo tiến độ công việc"
                className={`relative p-1.5 sm:p-2 rounded-lg border transition-colors shrink-0 ${
                  unreadKpiNotifications.length > 0
                    ? 'border-red-200 bg-red-50 text-[#C1272D] hover:bg-red-100'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Bell className="w-4 h-4" />
                {unreadKpiNotifications.length > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C1272D] text-white text-[10px] font-bold font-mono tabular-nums flex items-center justify-center ring-2 ring-white">
                    {unreadKpiNotifications.length > 9 ? '9+' : unreadKpiNotifications.length}
                  </span>
                )}
              </button>

              {showNotifDropdown && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-1rem)] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
                    <span className="text-xs font-bold text-slate-900">
                      Thông báo KPI ({unreadKpiNotifications.length} chưa đọc)
                    </span>
                    {unreadKpiNotifications.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllKpiNotificationsRead(user, kpiNotifications)}
                        className="text-[11px] font-semibold text-[#C1272D] hover:underline"
                      >
                        Đánh dấu đã đọc tất cả
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                    {kpiNotifications.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-slate-400">
                        Chưa có thông báo nào dành cho {user.email}.
                      </div>
                    ) : (
                      kpiNotifications.slice(0, 20).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleViewPopupNotification(n)}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                            n.isRead ? 'opacity-75' : 'bg-red-50/35'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-1">
                              {n.assignmentTitle}
                            </p>
                            {!n.isRead && (
                              <span className="text-[10px] font-bold text-[#C1272D] shrink-0">
                                Mới
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5 line-clamp-2 leading-relaxed">
                            {n.message}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                            {new Date(n.createdAt).toLocaleString('vi-VN')}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Prominent System Admin Button (ONLY visible for ckhechag@gmail.com / system_admin) */}
          {isAuthenticated && systemRole === 'system_admin' && (
            <button
              type="button"
              onClick={() => {
                navigateTo('kpi');
                setOpenSystemAdminTick((t) => t + 1);
              }}
              title="Quản trị tài khoản admin — Cấp quyền, khóa và xóa tài khoản Hiệu trưởng"
              aria-label="Quản trị tài khoản admin"
              className="inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2.5 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-xs font-bold shadow-xs transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline min-[1180px]:hidden">Quản trị</span>
              <span className="hidden min-[1180px]:inline">Quản trị tài khoản admin</span>
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-white/20 text-white text-[10px] font-bold font-mono tabular-nums">
                {activeManagedAdminsCount}
              </span>
            </button>
          )}

          {/* Google OAuth Settings Button */}
          <button
            type="button"
            onClick={() => setShowOAuthSettings(true)}
            title="Cài đặt kết nối Google (OAuth Desktop / tệp JSON)"
            aria-label="Cài đặt kết nối Google"
            className="p-1.5 sm:p-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-[#C1272D] transition-colors shrink-0"
          >
            <Settings className="w-4 h-4" />
          </button>

          {isAuthenticated ? (
            <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0 shrink-0">
              <button
                type="button"
                onClick={() => setShowPrivacyModal(true)}
                title={`${user.name} (${user.email}) — Xem quyền riêng tư & kết nối`}
                className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-slate-100 transition-colors text-left min-w-0 max-w-[165px]"
              >
                <div className="relative shrink-0">
                  {user.picture ? (
                    <img
                      src={user.picture}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full border border-slate-200 object-cover"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-slate-800 text-white flex items-center justify-center text-xs font-bold">
                      {(user.name || 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
                  />
                </div>
                <div className="hidden md:block text-left min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 truncate leading-tight">
                    {user.name}
                  </p>
                  {systemRole === 'system_admin' ? (
                    <p className="text-[10px] font-bold text-[#C1272D] truncate leading-tight">
                      Admin hệ thống (Chủ sở hữu)
                    </p>
                  ) : systemRole === 'admin' ? (
                    <p className="text-[10px] font-semibold text-blue-700 truncate leading-tight">
                      Hiệu trưởng (Admin)
                    </p>
                  ) : systemRole === 'user' ? (
                    <p className="text-[10px] font-medium text-emerald-700 truncate leading-tight">
                      Cán bộ / Giáo viên
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-500 truncate leading-tight">
                      {user.email}
                    </p>
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={handleSignOut}
                title="Ngắt kết nối & Đăng xuất an toàn"
                className="p-1.5 sm:p-2 rounded-lg text-slate-500 hover:text-[#C1272D] hover:bg-red-50 transition-colors shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGoogleSignIn()}
              title="Đăng nhập Google (chỉ quyền hồ sơ cơ bản, không cảnh báo nhạy cảm)"
              className="relative gsi-material-button text-xs sm:text-sm py-1.5 px-3 disabled:opacity-65 disabled:cursor-not-allowed"
            >
              {isSigningIn ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#4285F4]" />
              ) : (
                <GoogleLogoSvg />
              )}
              <span className="hidden sm:inline">
                {isSigningIn ? 'Đang mở Google...' : 'Đăng nhập bằng Google'}
              </span>
              <span className="sm:hidden">{isSigningIn ? 'Đang mở...' : 'Đăng nhập'}</span>
              {!isSigningIn && (
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-white animate-pulse ml-0.5 shrink-0"
                />
              )}
            </button>
          )}

        </div>
      </header>

      {/* Compact Always-Visible 4 Module Tab Bar for Pop-up / Narrow Windows (< 960px) */}
      <nav
        aria-label="Thanh chuyển 4 phân hệ"
        className={`app-no-drag min-[960px]:hidden sticky ${
          isWindowsElectron ? 'top-[104px]' : 'top-[calc(4rem+env(safe-area-inset-top))]'
        } z-20 bg-white border-b border-slate-200 px-2 py-1.5 shadow-xs overflow-x-auto custom-scrollbar`}
      >
        <div className="grid grid-cols-4 gap-1 min-w-[330px]">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            const needsSignInDot =
              !isAuthenticated && (item.id === 'tasks' || item.id === 'documents');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                title={
                  needsSignInDot
                    ? `${item.label} — Đăng nhập Google để tự động đồng bộ Drive & Lịch`
                    : item.label
                }
                className={`relative min-h-[44px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1.5 sm:py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#C1272D] text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate max-w-full">{item.shortLabel}</span>
                {needsSignInDot && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full ${
                      isActive ? 'bg-amber-200' : 'bg-amber-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeModule}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
          >
            {activeModule === 'kpi' && (
              <WorkProgressKPI
                user={user}
                isAuthenticated={isAuthenticated}
                hasDriveToken={hasDriveToken}
                kpiAccount={kpiAccount}
                kpiRole={kpiRole}
                systemRole={systemRole}
                kpiAccounts={kpiAccounts}
                kpiAssignments={kpiAssignments}
                revokedAdmins={revokedAdmins}
                isLoadingKpi={isLoadingKpi}
                isSyncing={isSyncingKpi}
                cloudSyncStatus={cloudSyncStatus}
                cloudErrorCode={cloudErrorCode}
                cloudErrorMessage={cloudErrorMessage}
                lastDiagnosticError={lastDiagnosticError}
                syncNotice={kpiSyncNotice}
                onDismissSyncNotice={clearKpiSyncNotice}
                onReportCloudError={reportCloudError}
                onCheckRoleFromServer={checkRoleFromServer}
                isSigningIn={isSigningIn}
                focusAssignmentId={focusAssignmentId}
                openSystemAdminTick={openSystemAdminTick}
                onClearFocusAssignment={() => setFocusAssignmentId(null)}
                onRequestGoogleSignIn={() => void handleGoogleSignIn()}
                onRequestDriveAccess={handleRequestDriveAccess}
                onRefreshKpiRole={refreshKpiRole}
                onNotify={notify}
              />
            )}
            {activeModule === 'calendar_khmer' && <KhmerCalendar />}
            {activeModule === 'tasks' && (
              <Suspense fallback={<ModuleLoadingFallback />}>
                <LazyTaskManagement
                  user={user}
                  tasks={tasks}
                  isAuthenticated={isAuthenticated}
                  hasDriveToken={hasDriveToken}
                  onRequestDriveAccess={handleRequestDriveAccess}
                  onSaveTask={handleSaveTask}
                  onDeleteTasks={handleDeleteTasks}
                  onBackHome={() => navigateTo('kpi')}
                  onNotify={notify}
                />
              </Suspense>
            )}
            {activeModule === 'documents' && (
              <Suspense fallback={<ModuleLoadingFallback />}>
                <LazyOfficialDocumentManagement
                  user={user}
                  documents={documents}
                  isAuthenticated={isAuthenticated}
                  hasDriveToken={hasDriveToken}
                  isSigningIn={isSigningIn}
                  onSignIn={() => void handleGoogleSignIn()}
                  onRequestDriveAccess={handleRequestDriveAccess}
                  onSaveDocument={handleSaveDocument}
                  onDeleteDocument={handleDeleteDocument}
                  onBackHome={() => navigateTo('kpi')}
                  onNotify={notify}
                />
              </Suspense>
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-auto pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            <strong className="text-slate-700">MY WORK</strong> — Quản trị Tiến độ KPI, Lịch Khmer &amp; Văn bản Hành chính
          </span>
          <span className="text-center sm:text-right">
            {isAuthenticated
              ? isElectron && !firebaseSynced
                ? firebaseSyncWarning || FIREBASE_DESKTOP_SYNC_WARNING
                : 'Đồng bộ đám mây Firebase Firestore & Google Workspace'
              : isElectron
              ? 'Ứng dụng Desktop MY WORK (Windows) · Sẵn sàng đăng nhập Google'
              : `Phiên bản Web (${typeof window !== 'undefined' ? window.location.hostname || 'localhost' : 'localhost'}) · Đăng nhập Google để đồng bộ đám mây`}
          </span>
        </div>
      </footer>

      {/* Toast Notification Stack (bottom-left) */}
      <div className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] left-3 sm:left-5 right-3 sm:right-auto z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        <AnimatePresence>
          {toasts.map((toast) => {
            const Icon =
              toast.type === 'success'
                ? CheckCircle2
                : toast.type === 'error'
                ? AlertCircle
                : Info;
            const styleClass =
              toast.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : toast.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-slate-900 border-slate-800 text-white';
            return (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, x: -16, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -16, scale: 0.96 }}
                className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs font-medium leading-snug ${styleClass}`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-2 min-w-0">
                  <span>{toast.message}</span>
                  {toast.actionLabel && toast.onAction && (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                          toast.onAction?.();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-[11px] font-bold transition-colors"
                      >
                        {toast.actionLabel.includes('Drive') ? (
                          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Settings className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {toast.actionLabel}
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      {/* Floating Update Available / Post-Update Toast (bottom-right) */}
      <AnimatePresence>
        {isElectron &&
          !showUpdateModal &&
          ((Boolean(justUpdatedInfo) && !hasPendingUpdate) ||
            (hasPendingUpdate && !dismissedUpdateToast)) && (
            <UpdateToast
              status={updaterStatus}
              isApplying={isApplyingOta}
              autoApplyCountdown={autoApplyDeferred ? null : autoApplyCountdown}
              justUpdatedInfo={hasPendingUpdate ? null : justUpdatedInfo}
              onDismiss={() => setDismissedUpdateToast(true)}
              onDeferAutoApply={handleDeferAutoApply}
              onApplyOta={() => void handleApplyOtaNow()}
              onOpenModal={handleOpenUpdateModal}
              onInstallExe={() => void handleInstallUpdate()}
              onDismissJustUpdated={() => setJustUpdatedInfo(null)}
            />
          )}
      </AnimatePresence>

      {/* Auto-Update Modal (Lazy) */}
      <AnimatePresence>
        {showUpdateModal && (
          <Suspense fallback={null}>
            <LazyUpdateModal
              status={updaterStatus}
              isElectron={isElectron}
              isApplyingOta={isApplyingOta}
              autoApplyCountdown={autoApplyDeferred ? null : autoApplyCountdown}
              justUpdatedInfo={justUpdatedInfo}
              onClose={() => setShowUpdateModal(false)}
              onCheck={handleCheckUpdates}
              onDownload={handleDownloadUpdate}
              onApplyOta={() => void handleApplyOtaNow()}
              onDeferAutoApply={handleDeferAutoApply}
              onInstall={handleInstallUpdate}
            />
          </Suspense>
        )}
      </AnimatePresence>
      {/* Electron System Browser OAuth Waiting Modal */}
      <AnimatePresence>
        {showAuthWaiting && (
          <GoogleAuthWaitingModal
            title={
              authWaitingMode === 'syncing'
                ? 'Đang đồng bộ tài khoản vào máy chủ MY WORK...'
                : undefined
            }
            message={
              authWaitingMode === 'syncing'
                ? 'Pop-up đăng nhập Google đã hoàn tất. Đang xác thực phiên Firebase Auth và tải quyền KPI của bạn...'
                : undefined
            }
            showActions={authWaitingMode === 'popup'}
            onReopen={() => void handleReopenPendingAuth()}
            onCancel={() => void handleCancelPendingAuth()}
          />
        )}
      </AnimatePresence>

      {/* Desktop Firebase Safelist 1-time Guidance Modal */}
      <AnimatePresence>
        {safelistModalInfo && (
          <DesktopFirebaseSyncModal
            audienceClientId={safelistModalInfo.audienceClientId}
            firebaseProjectNumber={safelistModalInfo.firebaseProjectNumber}
            errorMessage={safelistModalInfo.errorMessage}
            isRetrying={isRetryingFirebaseSync}
            onRetry={() => void handleRetryDesktopFirebaseSync()}
            onClose={() => setSafelistModalInfo(null)}
          />
        )}
      </AnimatePresence>

      {/* Google Privacy & Incremental Scope Modal */}
      <AnimatePresence>
        {showPrivacyModal && isAuthenticated && (
          <GooglePrivacyModal
            user={user}
            grantedScopes={grantedScopes}
            isElectron={isElectron}
            isBusy={isSigningIn}
            firebaseSynced={firebaseSynced}
            firebaseSyncWarning={firebaseSyncWarning}
            onClose={() => setShowPrivacyModal(false)}
            onRequestScope={(scope) => void handleRequestScope(scope)}
            onSignOut={() => void handleSignOut()}
          />
        )}
      </AnimatePresence>

      {/* Google OAuth Desktop Settings Modal (Lazy) */}
      <AnimatePresence>
        {showOAuthSettings && (
          <Suspense fallback={null}>
            <LazyGoogleOAuthSettingsModal
              isElectron={isElectron}
              onClose={() => setShowOAuthSettings(false)}
              onSignInNow={() => {
                setShowOAuthSettings(false);
                void handleGoogleSignIn();
              }}
              onNotify={notify}
            />
          </Suspense>
        )}
      </AnimatePresence>

      {/* Web Unauthorized Domain 1-Tap Unlock Modal */}
      <AnimatePresence>
        {showUnauthorizedDomain && !isElectron && (
          <UnauthorizedDomainModal
            isRetrying={isSigningIn}
            onClose={() => setShowUnauthorizedDomain(false)}
            onRetrySignIn={() => {
              setShowUnauthorizedDomain(false);
              void handleGoogleSignIn();
            }}
          />
        )}
      </AnimatePresence>
      {/* Global Targeted KPI Pop-up Notification (mounts over any module) */}
      <AnimatePresence>
        {isAuthenticated && activePopupNotification && (
          <KpiPopupNotification
            notification={activePopupNotification}
            pendingCount={unreadKpiNotifications.length}
            onViewNow={handleViewPopupNotification}
            onDismiss={handleDismissPopupNotification}
          />
        )}
      </AnimatePresence>
      {/* Permanent Revocation / Lockout Modal Screen */}
      <AnimatePresence>
        {revokedLockRecord && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              className="w-full max-w-md bg-white rounded-2xl border border-red-200 shadow-2xl p-6 sm:p-8 text-center space-y-4"
            >
              <div className="w-14 h-14 rounded-2xl bg-red-50 text-[#C1272D] flex items-center justify-center mx-auto">
                <ShieldAlert className="w-7 h-7" />
              </div>
              <h2 className="text-lg font-bold text-slate-900">
                Tài khoản đã bị khóa hoặc xóa vĩnh viễn
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Tài khoản Admin của bạn đã bị Chủ sở hữu hệ thống khóa/xóa. Toàn bộ dữ liệu đã được xóa vĩnh viễn và không thể đăng nhập.{' '}
                <span className="block mt-1.5 text-xs text-slate-500">
                  Gmail: <strong className="font-mono text-slate-900">{revokedLockRecord.email}</strong> (
                  {revokedLockRecord.action === 'locked' ? 'Đã khóa vĩnh viễn' : 'Đã xóa vĩnh viễn'}).
                </span>
              </p>
              {revokedLockRecord.reason && (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                  Lý do: {revokedLockRecord.reason}
                </p>
              )}
              <button
                type="button"
                onClick={() => setRevokedLockRecord(null)}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-sm font-bold text-white transition-colors"
              >
                Đã hiểu
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mobile PWA Install Banner & iOS Safari 2-step guide (Web only) */}
      <PwaInstallBanner />
    </div>
  );
}

function MyWorkAppRoot() {
  const [user, setUser] = useState<User>(GUEST_USER);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [revokedLockRecord, setRevokedLockRecord] = useState<RevokedAccountRecord | null>(null);
  const [safelistModalInfo, setSafelistModalInfo] = useState<SafelistModalState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const deduplicateToast = useCallback(
    (
      message: string,
      type: 'success' | 'error' | 'info' = 'info',
      action?: { label: string; onClick: () => void }
    ) => {
      const duration = action ? 8000 : 3800;
      setToasts((prev) => {
        if (prev.some((t) => t.message === message && t.type === type)) {
          return prev;
        }
        const id = Date.now() + Math.floor(Math.random() * 1000);
        const timerId = window.setTimeout(() => {
          toastTimersRef.current.delete(id);
          setToasts((curr) => curr.filter((t) => t.id !== id));
        }, duration);
        toastTimersRef.current.set(id, timerId);
        return [
          ...prev,
          { id, message, type, actionLabel: action?.label, onAction: action?.onClick },
        ];
      });
    },
    []
  );

  const handleRevokedFromProvider = useCallback(
    (rec: RevokedAccountRecord) => {
      forceWipeLocalUserData(user.email, user.id);
      setRevokedLockRecord(rec);
      setIsAuthenticated(false);
      setUser(GUEST_USER);
      clearAccessToken();
      void signOutGoogleDualMode().catch(() => {});
      deduplicateToast(
        'Tài khoản Admin của bạn đã bị Chủ sở hữu hệ thống khóa/xóa. Toàn bộ dữ liệu đã được xóa vĩnh viễn và không thể đăng nhập.',
        'error'
      );
    },
    [user.email, user.id, deduplicateToast]
  );

  const handleRulesWarning = useCallback(
    (msg: string) => {
      deduplicateToast(msg, 'error');
    },
    [deduplicateToast]
  );

  const handleDesktopAudienceError = useCallback(
    (info: FirebaseAudienceErrorInfo & { errorMessage?: string | null }) => {
      setSafelistModalInfo({
        ...info,
        errorMessage: info.errorMessage || null,
      });
    },
    []
  );

  return (
    <KpiDataProvider
      user={user}
      isAuthenticated={isAuthenticated}
      onRevokedDetected={handleRevokedFromProvider}
      onRulesWarning={handleRulesWarning}
      onDesktopAudienceError={handleDesktopAudienceError}
    >
      <MyWorkAppContent
        user={user}
        setUser={setUser}
        isAuthenticated={isAuthenticated}
        setIsAuthenticated={setIsAuthenticated}
        revokedLockRecord={revokedLockRecord}
        setRevokedLockRecord={setRevokedLockRecord}
        safelistModalInfo={safelistModalInfo}
        setSafelistModalInfo={setSafelistModalInfo}
        deduplicateToast={deduplicateToast}
        toasts={toasts}
        setToasts={setToasts}
      />
    </KpiDataProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MyWorkAppRoot />
    </ErrorBoundary>
  );
}
