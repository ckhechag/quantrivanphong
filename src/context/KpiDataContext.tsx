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
import { db, isAuthReady, sanitizeFirestoreData, waitForAuthReady } from '../services/firebaseService';
import {
  KPI_COLLECTIONS,
  KpiDiagnosticError,
  canSyncKpiWithFirestore,
  clearKpiDiagnosticError,
  fetchMyKpiAccountFromServer,
  formatFirestoreSyncError,
  getLastKpiDiagnosticError,
  isAccountActive,
  isSeedPrincipalEmail,
  isSystemAdminEmail,
  logKpiPermissionDiagnostic,
  lookupMyKpiAccountFallback,
  markKpiAccountActivated,
  normalizeEmail,
  readKpiUserCache,
  recordKpiDiagnosticError,
  removeKpiUserCache,
  resolveSystemRole,
  seedPrincipalRecordIfNeeded,
  subscribeKpiAccounts,
  subscribeKpiAssignments,
  subscribeKpiNotifications,
  subscribeLastKpiDiagnosticError,
  subscribeRevokedAdmins,
  writeKpiUserCache,
} from '../services/kpiService';

const SAFETY_LOADING_TIMEOUT_MS = 2000;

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
  const [lastDiagnosticError, setLastDiagnosticError] = useState<KpiDiagnosticError | null>(() =>
    getLastKpiDiagnosticError()
  );
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [isSelfRevoked, setIsSelfRevoked] = useState(false);

  const initialNotifLoadedRef = useRef(false);
  const seenNativeNotifIdsRef = useRef<Set<string>>(new Set());
  const onRevokedRef = useRef(onRevokedDetected);
  const onRulesWarningRef = useRef(onRulesWarning);
  const lastRulesToastEmailRef = useRef<string>('');
  const seededPrincipalEmailRef = useRef<string>('');
  const userRef = useRef(user);

  onRevokedRef.current = onRevokedDetected;
  onRulesWarningRef.current = onRulesWarning;
  userRef.current = user;

  useEffect(() => {
    return subscribeLastKpiDiagnosticError((err) => {
      setLastDiagnosticError(err);
    });
  }, []);

  const cleanEmail = isAuthenticated ? normalizeEmail(user.email) : '';
  const isOwnerSync = Boolean(cleanEmail && isSystemAdminEmail(cleanEmail));
  const isSeedPrincipalSync = Boolean(
    cleanEmail && !isOwnerSync && isSeedPrincipalEmail(cleanEmail)
  );

  // Synchronous 0ms owner & seed-Principal role recognition (Anti-Demotion: never downgrade giaitri849@gmail.com)
  const effectiveKpiRole: KpiRole | null = isAuthenticated
    ? isOwnerSync
      ? 'admin'
      : isSeedPrincipalSync && !isSelfRevoked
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
    setIsSelfRevoked(false);
    clearKpiDiagnosticError();
    initialNotifLoadedRef.current = false;
    seenNativeNotifIdsRef.current.clear();
    lastRulesToastEmailRef.current = '';
    seededPrincipalEmailRef.current = '';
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
      if (!isAuthReady()) {
        await waitForAuthReady(4000);
      }
      const res = await fetchMyKpiAccountFromServer(activeUser);
      if (res.revoked) {
        setIsSelfRevoked(true);
        resetKpiState();
        onRevokedRef.current(res.revoked);
        return { granted: false, role: null };
      }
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
        // Anti-demotion: keep seed Principal in Admin mode even during Firestore errors
        if (isSeedPrincipalEmail(targetEmail)) {
          setKpiRole('admin');
          return {
            granted: true,
            role: 'admin' as KpiRole,
            errorCode: res.errorCode,
            errorMessage: res.errorMessage,
          };
        }
        return {
          granted: false,
          role: null,
          errorCode: res.errorCode,
          errorMessage: res.errorMessage,
        };
      }
      if (res.account && isAccountActive(res.account)) {
        const resolvedRole: KpiRole =
          res.account.role === 'admin' || isSeedPrincipalEmail(targetEmail) ? 'admin' : 'user';
        setIsSelfRevoked(false);
        setKpiAccount(res.account);
        setKpiRole(resolvedRole);
        if (Array.isArray(res.assignments)) {
          setKpiAssignments(res.assignments);
        }
        setCloudSyncStatus('synced');
        setCloudErrorCode(null);
        setCloudErrorMessage(null);
        setSyncNotice(null);
        clearKpiDiagnosticError();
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
      if (isSeedPrincipalEmail(targetEmail)) {
        setKpiRole('admin');
        setCloudSyncStatus('synced');
        setCloudErrorCode(null);
        setCloudErrorMessage(null);
        void seedPrincipalRecordIfNeeded(activeUser);
        setRefreshTick((t) => t + 1);
        return { granted: true, role: 'admin' as KpiRole };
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

  // STEP A: Instant Cache Hydration + Auth-Ready Wait + Unified Single-Doc Listeners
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
      if (!isOwnerSync && !isSeedPrincipalSync && cached.role !== undefined) setKpiRole(cached.role);
    }

    if (isOwnerSync || isSeedPrincipalSync || hasCache) {
      setIsInitialLoading(false);
      if (isOwnerSync || isSeedPrincipalSync) {
        setKpiRole('admin');
      }
    } else {
      setIsInitialLoading(true);
    }

    setCloudErrorCode(null);
    setCloudErrorMessage(null);
    setSyncNotice(null);

    let isEffectCancelled = false;
    const cleanups: Array<() => void> = [];
    let safetyTimer = window.setTimeout(() => {
      setIsInitialLoading(false);
    }, SAFETY_LOADING_TIMEOUT_MS);

    const startListeners = async () => {
      // Wait for Firebase Auth initialization before firing ANY Firestore query
      if (!isAuthReady()) {
        await waitForAuthReady(4000);
      }
      if (isEffectCancelled) return;

      const activeUser = userRef.current;
      if (!canSyncKpiWithFirestore(activeUser)) {
        window.clearTimeout(safetyTimer);
        setIsInitialLoading(false);
        setIsSyncing(false);
        setCloudSyncStatus('offline');
        return;
      }

      setIsSyncing(true);
      setCloudSyncStatus('syncing');

      // Owner (ckhechag@gmail.com): immediately granted, softly sync system_admins doc
      if (isOwnerSync) {
        const now = Date.now();
        void setDoc(
          doc(db, KPI_COLLECTIONS.systemAdmins, cleanEmail),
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
          recordKpiDiagnosticError(`${KPI_COLLECTIONS.systemAdmins}/${cleanEmail}`, 'set', err);
          reportCloudError(err);
        });

        const unsubOwnerProfile = onSnapshot(
          doc(db, KPI_COLLECTIONS.principals, cleanEmail),
          (snap) => {
            if (isEffectCancelled) return;
            if (snap.exists()) {
              const raw = snap.data() as Record<string, unknown>;
              const acc: KpiAccount = {
                id: cleanEmail,
                email: cleanEmail,
                fullName: String(raw.name || raw.fullName || activeUser.name || 'Admin hệ thống'),
                position: raw.position ? String(raw.position) : 'Admin hệ thống',
                schoolName: raw.schoolName ? String(raw.schoolName) : undefined,
                role: 'admin',
                isActive: raw.active !== false && raw.isActive !== false,
                status: raw.active !== false && raw.isActive !== false ? 'active' : 'inactive',
                createdByEmail: cleanEmail,
                createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
                updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
              };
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
            if (isEffectCancelled) return;
            recordKpiDiagnosticError(`${KPI_COLLECTIONS.principals}/${cleanEmail}`, 'get(snapshot)', err);
            reportCloudError(err);
            setIsInitialLoading(false);
            window.clearTimeout(safetyTimer);
          }
        );
        cleanups.push(unsubOwnerProfile);
        return;
      }

      // Seed Principal (giaitri849@gmail.com): auto-seed kpi_principals/{email} ONCE per session (outside snapshot!)
      if (isSeedPrincipalSync && seededPrincipalEmailRef.current !== cleanEmail) {
        seededPrincipalEmailRef.current = cleanEmail;
        void seedPrincipalRecordIfNeeded(activeUser).then((seeded) => {
          if (isEffectCancelled || !seeded) return;
          setKpiAccount((prev) => prev || seeded);
          writeKpiUserCache(cleanEmail, { account: seeded, role: 'admin' });
        });
      }

      let principalDocFound = false;
      let staffDocFound = false;
      let fallbackAttempted = false;
      let unsubTenantRevoked: (() => void) | null = null;
      let currentTenantWatched = '';
      cleanups.push(() => {
        if (unsubTenantRevoked) unsubTenantRevoked();
      });

      const unsubRevokedSelf = onSnapshot(
        doc(db, KPI_COLLECTIONS.revokedAdmins, cleanEmail),
        (snap) => {
          if (isEffectCancelled) return;
          if (snap.exists()) {
            window.clearTimeout(safetyTimer);
            const rec = snap.data() as RevokedAccountRecord;
            setIsSelfRevoked(true);
            resetKpiState();
            onRevokedRef.current(rec);
          } else {
            setIsSelfRevoked(false);
          }
        },
        (err) => {
          if (isEffectCancelled) return;
          recordKpiDiagnosticError(`${KPI_COLLECTIONS.revokedAdmins}/${cleanEmail}`, 'get(snapshot)', err);
          reportCloudError(err);
        }
      );
      cleanups.push(unsubRevokedSelf);

      const applyAuthorizedAccount = (acc: KpiAccount) => {
        const resolvedRole: KpiRole =
          acc.role === 'admin' || isSeedPrincipalSync ? 'admin' : 'user';
        const active = isAccountActive(acc);

        setKpiAccount(acc);
        setCloudSyncStatus('synced');
        setCloudErrorCode(null);
        setCloudErrorMessage(null);
        setSyncNotice(null);

        if (!active && !isSeedPrincipalSync) {
          setKpiRole(null);
          writeKpiUserCache(cleanEmail, { account: acc, role: null });
          return;
        }

        setKpiRole(resolvedRole);
        writeKpiUserCache(cleanEmail, { account: acc, role: resolvedRole });
        void markKpiAccountActivated(userRef.current, acc);

        // If staff belongs to a Principal tenant, watch tenant revocation in real time
        const tenantEmail = normalizeEmail(acc.tenantAdminEmail);
        if (resolvedRole === 'user' && tenantEmail && tenantEmail !== cleanEmail) {
          if (currentTenantWatched !== tenantEmail) {
            if (unsubTenantRevoked) unsubTenantRevoked();
            currentTenantWatched = tenantEmail;
            unsubTenantRevoked = onSnapshot(
              doc(db, KPI_COLLECTIONS.revokedAdmins, tenantEmail),
              (tSnap) => {
                if (tSnap.exists()) {
                  const rec = tSnap.data() as RevokedAccountRecord;
                  resetKpiState();
                  onRevokedRef.current(rec);
                }
              },
              () => {
                // Ignore transient tenant check errors
              }
            );
          }
        } else if (unsubTenantRevoked) {
          unsubTenantRevoked();
          unsubTenantRevoked = null;
          currentTenantWatched = '';
        }
      };

      const unsubPrincipal = onSnapshot(
        doc(db, KPI_COLLECTIONS.principals, cleanEmail),
        (snap) => {
          if (isEffectCancelled) return;
          if (snap.exists()) {
            principalDocFound = true;
            window.clearTimeout(safetyTimer);
            setIsInitialLoading(false);
            setIsSyncing(false);
            const raw = snap.data() as Record<string, unknown>;
            const active =
              typeof raw.active === 'boolean'
                ? raw.active
                : typeof raw.isActive === 'boolean'
                ? raw.isActive
                : raw.status !== 'inactive';
            const mapped: KpiAccount = {
              id: cleanEmail,
              email: cleanEmail,
              fullName: String(raw.name || raw.fullName || userRef.current.name || cleanEmail),
              position: raw.position ? String(raw.position) : 'Hiệu trưởng',
              department: raw.department ? String(raw.department) : undefined,
              schoolName: raw.schoolName ? String(raw.schoolName) : undefined,
              phone: raw.phone ? String(raw.phone) : undefined,
              role: 'admin',
              isActive: active,
              status: active ? 'active' : 'inactive',
              tenantAdminEmail: cleanEmail,
              userUid: raw.uid ? String(raw.uid) : raw.userUid ? String(raw.userUid) : undefined,
              createdByEmail: normalizeEmail(String(raw.createdByEmail || 'ckhechag@gmail.com')),
              activatedAt: typeof raw.activatedAt === 'number' ? raw.activatedAt : undefined,
              lastLoginAt: typeof raw.lastLoginAt === 'number' ? raw.lastLoginAt : undefined,
              createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
              updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
            };
            applyAuthorizedAccount(mapped);
          } else {
            principalDocFound = false;
            if (isSeedPrincipalSync) {
              // Anti-demotion: ALWAYS keep seed Principal as admin
              window.clearTimeout(safetyTimer);
              setIsInitialLoading(false);
              setIsSyncing(false);
              setKpiRole('admin');
              setCloudSyncStatus('synced');
            }
          }
        },
        (err) => {
          if (isEffectCancelled) return;
          recordKpiDiagnosticError(`${KPI_COLLECTIONS.principals}/${cleanEmail}`, 'get(snapshot)', err);
          if (isSeedPrincipalSync) {
            setKpiRole('admin');
          }
          window.clearTimeout(safetyTimer);
          setIsInitialLoading(false);
          setIsSyncing(false);
          reportCloudError(err);
        }
      );
      cleanups.push(unsubPrincipal);

      // For seed Principal we never demote to staff, so skip staff doc listener
      if (isSeedPrincipalSync) {
        return;
      }

      const unsubMyStaff = onSnapshot(
        doc(db, KPI_COLLECTIONS.staff, cleanEmail),
        (snap) => {
          if (isEffectCancelled || principalDocFound) return;
          window.clearTimeout(safetyTimer);
          setIsInitialLoading(false);

          if (!snap.exists()) {
            staffDocFound = false;
            if (!fallbackAttempted) {
              fallbackAttempted = true;
              setIsSyncing(true);
              void lookupMyKpiAccountFallback(userRef.current, cleanEmail)
                .then((fb) => {
                  if (isEffectCancelled || principalDocFound || staffDocFound) return;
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
                  if (isEffectCancelled || principalDocFound) return;
                  setIsSyncing(false);
                  reportCloudError(fbErr);
                });
            } else {
              setIsSyncing(false);
            }
            return;
          }

          staffDocFound = true;
          setIsSyncing(false);
          const raw = snap.data() as Record<string, unknown>;
          const active =
            typeof raw.active === 'boolean'
              ? raw.active
              : typeof raw.isActive === 'boolean'
              ? raw.isActive
              : raw.status !== 'inactive';
          const normalized: KpiAccount = {
            id: snap.id,
            email: normalizeEmail(String(raw.email || snap.id)),
            fullName: String(raw.name || raw.fullName || cleanEmail).trim(),
            position: raw.position ? String(raw.position) : undefined,
            department: raw.department ? String(raw.department) : undefined,
            schoolName: raw.schoolName ? String(raw.schoolName) : undefined,
            phone: raw.phone ? String(raw.phone) : undefined,
            role: 'user',
            isActive: active,
            status: active ? 'active' : 'inactive',
            tenantAdminEmail: normalizeEmail(String(raw.principalEmail || raw.tenantAdminEmail || '')) || undefined,
            userUid: raw.uid ? String(raw.uid) : raw.userUid ? String(raw.userUid) : undefined,
            createdByEmail: normalizeEmail(String(raw.createdByEmail || raw.principalEmail || '')),
            activatedAt: typeof raw.activatedAt === 'number' ? raw.activatedAt : undefined,
            lastLoginAt: typeof raw.lastLoginAt === 'number' ? raw.lastLoginAt : undefined,
            createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
            updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
          };
          applyAuthorizedAccount(normalized);
        },
        (err) => {
          if (isEffectCancelled || principalDocFound) return;
          window.clearTimeout(safetyTimer);
          setIsInitialLoading(false);
          setIsSyncing(false);
          recordKpiDiagnosticError(`${KPI_COLLECTIONS.staff}/${cleanEmail}`, 'get(snapshot)', err);
          reportCloudError(err);
        }
      );
      cleanups.push(unsubMyStaff);
    };

    void startListeners();

    return () => {
      isEffectCancelled = true;
      window.clearTimeout(safetyTimer);
      cleanups.forEach((fn) => fn());
    };
  }, [
    isAuthenticated,
    user.id,
    cleanEmail,
    isOwnerSync,
    isSeedPrincipalSync,
    refreshTick,
    resetKpiState,
    reportCloudError,
  ]);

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
      isSeedPrincipal: isSeedPrincipalSync,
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
      isSeedPrincipalSync,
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
