import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { User } from '../types';
import {
  KpiAccount,
  KpiAssignment,
  KpiNotification,
  KpiRole,
  RevokedAccountRecord,
  SystemRole,
} from '../types/kpi';
import {
  isPermissionDeniedError,
  isSystemAdminEmail,
  normalizeEmail,
  readKpiUserCache,
  resolveSystemRole,
  resolveUserRole,
  subscribeKpiAccounts,
  subscribeKpiAssignments,
  subscribeKpiNotifications,
  subscribeRevokedAdmins,
  writeKpiUserCache,
} from '../services/kpiService';

const SAFETY_LOADING_TIMEOUT_MS = 2000;
const PERMISSION_DENIED_NOTICE =
  'Chế độ đồng bộ Firestore đang bị giới hạn quyền (cần Publish firestore.rules). Đang chạy mượt ở chế độ cục bộ.';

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
  syncNotice: string | null;
  clearSyncNotice: () => void;
  refreshKpiRole: () => void;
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
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const initialNotifLoadedRef = useRef(false);
  const seenNativeNotifIdsRef = useRef<Set<string>>(new Set());
  const onRevokedRef = useRef(onRevokedDetected);
  const onRulesWarningRef = useRef(onRulesWarning);
  const lastRulesToastEmailRef = useRef<string>('');

  onRevokedRef.current = onRevokedDetected;
  onRulesWarningRef.current = onRulesWarning;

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

  const resetKpiState = useCallback(() => {
    setKpiAccount(null);
    setKpiRole(null);
    setKpiAccounts([]);
    setKpiAssignments([]);
    setKpiNotifications([]);
    setRevokedAdmins([]);
    setIsInitialLoading(false);
    setIsSyncing(false);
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

  // Phase 1: Instant Cache-First hydration + parallel role resolution + 2000ms safety timeout
  useEffect(() => {
    if (!isAuthenticated || !cleanEmail) {
      resetKpiState();
      return;
    }

    let cancelled = false;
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

    // Zero-blank-wait: owner OR cached users NEVER see a full-screen skeleton!
    if (isOwnerSync || hasCache) {
      setIsInitialLoading(false);
      if (isOwnerSync) {
        setKpiRole('admin');
      }
    } else {
      setIsInitialLoading(true);
    }

    setIsSyncing(true);
    setSyncNotice(null);

    // Safety fuse: NEVER stay on skeleton longer than 2000ms under any circumstance
    const safetyTimer = window.setTimeout(() => {
      if (!cancelled) {
        setIsInitialLoading(false);
      }
    }, SAFETY_LOADING_TIMEOUT_MS);

    void (async () => {
      try {
        const res = await resolveUserRole(user);
        if (cancelled) return;

        if (res.rulesWarning) {
          setSyncNotice(PERMISSION_DENIED_NOTICE);
          if (lastRulesToastEmailRef.current !== cleanEmail) {
            lastRulesToastEmailRef.current = cleanEmail;
            onRulesWarningRef.current?.(res.rulesWarning);
          }
        }

        if (res.revokedRecord && !isOwnerSync) {
          window.clearTimeout(safetyTimer);
          resetKpiState();
          onRevokedRef.current(res.revokedRecord);
          return;
        }

        const nextRole: KpiRole | null = res.systemRole === 'system_admin' ? 'admin' : res.kpiRole;
        setKpiAccount(res.account);
        setKpiRole(nextRole);
        writeKpiUserCache(cleanEmail, { account: res.account, role: nextRole });
      } catch (err) {
        if (!cancelled) {
          if (isOwnerSync) {
            setKpiRole('admin');
          } else if (!cached) {
            setKpiRole(null);
          }
          if (isPermissionDeniedError(err)) {
            setSyncNotice(PERMISSION_DENIED_NOTICE);
          }
        }
      } finally {
        window.clearTimeout(safetyTimer);
        if (!cancelled) {
          setIsInitialLoading(false);
          setIsSyncing(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
  }, [isAuthenticated, user.id, cleanEmail, isOwnerSync, refreshTick, resetKpiState]);

  // Phase 2: Keep-Alive Real-Time Listeners (mounted ONCE at App level — zero reload on tab switch)
  useEffect(() => {
    if (!isAuthenticated || !cleanEmail || !effectiveKpiRole) return;
    if (!isOwnerSync && kpiAccount && !kpiAccount.isActive) return;

    const isAdmin = effectiveKpiRole === 'admin';
    let accountsSettled = false;
    let assignmentsSettled = false;
    const markSettled = () => {
      if (accountsSettled && assignmentsSettled) {
        setIsSyncing(false);
      }
      setIsInitialLoading(false);
    };

    const handleSyncError = (err: unknown) => {
      setIsInitialLoading(false);
      setIsSyncing(false);
      if (isPermissionDeniedError(err)) {
        setSyncNotice(PERMISSION_DENIED_NOTICE);
      }
    };

    setIsSyncing(true);

    const unsubAccounts = subscribeKpiAccounts(
      user,
      isAdmin,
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
    );

    const unsubAssignments = subscribeKpiAssignments(
      user,
      isAdmin,
      (list) => {
        assignmentsSettled = true;
        setKpiAssignments(list);
        writeKpiUserCache(cleanEmail, { assignments: list });
        markSettled();
      },
      handleSyncError
    );

    const unsubNotifications = subscribeKpiNotifications(
      user,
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
          user,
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
  }, [isAuthenticated, user.id, cleanEmail, effectiveKpiRole, isOwnerSync, kpiAccount?.isActive]);

  const value = useMemo<KpiDataContextValue>(
    () => ({
      kpiAccount,
      kpiRole: effectiveKpiRole,
      systemRole,
      kpiAccounts,
      kpiAssignments,
      kpiNotifications,
      revokedAdmins,
      isInitialLoading,
      isSyncing,
      syncNotice,
      clearSyncNotice,
      refreshKpiRole,
      resetKpiState,
    }),
    [
      kpiAccount,
      effectiveKpiRole,
      systemRole,
      kpiAccounts,
      kpiAssignments,
      kpiNotifications,
      revokedAdmins,
      isInitialLoading,
      isSyncing,
      syncNotice,
      clearSyncNotice,
      refreshKpiRole,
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
