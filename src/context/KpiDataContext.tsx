import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { User } from '../types';
import {
  KpiAccount,
  KpiAssignment,
  KpiNotification,
  KpiRole,
  RevokedAccountRecord,
  SystemRole,
} from '../types/kpi';
import { db, ensureFirebaseAuthReady } from '../services/firebaseService';
import {
  FirebaseAudienceErrorInfo,
  ensureDesktopFirebaseSessionSynced,
  isDesktopRuntime,
} from '../services/authService';
import {
  KPI_COLLECTIONS,
  KpiDiagnosticError,
  canSyncKpiWithFirestore,
  clearKpiDiagnosticError,
  fetchMyKpiAccountFromServer,
  formatFirestoreSyncError,
  getLastKpiDiagnosticError,
  isAccountActive,
  isSystemAdminEmail,
  logKpiPermissionDiagnostic,
  mapKpiAccountDoc,
  markKpiAccountActivated,
  normalizeEmail,
  readKpiUserCache,
  recordKpiDiagnosticError,
  removeKpiUserCache,
  resolveSystemRole,
  selfHealAdminAccounts,
  subscribeKpiAccounts,
  subscribeKpiAssignments,
  subscribeKpiNotifications,
  subscribeLastKpiDiagnosticError,
  subscribePrincipals,
  subscribeRevokedAccount,
  subscribeRevokedAdmins,
  writeKpiUserCache,
} from '../services/kpiService';

const SAFETY_LOADING_TIMEOUT_MS = 2500;

export type CloudSyncStatus = 'synced' | 'syncing' | 'error' | 'offline';

export interface KpiDataContextValue {
  kpiAccount: KpiAccount | null;
  kpiRole: KpiRole | null;
  systemRole: SystemRole | null;
  isSeedPrincipal: boolean;
  kpiAccounts: KpiAccount[];
  kpiAssignments: KpiAssignment[];
  kpiNotifications: KpiNotification[];
  revokedAdmins: RevokedAccountRecord[];
  isInitialLoading: boolean;
  isSyncing: boolean;
  cloudSyncStatus: CloudSyncStatus;
  cloudErrorCode: string | null;
  cloudErrorMessage: string | null;
  lastDiagnosticError: KpiDiagnosticError | null;
  syncNotice: string | null;
  clearSyncNotice: () => void;
  reportCloudError: (err: unknown) => void;
  refreshKpiRole: () => void;
  checkRoleFromServer: () => Promise<{
    granted: boolean;
    role: KpiRole | null;
    errorCode?: string;
    errorMessage?: string;
  }>;
  resetKpiState: () => void;
}

const KpiDataContext = createContext<KpiDataContextValue | null>(null);

interface KpiDataProviderProps {
  user: User;
  isAuthenticated: boolean;
  onRevokedDetected: (record: RevokedAccountRecord) => void;
  onRulesWarning?: (message: string) => void;
  onDesktopAudienceError?: (info: FirebaseAudienceErrorInfo & { errorMessage?: string | null }) => void;
  children: React.ReactNode;
}

