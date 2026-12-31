import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { User } from '../types';
import {
  KpiAccount,
  KpiAssignment,
  KpiNotification,
  KpiRole,
  RevokedAccountRecord,
  SystemRole,
} from '../types/kpi';
import { db, sanitizeFirestoreData } from '../services/firebaseService';
import {
  canSyncKpiWithFirestore,
  fetchMyKpiAccountFromServer,
  formatFirestoreSyncError,
  isAccountActive,
  isSystemAdminEmail,
  logKpiPermissionDiagnostic,
  lookupMyKpiAccountFallback,
  markKpiAccountActivated,
  normalizeEmail,
  readKpiUserCache,
  removeKpiUserCache,
  resolveSystemRole,
  subscribeKpiAccounts,
  subscribeKpiAssignments,
  subscribeKpiNotifications,
  subscribeRevokedAdmins,
  writeKpiUserCache,
} from '../services/kpiService';

const SAFETY_LOADING_TIMEOUT_MS = 2000;

export type CloudSyncStatus = 'synced' | 'syncing' | 'error' | 'offline';

export interface KpiDataContextValue {
  kpiAccount: KpiAccount | null;
  kpiRole: KpiRole | null;
  systemRole: SystemRole | null;
  kpiAccounts: KpiAccount[];
  kpiAssignments: KpiAssignment[];
  kpiNotifications: KpiNotification[];
  revokedAdmins: RevokedAccountRecord[];
  isInitialLoading: boolean;
  isSyncing: boolean;
  cloudSyncStatus: CloudSyncStatus;
  cloudErrorCode: string | null;
  cloudErrorMessage: string | null;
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
  children: React.ReactNode;
}