export const KpiDataProvider: React.FC<KpiDataProviderProps> = ({
  user,
  isAuthenticated,
  onRevokedDetected,
  onRulesWarning,
  onDesktopAudienceError,
  children,
}) => {
  const [kpiAccount, setKpiAccount] = useState<KpiAccount | null>(null);
  const [kpiRole, setKpiRole] = useState<KpiRole | null>(null);
  const [kpiAccounts, setKpiAccounts] = useState<KpiAccount[]>([]);
  const [kpiAssignments, setKpiAssignments] = useState<KpiAssignment[]>([]);
  const [kpiNotifications, setKpiNotifications] = useState<KpiNotification[]>([]);
  const [revokedAdmins, setRevokedAdmins] = useState<RevokedAccountRecord[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('offline');
  const [cloudErrorCode, setCloudErrorCode] = useState<string | null>(null);
  const [cloudErrorMessage, setCloudErrorMessage] = useState<string | null>(null);
  const [lastDiagnosticError, setLastDiagnosticError] = useState<KpiDiagnosticError | null>(() =>
    getLastKpiDiagnosticError()
  );
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const initialNotifLoadedRef = useRef(false);
  const seenNativeNotifIdsRef = useRef<Set<string>>(new Set());
  const onRulesWarningRef = useRef(onRulesWarning);
  const onRevokedDetectedRef = useRef(onRevokedDetected);
  const onDesktopAudienceErrorRef = useRef(onDesktopAudienceError);
  const lastRulesToastKeyRef = useRef<string>('');
  const selfHealedSessionRef = useRef<boolean>(false);
  const userRef = useRef(user);

  onRulesWarningRef.current = onRulesWarning;
  onRevokedDetectedRef.current = onRevokedDetected;
  onDesktopAudienceErrorRef.current = onDesktopAudienceError;
  userRef.current = user;

  useEffect(() => {
    return subscribeLastKpiDiagnosticError((err) => {
      setLastDiagnosticError(err);
    });
  }, []);

  const cleanEmail = isAuthenticated ? normalizeEmail(user.email) : '';
  const isOwnerSync = Boolean(cleanEmail && isSystemAdminEmail(cleanEmail));

  const effectiveKpiRole: KpiRole | null = isAuthenticated
    ? isOwnerSync
      ? 'admin'
      : kpiRole
    : null;

  const systemRole: SystemRole | null = useMemo(
    () => (isAuthenticated ? resolveSystemRole(user.email, kpiAccount) : null),
    [isAuthenticated, user.email, kpiAccount]
  );

  const reportCloudError = useCallback(
    (err: unknown) => {
      const formatted = formatFirestoreSyncError(err);
      setCloudSyncStatus('error');
      setCloudErrorCode(formatted.code);
      setCloudErrorMessage(formatted.message);
      setSyncNotice(formatted.message);

      // Deduplicate warning toast so duplicate red banners never stack
      const dedupeKey = `${cleanEmail}:${formatted.code}:${formatted.operationLabel || ''}`;
      if (formatted.code === 'permission-denied' && lastRulesToastKeyRef.current !== dedupeKey) {
        lastRulesToastKeyRef.current = dedupeKey;
        onRulesWarningRef.current?.(formatted.message);
      }
    },
    [cleanEmail]
  );

  const resetKpiState = useCallback(() => {
    setKpiAccount(null);
    setKpiRole(null);
    setKpiAccounts([]);
    setKpiAssignments([]);
    setKpiNotifications([]);
    setRevokedAdmins([]);
    setIsInitialLoading(false);
    setIsSyncing(false);
    setCloudSyncStatus('offline');
    setCloudErrorCode(null);
    setCloudErrorMessage(null);
    setSyncNotice(null);
    clearKpiDiagnosticError();
    initialNotifLoadedRef.current = false;
    seenNativeNotifIdsRef.current.clear();
    lastRulesToastKeyRef.current = '';
    selfHealedSessionRef.current = false;
  }, []);

  const refreshKpiRole = useCallback(() => {
    lastRulesToastKeyRef.current = '';
    setRefreshTick((t) => t + 1);
  }, []);

  const clearSyncNotice = useCallback(() => {
    setSyncNotice(null);
  }, []);

  const checkRoleFromServer = useCallback(async () => {
    const activeUser = userRef.current;
    const targetEmail = normalizeEmail(activeUser.email);
    if (!isAuthenticated || !targetEmail) {
      return { granted: false, role: null };
    }
    if (isSystemAdminEmail(targetEmail)) {
      setKpiRole('admin');
      setCloudSyncStatus('synced');
      setCloudErrorCode(null);
      setCloudErrorMessage(null);
      lastRulesToastKeyRef.current = '';
      setRefreshTick((t) => t + 1);
      return { granted: true, role: 'admin' as KpiRole };
    }

    setIsSyncing(true);
    removeKpiUserCache(targetEmail);
    try {
      let fbUser = await ensureFirebaseAuthReady(5000);
      if (!fbUser && isDesktopRuntime()) {
        const recovered = await ensureDesktopFirebaseSessionSynced(activeUser);
        if (recovered.synced) {
          fbUser = await ensureFirebaseAuthReady(5000);
        } else if (recovered.audienceError) {
          onDesktopAudienceErrorRef.current?.({
            ...recovered.audienceError,
            errorMessage: recovered.errorMessage || null,
          });
        }
      }
      if (!fbUser) {
        const msg =
          'Chưa có phiên xác thực Firebase Auth (unauthenticated) · Email Firebase Auth: (chưa có phiên Firebase Auth). Vui lòng đăng xuất và đăng nhập lại bằng Google.';
        setCloudSyncStatus('offline');
        setCloudErrorCode('unauthenticated');
        setCloudErrorMessage(msg);
        setSyncNotice(msg);
        return {
          granted: false,
          role: null,
          errorCode: 'unauthenticated',
          errorMessage: msg,
        };
      }
      const res = await fetchMyKpiAccountFromServer(activeUser);
      if (res.revoked) {
        onRevokedDetectedRef.current(res.revoked);
        return { granted: false, role: null };
      }
      if (res.errorCode) {
        setCloudSyncStatus('error');
        setCloudErrorCode(res.errorCode);
        setCloudErrorMessage(res.errorMessage || null);
        setSyncNotice(res.errorMessage || null);
        return {
          granted: false,
          role: null,
          errorCode: res.errorCode,
          errorMessage: res.errorMessage,
        };
      }
      if (res.account && isAccountActive(res.account)) {
        const resolvedRole: KpiRole = res.account.role === 'admin' ? 'admin' : 'user';
        setKpiAccount(res.account);
        setKpiRole(resolvedRole);
        if (Array.isArray(res.assignments)) {
          setKpiAssignments(res.assignments);
        }
        setCloudSyncStatus('synced');
        setCloudErrorCode(null);
        setCloudErrorMessage(null);
        setSyncNotice(null);
        lastRulesToastKeyRef.current = '';
        clearKpiDiagnosticError();
        writeKpiUserCache(targetEmail, {
          account: res.account,
          role: resolvedRole,
          ...(Array.isArray(res.assignments) ? { assignments: res.assignments } : {}),
        });
        logKpiPermissionDiagnostic('check-role-server-granted', {
          email: targetEmail,
          role: resolvedRole,
          tenantAdminEmail: res.account.tenantAdminEmail || null,
        });
        void markKpiAccountActivated(activeUser, res.account);
        setRefreshTick((t) => t + 1);
        return { granted: true, role: resolvedRole };
      }

      setKpiAccount(res.account);
      setKpiRole(null);
      setKpiAssignments([]);
      setKpiNotifications([]);
      setCloudSyncStatus('synced');
      setCloudErrorCode(null);
      setCloudErrorMessage(null);
      writeKpiUserCache(targetEmail, { account: res.account, role: null, assignments: [] });
      return { granted: false, role: null };
    } catch (err) {
      const formatted = formatFirestoreSyncError(err);
      setCloudSyncStatus(formatted.code === 'unauthenticated' ? 'offline' : 'error');
      setCloudErrorCode(formatted.code);
      setCloudErrorMessage(formatted.message);
      setSyncNotice(formatted.message);
      return {
        granted: false,
        role: null,
        errorCode: formatted.code,
        errorMessage: formatted.message,
      };
    } finally {
      setIsSyncing(false);
    }
  }, [isAuthenticated]);

  // STEP A: Strict Auth Gate -> Single Doc Role Discovery (kpi_accounts/{cleanEmail}) + revoked_admins check
  useEffect(() => {
    if (!isAuthenticated || !cleanEmail) {
      resetKpiState();
      return;
    }

    const cached = readKpiUserCache(cleanEmail);
    if (cached && !isOwnerSync) {
      if (Array.isArray(cached.assignments)) setKpiAssignments(cached.assignments);
      if (Array.isArray(cached.notifications)) setKpiNotifications(cached.notifications);
      if (cached.account !== undefined) setKpiAccount(cached.account);
      if (cached.role !== undefined) setKpiRole(cached.role);
    }

    if (isOwnerSync) {
      setKpiRole('admin');
      setKpiAssignments([]);
      setKpiNotifications([]);
      setIsInitialLoading(false);
    } else if (cached) {
      setIsInitialLoading(false);
    } else {
      setIsInitialLoading(true);
    }

    setCloudErrorCode(null);
    setCloudErrorMessage(null);
    setSyncNotice(null);

    let isEffectCancelled = false;
    const cleanups: Array<() => void> = [];
    const safetyTimer = window.setTimeout(() => {
      setIsInitialLoading(false);
    }, SAFETY_LOADING_TIMEOUT_MS);

    const startListeners = async () => {
      // STRICT GUARD: NEVER attach onSnapshot before Firebase Auth confirms a real session
      let fbUser = await ensureFirebaseAuthReady(5000);
      if (isEffectCancelled) return;

      const activeUser = userRef.current;
      if (!fbUser && isDesktopRuntime()) {
        const recovered = await ensureDesktopFirebaseSessionSynced(activeUser);
        if (isEffectCancelled) return;
        if (recovered.synced) {
          fbUser = await ensureFirebaseAuthReady(5000);
          if (isEffectCancelled) return;
        } else if (recovered.audienceError) {
          onDesktopAudienceErrorRef.current?.({
            ...recovered.audienceError,
            errorMessage: recovered.errorMessage || null,
          });
        }
      }
      if (!fbUser || !canSyncKpiWithFirestore(activeUser)) {
        window.clearTimeout(safetyTimer);
        setIsInitialLoading(false);
        setIsSyncing(false);
        setCloudSyncStatus('offline');
        setCloudErrorCode('unauthenticated');
        setCloudErrorMessage(
          'Chưa có phiên xác thực Firebase Auth (unauthenticated). Vui lòng đăng xuất và đăng nhập lại bằng Google.'
        );
        return;
      }

      if (isOwnerSync) {
        window.clearTimeout(safetyTimer);
        setIsInitialLoading(false);
        setIsSyncing(false);
        setCloudSyncStatus('synced');
        return;
      }

      setIsSyncing(true);
      setCloudSyncStatus('syncing');

      // Single GET on revoked_admins/{myEmail}
      const unsubSelfRevoked = subscribeRevokedAccount(activeUser, cleanEmail, (rec) => {
        if (isEffectCancelled) return;
        onRevokedDetectedRef.current(rec);
      });
      cleanups.push(unsubSelfRevoked);

      // Single GET on kpi_accounts/{myEmail} (User NEVER calls list on kpi_accounts!)
      const unsubMyAccount = onSnapshot(
        doc(db, KPI_COLLECTIONS.accounts, cleanEmail),
        (snap) => {
          if (isEffectCancelled) return;
          window.clearTimeout(safetyTimer);
          setIsInitialLoading(false);
          setIsSyncing(false);

          if (!snap.exists()) {
            setKpiAccount(null);
            setKpiRole(null);
            setKpiAccounts([]);
            setKpiAssignments([]);
            setKpiNotifications([]);
            setCloudSyncStatus('synced');
            setCloudErrorCode(null);
            setCloudErrorMessage(null);
            writeKpiUserCache(cleanEmail, { account: null, role: null, assignments: [], notifications: [] });
            return;
          }

          const mapped = mapKpiAccountDoc(snap.id, snap.data() as Record<string, unknown>);
          setKpiAccount(mapped);
          setCloudSyncStatus('synced');
          setCloudErrorCode(null);
          setCloudErrorMessage(null);

          if (!isAccountActive(mapped)) {
            setKpiRole(null);
            setKpiAssignments([]);
            setKpiNotifications([]);
            writeKpiUserCache(cleanEmail, { account: mapped, role: null, assignments: [], notifications: [] });
            return;
          }

          const nextRole: KpiRole = mapped.role === 'admin' ? 'admin' : 'user';
          setKpiRole(nextRole);
          writeKpiUserCache(cleanEmail, { account: mapped, role: nextRole });
          void markKpiAccountActivated(userRef.current, mapped);
        },
        (err) => {
          if (isEffectCancelled) return;
          window.clearTimeout(safetyTimer);
          setIsInitialLoading(false);
          setIsSyncing(false);
          recordKpiDiagnosticError(`${KPI_COLLECTIONS.accounts}/${cleanEmail}`, 'get(snapshot)', err);
          reportCloudError(err);
        }
      );
      cleanups.push(unsubMyAccount);
    };

    void startListeners();

    return () => {
      isEffectCancelled = true;
      window.clearTimeout(safetyTimer);
      cleanups.forEach((fn) => fn());
    };
  }, [isAuthenticated, user.id, cleanEmail, isOwnerSync, refreshTick, resetKpiState, reportCloudError]);

  // Also check revoked_admins/{tenantAdminEmail} for active Users in real time (single GET)
  const myTenantAdminEmail =
    !isOwnerSync && effectiveKpiRole === 'user'
      ? normalizeEmail(kpiAccount?.tenantAdminEmail || kpiAccount?.adminEmail)
      : '';

  useEffect(() => {
    if (!isAuthenticated || !myTenantAdminEmail || myTenantAdminEmail === cleanEmail) return;
    let cancelled = false;
    let unsub = () => {};
    void (async () => {
      const fbUser = await ensureFirebaseAuthReady(5000);
      if (cancelled || !fbUser || !canSyncKpiWithFirestore(userRef.current)) return;
      unsub = subscribeRevokedAccount(userRef.current, myTenantAdminEmail, (rec) => {
        if (!cancelled) onRevokedDetectedRef.current(rec);
      });
    })();
    return () => {
      cancelled = true;
      unsub();
    };
  }, [isAuthenticated, cleanEmail, myTenantAdminEmail]);

  // STEP B: Rules-matched Collection Listeners (always gated on verified Firebase Auth)
  useEffect(() => {
    if (!isAuthenticated || !cleanEmail || !effectiveKpiRole) return;
    if (!isOwnerSync && kpiAccount && !isAccountActive(kpiAccount)) return;

    let cancelled = false;
    const cleanups: Array<() => void> = [];

    const handleSyncError = (err: unknown) => {
      if (cancelled) return;
      setIsInitialLoading(false);
      setIsSyncing(false);
      reportCloudError(err);
    };

    const startCollections = async () => {
      const fbUser = await ensureFirebaseAuthReady(5000);
      if (cancelled) return;
      const activeUser = userRef.current;
      if (!fbUser || !canSyncKpiWithFirestore(activeUser)) return;

      // Tier 1: System Admin (ckhechag@gmail.com)
      if (isOwnerSync) {
        setIsSyncing(true);
        setKpiAssignments([]);
        setKpiNotifications([]);

        if (!selfHealedSessionRef.current) {
          selfHealedSessionRef.current = true;
          void selfHealAdminAccounts(activeUser).catch(() => {});
        }

        const unsubPrincipals = subscribePrincipals(
          activeUser,
          (list) => {
            if (cancelled) return;
            setKpiAccounts(list);
            setIsSyncing(false);
            setIsInitialLoading(false);
            setCloudSyncStatus('synced');
            setCloudErrorCode(null);
            setCloudErrorMessage(null);
            writeKpiUserCache(cleanEmail, { accounts: list });
          },
          handleSyncError
        );
        const unsubRevoked = subscribeRevokedAdmins(activeUser, (records) => {
          if (!cancelled) setRevokedAdmins(records);
        });
        cleanups.push(unsubPrincipals, unsubRevoked);
        return;
      }

      // Tier 2 (Principal Admin) & Tier 3 (Staff User)
      const isAdmin = effectiveKpiRole === 'admin';
      let accountsSettled = !isAdmin;
      let assignmentsSettled = false;

      const markSettled = () => {
        if (accountsSettled && assignmentsSettled) {
          setIsSyncing(false);
          setCloudSyncStatus('synced');
          setCloudErrorCode(null);
          setCloudErrorMessage(null);
        }
        setIsInitialLoading(false);
      };

      setIsSyncing(true);

      if (isAdmin) {
        const unsubStaff = subscribeKpiAccounts(
          activeUser,
          true,
          (list) => {
            if (cancelled) return;
            accountsSettled = true;
            setKpiAccounts(list);
            writeKpiUserCache(cleanEmail, { accounts: list });
            markSettled();
          },
          handleSyncError
        );
        cleanups.push(unsubStaff);
      }

      const unsubTasks = subscribeKpiAssignments(
        activeUser,
        isAdmin,
        myTenantAdminEmail || undefined,
        (list) => {
          if (cancelled) return;
          assignmentsSettled = true;
          setKpiAssignments(list);
          writeKpiUserCache(cleanEmail, { assignments: list });
          markSettled();
        },
        handleSyncError
      );

      const unsubNotifs = subscribeKpiNotifications(
        activeUser,
        isAdmin,
        myTenantAdminEmail || undefined,
        (list) => {
          if (cancelled) return;
          setKpiNotifications(list);
          writeKpiUserCache(cleanEmail, { notifications: list });

          const unread = list.filter((n) => !n.isRead);
          if (!initialNotifLoadedRef.current) {
            initialNotifLoadedRef.current = true;
            unread.forEach((n) => seenNativeNotifIdsRef.current.add(n.id));
          } else if (window.electronAPI?.notification?.show) {
            for (const n of unread) {
              if (!seenNativeNotifIdsRef.current.has(n.id)) {
                seenNativeNotifIdsRef.current.add(n.id);
                void window.electronAPI.notification.show({
                  title: `MY WORK · ${n.taskTitle || n.assignmentTitle}`,
                  body: n.message,
                  assignmentId: n.taskId || n.assignmentId,
                  notificationId: n.id,
                });
              }
            }
          }
        },
        handleSyncError
      );

      const syncFuse = window.setTimeout(() => {
        if (!cancelled) {
          setIsSyncing(false);
          setIsInitialLoading(false);
        }
      }, SAFETY_LOADING_TIMEOUT_MS);

      cleanups.push(
        () => window.clearTimeout(syncFuse),
        unsubTasks,
        unsubNotifs
      );
    };

    void startCollections();

    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
    };
  }, [
    isAuthenticated,
    user.id,
    cleanEmail,
    effectiveKpiRole,
    isOwnerSync,
    myTenantAdminEmail,
    kpiAccount?.isActive,
    kpiAccount?.status,
    refreshTick,
    reportCloudError,
  ]);

  const effectiveKpiAccounts = useMemo(() => {
    if (effectiveKpiRole === 'user' && !isOwnerSync) {
      return kpiAccount ? [kpiAccount] : [];
    }
    return kpiAccounts;
  }, [effectiveKpiRole, isOwnerSync, kpiAccount, kpiAccounts]);

  const value = useMemo<KpiDataContextValue>(
    () => ({
      kpiAccount,
      kpiRole: effectiveKpiRole,
      systemRole,
      isSeedPrincipal: false,
      kpiAccounts: effectiveKpiAccounts,
      kpiAssignments,
      kpiNotifications,
      revokedAdmins,
      isInitialLoading,
      isSyncing,
      cloudSyncStatus,
      cloudErrorCode,
      cloudErrorMessage,
      lastDiagnosticError,
      syncNotice,
      clearSyncNotice,
      reportCloudError,
      refreshKpiRole,
      checkRoleFromServer,
      resetKpiState,
    }),
    [
      kpiAccount,
      effectiveKpiRole,
      systemRole,
      effectiveKpiAccounts,
      kpiAssignments,
      kpiNotifications,
      revokedAdmins,
      isInitialLoading,
      isSyncing,
      cloudSyncStatus,
      cloudErrorCode,
      cloudErrorMessage,
      lastDiagnosticError,
      syncNotice,
      clearSyncNotice,
      reportCloudError,
      refreshKpiRole,
      checkRoleFromServer,
      resetKpiState,
    ]
  );

  return <KpiDataContext.Provider value={value}>{children}</KpiDataContext.Provider>;
};

export function useKpiData(): KpiDataContextValue {
  const ctx = useContext(KpiDataContext);
  if (!ctx) {
    throw new Error('useKpiData must be used inside KpiDataProvider');
  }
  return ctx;
}