export const KpiDataProvider: React.FC<KpiDataProviderProps> = ({
  user,
  isAuthenticated,
  onRevokedDetected,
  onRulesWarning,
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
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const initialNotifLoadedRef = useRef(false);
  const seenNativeNotifIdsRef = useRef<Set<string>>(new Set());
  const onRevokedRef = useRef(onRevokedDetected);
  const onRulesWarningRef = useRef(onRulesWarning);
  const lastRulesToastEmailRef = useRef<string>('');
  const userRef = useRef(user);

  onRevokedRef.current = onRevokedDetected;
  onRulesWarningRef.current = onRulesWarning;
  userRef.current = user;

  const cleanEmail = isAuthenticated ? normalizeEmail(user.email) : '';
  const isOwnerSync = Boolean(cleanEmail && isSystemAdminEmail(cleanEmail));

  // Synchronous 0ms owner role recognition — never wait for network for ckhechag@gmail.com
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
      if (formatted.code === 'permission-denied' && lastRulesToastEmailRef.current !== cleanEmail) {
        lastRulesToastEmailRef.current = cleanEmail;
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
    initialNotifLoadedRef.current = false;
    seenNativeNotifIdsRef.current.clear();
    lastRulesToastEmailRef.current = '';
  }, []);

  const refreshKpiRole = useCallback(() => {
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
      return { granted: true, role: 'admin' as KpiRole };
    }

    setIsSyncing(true);
    removeKpiUserCache(targetEmail);
    try {
      const res = await fetchMyKpiAccountFromServer(activeUser);
      if (res.errorCode) {
        logKpiPermissionDiagnostic(
          'check-role-server-error',
          {
            email: targetEmail,
            code: res.errorCode,
            message: res.errorMessage || '',
          },
          'error'
        );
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
      if (res.revoked) {
        resetKpiState();
        onRevokedRef.current(res.revoked);
        return { granted: false, role: null };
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
        writeKpiUserCache(targetEmail, {
          account: res.account,
          role: resolvedRole,
          ...(Array.isArray(res.assignments) ? { assignments: res.assignments } : {}),
        });
        logKpiPermissionDiagnostic('check-role-server-granted', {
          email: targetEmail,
          role: resolvedRole,
          docId: res.account.id,
          isLegacyDocId: Boolean(res.isLegacyDocId),
          assignmentsCount: res.assignments?.length ?? null,
        });
        void markKpiAccountActivated(activeUser, res.account);
        setRefreshTick((t) => t + 1);
        return { granted: true, role: resolvedRole };
      }
      setKpiAccount(res.account);
      setKpiRole(null);
      setKpiAssignments([]);
      setCloudSyncStatus('synced');
      setCloudErrorCode(null);
      setCloudErrorMessage(null);
      writeKpiUserCache(targetEmail, { account: res.account, role: null, assignments: [] });
      logKpiPermissionDiagnostic('check-role-server-not-found', {
        email: targetEmail,
        foundInactive: Boolean(res.account && !isAccountActive(res.account)),
      });
      return { granted: false, role: null };
    } catch (err) {
      const formatted = formatFirestoreSyncError(err);
      logKpiPermissionDiagnostic(
        'check-role-server-exception',
        {
          email: targetEmail,
          code: formatted.code,
          message: err instanceof Error ? err.message : String(err),
        },
        'error'
      );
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
  }, [isAuthenticated, resetKpiState]);

  // STEP A: Instant Cache Hydration + 2 Single-Doc Real-Time Listeners (NEVER list before role is known!)
  useEffect(() => {
    if (!isAuthenticated || !cleanEmail) {
      resetKpiState();
      return;
    }

    const cached = readKpiUserCache(cleanEmail);
    const hasCache = Boolean(cached);

    if (cached) {
      if (Array.isArray(cached.accounts)) setKpiAccounts(cached.accounts);
      if (Array.isArray(cached.assignments)) setKpiAssignments(cached.assignments);
      if (Array.isArray(cached.notifications)) setKpiNotifications(cached.notifications);
      if (Array.isArray(cached.revokedAdmins)) setRevokedAdmins(cached.revokedAdmins);
      if (cached.account !== undefined) setKpiAccount(cached.account);
      if (!isOwnerSync && cached.role !== undefined) setKpiRole(cached.role);
    }

    if (isOwnerSync || hasCache) {
      setIsInitialLoading(false);
      if (isOwnerSync) {
        setKpiRole('admin');
      }
    } else {
      setIsInitialLoading(true);
    }

    setCloudErrorCode(null);
    setCloudErrorMessage(null);
    setSyncNotice(null);

    const activeUser = userRef.current;
    if (!canSyncKpiWithFirestore(activeUser)) {
      setIsInitialLoading(false);
      setIsSyncing(false);
      setCloudSyncStatus('offline');
      return;
    }

    setIsSyncing(true);
    setCloudSyncStatus('syncing');

    // Safety fuse: NEVER stay stuck on skeleton longer than 2000ms
    const safetyTimer = window.setTimeout(() => {
      setIsInitialLoading(false);
    }, SAFETY_LOADING_TIMEOUT_MS);

    // Owner (ckhechag@gmail.com): immediately granted, softly sync system_admins doc
    if (isOwnerSync) {
      const now = Date.now();
      void setDoc(
        doc(db, 'system_admins', cleanEmail),
        sanitizeFirestoreData({
          id: cleanEmail,
          email: cleanEmail,
          fullName: (activeUser.name || 'Admin hệ thống').slice(0, 200),
          role: 'system_admin',
          ...(activeUser.id && activeUser.id !== 'guest' ? { userUid: activeUser.id } : {}),
          lastLoginAt: now,
          updatedAt: now,
        }),
        { merge: true }
      ).catch((err) => {
        reportCloudError(err);
      });

      const unsubOwnerProfile = onSnapshot(
        doc(db, 'kpi_accounts', cleanEmail),
        (snap) => {
          if (snap.exists()) {
            const acc = snap.data() as KpiAccount;
            setKpiAccount(acc);
            writeKpiUserCache(cleanEmail, { account: acc, role: 'admin' });
            void markKpiAccountActivated(userRef.current, acc);
          }
          setCloudSyncStatus('synced');
          setCloudErrorCode(null);
          setCloudErrorMessage(null);
          setIsInitialLoading(false);
          window.clearTimeout(safetyTimer);
        },
        (err) => {
          reportCloudError(err);
          setIsInitialLoading(false);
          window.clearTimeout(safetyTimer);
        }
      );

      return () => {
        window.clearTimeout(safetyTimer);
        unsubOwnerProfile();
      };
    }

    // Non-owner: strictly open 2 single-doc real-time listeners (revoked_admins/{myEmail} & kpi_accounts/{myEmail})
    let isEffectCancelled = false;
    let fallbackAttempted = false;

    const unsubRevokedSelf = onSnapshot(
      doc(db, 'revoked_admins', cleanEmail),
      (snap) => {
        if (snap.exists()) {
          window.clearTimeout(safetyTimer);
          const rec = snap.data() as RevokedAccountRecord;
          resetKpiState();
          onRevokedRef.current(rec);
        }
      },
      (err) => {
        logKpiPermissionDiagnostic(
          'listener-revoked-self-error',
          {
            path: `revoked_admins/${cleanEmail}`,
            operation: 'get(snapshot)',
            code: formatFirestoreSyncError(err).code,
            message: err instanceof Error ? err.message : String(err),
          },
          'error'
        );
        reportCloudError(err);
      }
    );

    let unsubTenantRevoked: (() => void) | null = null;
    let currentTenantWatched = '';

    const applyAuthorizedAccount = (acc: KpiAccount) => {
      const resolvedRole: KpiRole = acc.role === 'admin' ? 'admin' : 'user';
      const active = isAccountActive(acc);

      setKpiAccount(acc);
      setCloudSyncStatus('synced');
      setCloudErrorCode(null);
      setCloudErrorMessage(null);
      setSyncNotice(null);

      if (!active) {
        setKpiRole(null);
        writeKpiUserCache(cleanEmail, { account: acc, role: null });
        return;
      }

      setKpiRole(resolvedRole);
      writeKpiUserCache(cleanEmail, { account: acc, role: resolvedRole });

      // Immediately record activatedAt + lastLoginAt + userUid so Principal sees "Đã kích hoạt" live
      void markKpiAccountActivated(userRef.current, acc);

      // If user belongs to a Principal tenant, watch tenant revocation in real time
      const tenantEmail = normalizeEmail(acc.tenantAdminEmail);
      if (resolvedRole === 'user' && tenantEmail && tenantEmail !== cleanEmail) {
        if (currentTenantWatched !== tenantEmail) {
          if (unsubTenantRevoked) unsubTenantRevoked();
          currentTenantWatched = tenantEmail;
          unsubTenantRevoked = onSnapshot(
            doc(db, 'revoked_admins', tenantEmail),
            (tSnap) => {
              if (tSnap.exists()) {
                const rec = tSnap.data() as RevokedAccountRecord;
                resetKpiState();
                onRevokedRef.current(rec);
              }
            },
            () => {
              // Ignore transient errors on tenant check
            }
          );
        }
      } else if (unsubTenantRevoked) {
        unsubTenantRevoked();
        unsubTenantRevoked = null;
        currentTenantWatched = '';
      }
    };

    const unsubMyAccount = onSnapshot(
      doc(db, 'kpi_accounts', cleanEmail),
      (snap) => {
        if (isEffectCancelled) return;
        window.clearTimeout(safetyTimer);
        setIsInitialLoading(false);

        if (!snap.exists()) {
          if (!fallbackAttempted) {
            fallbackAttempted = true;
            setIsSyncing(true);
            void lookupMyKpiAccountFallback(userRef.current, cleanEmail)
              .then((fb) => {
                if (isEffectCancelled) return;
                setIsSyncing(false);
                if (fb.account) {
                  applyAuthorizedAccount(fb.account);
                  return;
                }
                if (fb.errorCode) {
                  setCloudSyncStatus('error');
                  setCloudErrorCode(fb.errorCode);
                  setCloudErrorMessage(fb.errorMessage || null);
                  setSyncNotice(fb.errorMessage || null);
                  return;
                }
                setKpiAccount(null);
                setKpiRole(null);
                setKpiAccounts([]);
                setKpiAssignments([]);
                setKpiNotifications([]);
                setCloudSyncStatus('synced');
                setCloudErrorCode(null);
                setCloudErrorMessage(null);
                writeKpiUserCache(cleanEmail, { account: null, role: null, assignments: [] });
                if (unsubTenantRevoked) {
                  unsubTenantRevoked();
                  unsubTenantRevoked = null;
                  currentTenantWatched = '';
                }
              })
              .catch((fbErr) => {
                if (isEffectCancelled) return;
                setIsSyncing(false);
                reportCloudError(fbErr);
              });
          } else {
            setIsSyncing(false);
          }
          return;
        }

        setIsSyncing(false);
        const raw = snap.data() as KpiAccount;
        const normalized: KpiAccount = {
          ...raw,
          id: snap.id,
          email: normalizeEmail(raw.email || snap.id),
          role: raw.role === 'admin' ? 'admin' : 'user',
          isActive: typeof raw.isActive === 'boolean' ? raw.isActive : raw.status !== 'inactive',
          status:
            (typeof raw.isActive === 'boolean' ? raw.isActive : raw.status !== 'inactive')
              ? 'active'
              : 'inactive',
        };
        applyAuthorizedAccount(normalized);
      },
      (err) => {
        if (isEffectCancelled) return;
        window.clearTimeout(safetyTimer);
        setIsInitialLoading(false);
        setIsSyncing(false);
        logKpiPermissionDiagnostic(
          'listener-my-account-error',
          {
            path: `kpi_accounts/${cleanEmail}`,
            operation: 'get(snapshot)',
            code: formatFirestoreSyncError(err).code,
            message: err instanceof Error ? err.message : String(err),
          },
          'error'
        );
        reportCloudError(err);
      }
    );

    return () => {
      isEffectCancelled = true;
      window.clearTimeout(safetyTimer);
      unsubRevokedSelf();
      unsubMyAccount();
      if (unsubTenantRevoked) unsubTenantRevoked();
    };
  }, [isAuthenticated, user.id, cleanEmail, isOwnerSync, refreshTick, resetKpiState, reportCloudError]);

  // STEP B: Role-Scoped Collection Listeners (ONLY after Step A confirms active role!)
  useEffect(() => {
    if (!isAuthenticated || !cleanEmail || !effectiveKpiRole) return;
    if (!isOwnerSync && kpiAccount && !isAccountActive(kpiAccount)) return;
    const activeUser = userRef.current;
    if (!canSyncKpiWithFirestore(activeUser)) return;

    const isAdmin = effectiveKpiRole === 'admin';
    let accountsSettled = !isAdmin && !isOwnerSync; // User role skips collection(kpi_accounts)!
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

    const handleSyncError = (err: unknown) => {
      setIsInitialLoading(false);
      setIsSyncing(false);
      reportCloudError(err);
    };

    setIsSyncing(true);

    // User role NEVER lists kpi_accounts collection (uses single-doc myAccount from Step A)
    const unsubAccounts =
      isAdmin || isOwnerSync
        ? subscribeKpiAccounts(
            activeUser,
            true,
            (list) => {
              accountsSettled = true;
              setKpiAccounts(list);
              writeKpiUserCache(cleanEmail, { accounts: list });
              const mine = list.find((a) => normalizeEmail(a.email) === cleanEmail);
              if (mine) {
                setKpiAccount(mine);
                writeKpiUserCache(cleanEmail, { account: mine });
              }
              markSettled();
            },
            handleSyncError
          )
        : () => {};

    const unsubAssignments = subscribeKpiAssignments(
      activeUser,
      isAdmin || isOwnerSync,
      (list) => {
        assignmentsSettled = true;
        setKpiAssignments(list);
        writeKpiUserCache(cleanEmail, { assignments: list });
        markSettled();
      },
      handleSyncError
    );

    const unsubNotifications = subscribeKpiNotifications(
      activeUser,
      (list) => {
        const strictMine = list.filter((n) => normalizeEmail(n.recipientEmail) === cleanEmail);
        setKpiNotifications(strictMine);
        writeKpiUserCache(cleanEmail, { notifications: strictMine });

        const unread = strictMine.filter((n) => !n.isRead);
        if (!initialNotifLoadedRef.current) {
          initialNotifLoadedRef.current = true;
          unread.forEach((n) => seenNativeNotifIdsRef.current.add(n.id));
        } else if (window.electronAPI?.notification?.show) {
          for (const n of unread) {
            if (!seenNativeNotifIdsRef.current.has(n.id)) {
              seenNativeNotifIdsRef.current.add(n.id);
              void window.electronAPI.notification.show({
                title: `MY WORK · ${n.assignmentTitle}`,
                body: n.message,
                assignmentId: n.assignmentId,
                notificationId: n.id,
              });
            }
          }
        }
      },
      handleSyncError
    );

    const unsubRevokedList = isOwnerSync
      ? subscribeRevokedAdmins(
          activeUser,
          (list) => {
            setRevokedAdmins(list);
            writeKpiUserCache(cleanEmail, { revokedAdmins: list });
          },
          handleSyncError
        )
      : () => setRevokedAdmins([]);

    const syncFuse = window.setTimeout(() => {
      setIsSyncing(false);
      setIsInitialLoading(false);
    }, SAFETY_LOADING_TIMEOUT_MS);

    return () => {
      window.clearTimeout(syncFuse);
      unsubAccounts();
      unsubAssignments();
      unsubNotifications();
      unsubRevokedList();
    };
  }, [
    isAuthenticated,
    user.id,
    cleanEmail,
    effectiveKpiRole,
    isOwnerSync,
    kpiAccount?.isActive,
    kpiAccount?.status,
    refreshTick,
    reportCloudError,
  ]);

  // Keep user's own single-doc profile mirrored in kpiAccounts for User role components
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
      kpiAccounts: effectiveKpiAccounts,
      kpiAssignments,
      kpiNotifications,
      revokedAdmins,
      isInitialLoading,
      isSyncing,
      cloudSyncStatus,
      cloudErrorCode,
      cloudErrorMessage,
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
