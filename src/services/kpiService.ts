import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  limit,
  writeBatch,
  DocumentReference,
  Unsubscribe,
} from 'firebase/firestore';
import {
  AdminManagedAccount,
  KpiAccount,
  KpiAssignment,
  KpiAssignmentStatus,
  KpiAttachment,
  KpiClassification,
  KpiHistoryLog,
  KpiNotification,
  KpiPeriodMode,
  KpiPeriodStats,
  KpiPriority,
  KpiProgressReport,
  KpiReviewDecision,
  KpiRole,
  KpiUserRankingRow,
  RevokedAccountRecord,
  SystemRole,
} from '../types/kpi';
import {
  db,
  auth,
  isFirebaseEnabled,
  canUseFirestore,
  sanitizeFirestoreData,
  safeLocalRead,
  safeLocalSave,
  handleFirestoreError,
  OperationType,
} from './firebaseService';
import { generateId, getVietnamDateParts, parseDateFlexible, ensureHttpUrl } from '../utils/dateUtils';
import { User } from '../types';

import { driveService } from './driveService';
import {
  PRIMARY_SYSTEM_ADMIN_EMAIL,
  getSystemAdminEmails,
  isSystemAdminEmail,
  isValidEmailFormat,
  normalizeEmail,
} from '../config/systemAdmin';

export {
  PRIMARY_SYSTEM_ADMIN_EMAIL,
  getSystemAdminEmails,
  isSystemAdminEmail,
  normalizeEmail,
};

export const FIRESTORE_RULES_PUBLISH_WARNING =
  'Firestore từ chối ghi/đọc (permission-denied). Dữ liệu CHƯA được lưu lên đám mây. Vui lòng bấm "Sao chép Firestore Rules chuẩn", mở trang Firestore Rules trên Firebase Console rồi nhấn Publish.';

export interface FormattedFirestoreError {
  code: string;
  message: string;
}

export function extractFirestoreErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const c = String((err as { code?: unknown }).code || '').trim();
    if (c) return c;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return 'permission-denied';
  }
  if (msg.includes('unauthenticated')) return 'unauthenticated';
  if (msg.includes('unavailable') || msg.includes('client is offline')) return 'unavailable';
  if (msg.includes('failed-precondition')) return 'failed-precondition';
  return 'firestore-error';
}

export function formatFirestoreSyncError(err: unknown): FormattedFirestoreError {
  const code = extractFirestoreErrorCode(err);
  if (code === 'permission-denied') {
    return { code, message: FIRESTORE_RULES_PUBLISH_WARNING };
  }
  if (code === 'unauthenticated') {
    return {
      code,
      message:
        'Phiên đăng nhập Firebase Auth chưa sẵn sàng (unauthenticated). Vui lòng đăng xuất và đăng nhập lại bằng Google để đồng bộ đám mây.',
    };
  }
  if (code === 'unavailable') {
    return {
      code,
      message:
        'Không thể kết nối máy chủ Firestore (unavailable). Dữ liệu CHƯA được lưu lên đám mây — vui lòng kiểm tra mạng và thử lại.',
    };
  }
  const rawMsg = err instanceof Error ? err.message : String(err || 'Lỗi không xác định');
  return {
    code,
    message: `Lỗi đồng bộ Firestore (${code}): ${rawMsg}`,
  };
}

function throwFirestoreSyncError(err: unknown): never {
  const formatted = formatFirestoreSyncError(err);
  throw Object.assign(new Error(formatted.message), {
    code: formatted.code,
    cause: err,
  });
}

function assertFirebaseAuthReady(user?: User | null): void {
  if (!isFirebaseEnabled || !db) {
    throw Object.assign(
      new Error('Chưa cấu hình kết nối Firebase Firestore. Dữ liệu CHƯA được lưu lên đám mây.'),
      { code: 'unavailable' }
    );
  }
  if (!user?.email || !auth.currentUser?.email) {
    throw Object.assign(
      new Error(
        'Tài khoản chưa xác thực xong với Firebase Auth (unauthenticated). Vui lòng đăng nhập lại bằng Google để đồng bộ dữ liệu.'
      ),
      { code: 'unauthenticated' }
    );
  }
}

export function isAccountActive(account?: Pick<KpiAccount, 'isActive' | 'status'> | null): boolean {
  if (!account) return false;
  if (account.isActive === false) return false;
  if (account.status === 'inactive') return false;
  return true;
}

export function isPermissionDeniedError(err: unknown): boolean {
  return extractFirestoreErrorCode(err) === 'permission-denied';
}

export function logKpiPermissionDiagnostic(
  stage: string,
  detail: Record<string, unknown>,
  level: 'info' | 'warn' | 'error' = 'info'
): void {
  const payload = {
    stage,
    authUid: auth.currentUser?.uid || null,
    authEmail: auth.currentUser?.email || null,
    ...detail,
  };
  if (level === 'error') {
    console.error(`[KPI Permission][${stage}]`, payload);
  } else if (level === 'warn') {
    console.warn(`[KPI Permission][${stage}]`, payload);
  } else {
    console.info(`[KPI Permission][${stage}]`, payload);
  }
}

const DEFAULT_BOOTSTRAP_ADMINS = [PRIMARY_SYSTEM_ADMIN_EMAIL];

const LOCAL_KEYS = {
  accounts: 'mywork_kpi_accounts_v1',
  assignments: 'mywork_kpi_assignments_v1',
  notifications: 'mywork_kpi_notifications_v1',
  revokedAdmins: 'mywork_kpi_revoked_admins_v1',
};

const listeners = {
  accounts: new Set<() => void>(),
  assignments: new Set<() => void>(),
  notifications: new Set<() => void>(),
  revokedAdmins: new Set<() => void>(),
};

function notifyLocalListeners(channel: keyof typeof listeners) {
  listeners[channel].forEach((fn) => fn());
}

export function isValidGmailAddress(email: string): boolean {
  return isValidEmailFormat(email);
}

/**
 * Resolve configured principal/owner admin emails from VITE_PRINCIPAL_ADMIN_EMAILS
 * combined with system admins.
 */
export function getPrincipalAdminEmails(): string[] {
  const raw = String(import.meta.env.VITE_PRINCIPAL_ADMIN_EMAILS || '');
  const parsed = raw
    .split(/[,;\s]+/)
    .map((e) => normalizeEmail(e))
    .filter((e) => isValidGmailAddress(e));
  return Array.from(new Set([...DEFAULT_BOOTSTRAP_ADMINS, ...getSystemAdminEmails(), ...parsed]));
}

export function isPrincipalAdminEmail(email?: string | null): boolean {
  const clean = normalizeEmail(email);
  if (!clean) return false;
  return getPrincipalAdminEmails().includes(clean);
}

/**
 * Resolve effective 3-tier role for UI gating.
 */
export function resolveSystemRole(
  email?: string | null,
  account?: KpiAccount | null
): SystemRole | null {
  const clean = normalizeEmail(email);
  if (!clean) return null;
  if (isSystemAdminEmail(clean)) return 'system_admin';
  if (account) {
    if (!account.isActive) return null;
    return account.role === 'admin' ? 'admin' : 'user';
  }
  if (isPrincipalAdminEmail(clean)) return 'admin';
  return null;
}

export interface ResolvedUserRoleResult {
  systemRole: SystemRole | null;
  kpiRole: KpiRole | null;
  account: KpiAccount | null;
  revokedRecord: RevokedAccountRecord | null;
  rulesWarning?: string;
}

/**
 * Strict 4-tier role resolution on Google login:
 * 1) system_admin (ALWAYS includes ckhechag@gmail.com, bypasses revoked_admins, auto-syncs owner profile)
 * 2) revoked_admins/{email} -> blocked immediately
 * 3) kpi_accounts/{email} role='admin' & isActive=true -> Principal Admin
 * 4) kpi_accounts/{email} role='user' & isActive=true -> also verifies tenantAdminEmail not revoked
 * 5) null -> unregistered
 */
export async function resolveUserRole(user: User): Promise<ResolvedUserRoleResult> {
  const cleanEmail = normalizeEmail(user.email);
  if (!cleanEmail) {
    return { systemRole: null, kpiRole: null, account: null, revokedRecord: null };
  }

  let rulesWarning: string | undefined;

  // Priority 1: Locked System Admin (always ckhechag@gmail.com + VITE_SYSTEM_ADMIN_EMAILS)
  if (isSystemAdminEmail(cleanEmail)) {
    const now = Date.now();
    const tasks: Promise<unknown>[] = [getKpiAccountByEmail(user, cleanEmail)];
    if (canSyncKpiWithFirestore(user)) {
      tasks.push(
        setDoc(
          doc(db, 'system_admins', cleanEmail),
          sanitizeFirestoreData({
            id: cleanEmail,
            email: cleanEmail,
            fullName: (user.name || 'Admin hệ thống').slice(0, 200),
            role: 'system_admin',
            ...(user.id && user.id !== 'guest' ? { userUid: user.id } : {}),
            lastLoginAt: now,
            updatedAt: now,
          }),
          { merge: true }
        )
      );
    }

    const results = await Promise.allSettled(tasks);
    let existingOwner: KpiAccount | null = null;
    if (results[0].status === 'fulfilled') {
      existingOwner = results[0].value as KpiAccount | null;
    } else if (isPermissionDeniedError(results[0].reason)) {
      rulesWarning = FIRESTORE_RULES_PUBLISH_WARNING;
    }
    if (results[1] && results[1].status === 'rejected' && isPermissionDeniedError(results[1].reason)) {
      rulesWarning = FIRESTORE_RULES_PUBLISH_WARNING;
    }

    if (existingOwner) {
      void markKpiAccountActivated(user, existingOwner);
    }

    return {
      systemRole: 'system_admin',
      kpiRole: 'admin',
      account: existingOwner,
      revokedRecord: null,
      rulesWarning,
    };
  }

  // Priority 2, 3 & 4: Check revoked_admins and kpi_accounts IN PARALLEL (1 round-trip)
  const [revokedRes, accountRes] = await Promise.allSettled([
    checkIfEmailRevoked(user, cleanEmail),
    getKpiAccountByEmail(user, cleanEmail),
  ]);

  if (revokedRes.status === 'fulfilled' && revokedRes.value) {
    return { systemRole: null, kpiRole: null, account: null, revokedRecord: revokedRes.value };
  }
  if (revokedRes.status === 'rejected' && isPermissionDeniedError(revokedRes.reason)) {
    rulesWarning = FIRESTORE_RULES_PUBLISH_WARNING;
  }

  let accountDoc: KpiAccount | null = null;
  if (accountRes.status === 'fulfilled') {
    accountDoc = accountRes.value;
  } else if (isPermissionDeniedError(accountRes.reason)) {
    rulesWarning = FIRESTORE_RULES_PUBLISH_WARNING;
  }

  if (accountDoc) {
    if (accountDoc.role === 'admin' && accountDoc.isActive) {
      void markKpiAccountActivated(user, accountDoc);
      return {
        systemRole: 'admin',
        kpiRole: 'admin',
        account: accountDoc,
        revokedRecord: null,
        rulesWarning,
      };
    }

    if (accountDoc.role === 'user' && accountDoc.isActive) {
      const tenantEmail = normalizeEmail(accountDoc.tenantAdminEmail);
      if (tenantEmail && tenantEmail !== cleanEmail) {
        try {
          const tenantRevoked = await checkIfEmailRevoked(user, tenantEmail);
          if (tenantRevoked) {
            return {
              systemRole: null,
              kpiRole: null,
              account: null,
              revokedRecord: tenantRevoked,
              rulesWarning,
            };
          }
        } catch {
          // proceed safely if offline
        }
      }
      void markKpiAccountActivated(user, accountDoc);
      return {
        systemRole: 'user',
        kpiRole: 'user',
        account: accountDoc,
        revokedRecord: null,
        rulesWarning,
      };
    }

    return {
      systemRole: null,
      kpiRole: null,
      account: accountDoc,
      revokedRecord: null,
      rulesWarning,
    };
  }

  // Fallback for VITE_PRINCIPAL_ADMIN_EMAILS if explicitly configured
  if (isPrincipalAdminEmail(cleanEmail)) {
    return {
      systemRole: 'admin',
      kpiRole: 'admin',
      account: null,
      revokedRecord: null,
      rulesWarning,
    };
  }

  return {
    systemRole: null,
    kpiRole: null,
    account: null,
    revokedRecord: null,
    rulesWarning,
  };
}

export interface KpiUserCache {
  accounts?: KpiAccount[];
  assignments?: KpiAssignment[];
  notifications?: KpiNotification[];
  revokedAdmins?: RevokedAccountRecord[];
  role?: KpiRole | null;
  account?: KpiAccount | null;
  updatedAt?: number;
}

function getKpiCacheKey(email: string): string {
  return `kpi_cache_${normalizeEmail(email)}`;
}

export function readKpiUserCache(email?: string | null): KpiUserCache | null {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  try {
    const raw = localStorage.getItem(getKpiCacheKey(cleanEmail));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as KpiUserCache;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeKpiUserCache(email: string | null | undefined, patch: Partial<KpiUserCache>): void {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return;
  try {
    const prev = readKpiUserCache(cleanEmail) || {};
    // Strip heavy base64 dataUrl blobs before caching to keep localStorage fast & under quota
    const nextAssignments = patch.assignments
      ? patch.assignments.map((a) => ({
          ...a,
          attachments: (a.attachments || []).map(({ dataUrl: _drop, ...rest }) => rest),
          latestReport: a.latestReport
            ? {
                ...a.latestReport,
                attachments: (a.latestReport.attachments || []).map(
                  ({ dataUrl: _drop, ...rest }) => rest
                ),
              }
            : undefined,
        }))
      : prev.assignments;

    const merged: KpiUserCache = {
      ...prev,
      ...patch,
      assignments: nextAssignments,
      updatedAt: Date.now(),
    };
    localStorage.setItem(getKpiCacheKey(cleanEmail), JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors safely
  }
}

export function removeKpiUserCache(email?: string | null): void {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return;
  try {
    localStorage.removeItem(getKpiCacheKey(cleanEmail));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Immediately wipes local application caches for a revoked/deleted user session.
 */
export function forceWipeLocalUserData(email?: string | null, uid?: string | null): void {
  const cleanEmail = normalizeEmail(email);
  const cleanUid = (uid || '').trim();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const shouldWipe =
        k.startsWith('mywork_kpi_') ||
        k.startsWith('kpi_') ||
        (cleanUid && k.startsWith('v_assistant_') && k.includes(cleanUid)) ||
        (!cleanUid && k.startsWith('v_assistant_'));
      if (shouldWipe) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
    if (cleanEmail) {
      const accounts = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
      if (accounts.length > 0) {
        safeLocalSave(
          LOCAL_KEYS.accounts,
          accounts.filter((a) => normalizeEmail(a.email) !== cleanEmail && normalizeEmail(a.tenantAdminEmail) !== cleanEmail)
        );
      }
    }
  } catch {
    // ignore storage access errors
  }
  notifyLocalListeners('accounts');
  notifyLocalListeners('assignments');
  notifyLocalListeners('notifications');
}

export function canSyncKpiWithFirestore(user?: User | null): boolean {
  return Boolean(
    isFirebaseEnabled &&
      db &&
      user &&
      user.id &&
      user.id !== 'guest' &&
      user.email &&
      canUseFirestore(user.id) &&
      auth.currentUser?.email
  );
}

export function extractPeriodFromDate(dateStr?: string): {
  periodMonth: number;
  periodQuarter: 1 | 2 | 3 | 4;
  periodYear: number;
} {
  const parsed = parseDateFlexible(dateStr);
  const now = getVietnamDateParts();
  const month = parsed ? parsed.getMonth() + 1 : now.month;
  const year = parsed ? parsed.getFullYear() : now.year;
  const quarter = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
  return {
    periodMonth: Math.min(12, Math.max(1, month)),
    periodQuarter: quarter,
    periodYear: Math.min(2100, Math.max(2000, year)),
  };
}

export const PRIORITY_WEIGHT: Record<KpiPriority, number> = {
  high: 1.5,
  medium: 1.0,
  low: 0.8,
};

export const PRIORITY_LABELS: Record<KpiPriority, string> = {
  high: 'Cao',
  medium: 'Trung bình',
  low: 'Thấp',
};

export const STATUS_LABELS: Record<KpiAssignmentStatus, string> = {
  assigned: 'Chờ tiếp nhận',
  accepted: 'Đang thực hiện',
  submitted: 'Chờ duyệt',
  rejected: 'Bị từ chối',
  approved: 'Đã chấp nhận',
};

export function getKpiClassification(score: number): KpiClassification {
  if (score >= 90) {
    return {
      code: 'excellent',
      label: 'Hoàn thành xuất sắc nhiệm vụ',
      shortLabel: 'Xuất sắc',
      textClass: 'text-emerald-800',
      bgClass: 'bg-emerald-50',
      borderClass: 'border-emerald-200',
      hexColor: '#059669',
    };
  }
  if (score >= 75) {
    return {
      code: 'good',
      label: 'Hoàn thành tốt nhiệm vụ',
      shortLabel: 'Tốt',
      textClass: 'text-blue-800',
      bgClass: 'bg-blue-50',
      borderClass: 'border-blue-200',
      hexColor: '#2563EB',
    };
  }
  if (score >= 50) {
    return {
      code: 'pass',
      label: 'Hoàn thành nhiệm vụ',
      shortLabel: 'Hoàn thành',
      textClass: 'text-amber-800',
      bgClass: 'bg-amber-50',
      borderClass: 'border-amber-200',
      hexColor: '#D97706',
    };
  }
  return {
    code: 'fail',
    label: 'Không hoàn thành nhiệm vụ',
    shortLabel: 'Chưa đạt',
    textClass: 'text-red-800',
    bgClass: 'bg-red-50',
    borderClass: 'border-red-200',
    hexColor: '#C1272D',
  };
}

/**
 * Compute day delta between report date and due date.
 * Positive means late (number of days past due), <= 0 means on time.
 */
export function computeLateDays(assignment: Pick<KpiAssignment, 'dueDate' | 'latestReport'>): number {
  const due = parseDateFlexible(assignment.dueDate);
  if (!due) return 0;
  const submittedDate =
    parseDateFlexible(assignment.latestReport?.reportDate) ||
    (assignment.latestReport?.submittedAt ? new Date(assignment.latestReport.submittedAt) : new Date());
  const dueMid = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  const subMid = new Date(
    submittedDate.getFullYear(),
    submittedDate.getMonth(),
    submittedDate.getDate()
  ).getTime();
  return Math.max(0, Math.round((subMid - dueMid) / (1000 * 60 * 60 * 24)));
}

/**
 * Auto-suggest KPI score (0..100) for Admin review:
 * Start at 100, subtract 5 pts/late day (cap 40) and 5 pts/rejection cycle (cap 20).
 */
export function suggestKpiScore(assignment: KpiAssignment): number {
  const lateDays = computeLateDays(assignment);
  const latePenalty = Math.min(40, lateDays * 5);
  const rejectPenalty = Math.min(20, (assignment.rejectionCount || 0) * 5);
  return Math.max(0, Math.min(100, Math.round(100 - latePenalty - rejectPenalty)));
}

export function filterAssignmentsByPeriod(
  assignments: KpiAssignment[],
  mode: KpiPeriodMode,
  year: number,
  month: number,
  quarter: 1 | 2 | 3 | 4
): KpiAssignment[] {
  return assignments.filter((a) => {
    if (a.periodYear !== year) return false;
    if (mode === 'month') return a.periodMonth === month;
    return a.periodQuarter === quarter;
  });
}

export function computePeriodStats(assignments: KpiAssignment[]): KpiPeriodStats {
  const total = assignments.length;
  let assigned = 0;
  let accepted = 0;
  let submitted = 0;
  let rejected = 0;
  let approved = 0;
  let onTime = 0;
  let late = 0;
  let totalRejections = 0;

  let weightedSum = 0;
  let weightTotal = 0;

  for (const a of assignments) {
    totalRejections += a.rejectionCount || 0;
    const weight = PRIORITY_WEIGHT[a.priority] ?? 1.0;

    if (a.status === 'assigned') assigned += 1;
    else if (a.status === 'accepted') accepted += 1;
    else if (a.status === 'submitted') submitted += 1;
    else if (a.status === 'rejected') rejected += 1;
    else if (a.status === 'approved') {
      approved += 1;
      const isLate = computeLateDays(a) > 0;
      if (isLate) late += 1;
      else onTime += 1;
      const score =
        typeof a.latestReview?.kpiScore === 'number'
          ? a.latestReview.kpiScore
          : suggestKpiScore(a);
      weightedSum += score * weight;
      weightTotal += weight;
    }

    // Count overdue unapproved tasks in late metric if past due date
    if (a.status !== 'approved') {
      const due = parseDateFlexible(a.dueDate);
      if (due) {
        const now = getVietnamDateParts();
        const todayMid = new Date(now.year, now.month - 1, now.day).getTime();
        const dueMid = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
        if (todayMid > dueMid) {
          late += 1;
        }
      }
    }
  }

  const averageScore = weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 10) / 10 : 0;

  return {
    total,
    assigned,
    accepted,
    submitted,
    rejected,
    approved,
    onTime,
    late,
    totalRejections,
    averageScore,
    classification: getKpiClassification(approved > 0 ? averageScore : 0),
  };
}

export function computeSchoolRanking(
  accounts: KpiAccount[],
  assignments: KpiAssignment[],
  mode: KpiPeriodMode,
  year: number,
  month: number,
  quarter: 1 | 2 | 3 | 4
): KpiUserRankingRow[] {
  const periodAssignments = filterAssignmentsByPeriod(assignments, mode, year, month, quarter);
  const byEmail = new Map<string, KpiAssignment[]>();
  for (const a of periodAssignments) {
    const key = normalizeEmail(a.assigneeEmail);
    const list = byEmail.get(key) || [];
    list.push(a);
    byEmail.set(key, list);
  }

  const userAccounts = accounts.filter((acc) => acc.role === 'user');
  const rows: KpiUserRankingRow[] = userAccounts.map((acc) => {
    const mine = byEmail.get(normalizeEmail(acc.email)) || [];
    return {
      account: acc,
      stats: computePeriodStats(mine),
    };
  });

  return rows.sort((a, b) => {
    if (b.stats.averageScore !== a.stats.averageScore) {
      return b.stats.averageScore - a.stats.averageScore;
    }
    if (b.stats.approved !== a.stats.approved) {
      return b.stats.approved - a.stats.approved;
    }
    return a.account.fullName.localeCompare(b.account.fullName, 'vi');
  });
}

const MAX_INLINE_DATAURL_CHARS = 630_000; // ~450 KB raw file in base64 dataUrl
const MAX_FIRESTORE_DOC_BYTES = 900_000;  // Safe margin under Firestore 1 MiB document limit

function stripLargeDataUrls(attachments: KpiAttachment[]): KpiAttachment[] {
  return (attachments || []).slice(0, 20).map((att) => {
    if (att.dataUrl && att.dataUrl.length > MAX_INLINE_DATAURL_CHARS) {
      const { dataUrl: _removed, ...rest } = att;
      return rest;
    }
    return att;
  });
}

function ensureFirestoreDocUnderLimit(payload: unknown): void {
  const approxBytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (approxBytes >= MAX_FIRESTORE_DOC_BYTES) {
    throw Object.assign(
      new Error(
        `Dung lượng bản ghi kèm tệp quá lớn (${Math.round(approxBytes / 1024)} KB / giới hạn 900 KB của Firestore). Vui lòng kết nối Google Drive (drive.file) hoặc chọn tệp nhỏ hơn 450 KB.`
      ),
      { code: 'invalid-argument' }
    );
  }
}

function sanitizeHistory(history: KpiHistoryLog[]): KpiHistoryLog[] {
  return (history || []).slice(-30).map((h) => ({
    ...h,
    message: String(h.message || '').slice(0, 2000),
    actorName: String(h.actorName || '').slice(0, 200),
    actorEmail: normalizeEmail(h.actorEmail).slice(0, 254),
  }));
}

function sanitizeReport(report?: KpiProgressReport): KpiProgressReport | undefined {
  if (!report) return undefined;
  return {
    reportTitle: report.reportTitle ? String(report.reportTitle).slice(0, 512) : undefined,
    progressPercent: Math.max(0, Math.min(100, Math.round(Number(report.progressPercent) || 0))),
    reportContent: String(report.reportContent || '').slice(0, 8000),
    actualStartDate: report.actualStartDate ? String(report.actualStartDate).slice(0, 32) : undefined,
    reportDate: String(report.reportDate || '').slice(0, 32),
    reportLinkUrl: report.reportLinkUrl ? (ensureHttpUrl(report.reportLinkUrl) || '').slice(0, 2048) : undefined,
    attachments: stripLargeDataUrls(report.attachments || []),
    submittedAt: Math.round(Number(report.submittedAt) || Date.now()),
  };
}

function sanitizeReview(review?: KpiReviewDecision): KpiReviewDecision | undefined {
  if (!review) return undefined;
  return {
    decision: review.decision,
    rejectionReason: review.rejectionReason ? String(review.rejectionReason).slice(0, 4000) : undefined,
    adminNote: review.adminNote ? String(review.adminNote).slice(0, 4000) : undefined,
    kpiScore:
      typeof review.kpiScore === 'number'
        ? Math.max(0, Math.min(100, Math.round(review.kpiScore)))
        : undefined,
    reviewedByEmail: normalizeEmail(review.reviewedByEmail).slice(0, 254),
    reviewedByName: String(review.reviewedByName || '').slice(0, 256),
    reviewedAt: Math.round(Number(review.reviewedAt) || Date.now()),
  };
}

function mergeLocalAttachmentDataUrls(
  remote: KpiAssignment[],
  local: KpiAssignment[]
): KpiAssignment[] {
  const localMap = new Map(local.map((item) => [item.id, item]));
  return remote.map((r) => {
    const l = localMap.get(r.id);
    if (!l) return r;
    const mergeArr = (remAtts: KpiAttachment[], locAtts?: KpiAttachment[]) =>
      remAtts.map((att) => {
        if (!att.dataUrl && att.id.startsWith('local_')) {
          const found = locAtts?.find((x) => x.id === att.id);
          return found || att;
        }
        return att;
      });
    return {
      ...r,
      attachments: mergeArr(r.attachments || [], l.attachments),
      latestReport: r.latestReport
        ? {
            ...r.latestReport,
            attachments: mergeArr(r.latestReport.attachments || [], l.latestReport?.attachments),
          }
        : undefined,
    };
  });
}

// ==================== ACCOUNTS ====================

export async function getKpiAccountByEmail(
  user: User,
  email: string
): Promise<KpiAccount | null> {
  const cleanEmail = normalizeEmail(email);
  if (!isValidGmailAddress(cleanEmail)) return null;

  if (canSyncKpiWithFirestore(user)) {
    try {
      const snap = await getDoc(doc(db, 'kpi_accounts', cleanEmail));
      if (snap.exists()) {
        const acc = snap.data() as KpiAccount;
        const local = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
        safeLocalSave(LOCAL_KEYS.accounts, [acc, ...local.filter((x) => x.id !== acc.id)]);
        return acc;
      }
      return null;
    } catch (err) {
      console.warn('Không thể đọc thông tin quyền KPI từ Firestore:', err);
    }
  }

  const local = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
  return local.find((a) => normalizeEmail(a.email) === cleanEmail) || null;
}



function normalizeKpiAccountRecord(rawId: string, rawData: Partial<KpiAccount>): KpiAccount {
  const normalizedEmail = normalizeEmail(rawData.email || rawId);
  const role: KpiRole = rawData.role === 'admin' ? 'admin' : 'user';
  const isActive =
    typeof rawData.isActive === 'boolean'
      ? rawData.isActive
      : rawData.status !== 'inactive';
  return {
    ...(rawData as KpiAccount),
    id: rawId,
    email: normalizedEmail,
    fullName: (rawData.fullName || normalizedEmail || 'Nhân sự').toString().trim(),
    role,
    isActive,
    status: isActive ? 'active' : 'inactive',
    tenantAdminEmail: rawData.tenantAdminEmail ? normalizeEmail(rawData.tenantAdminEmail) : undefined,
    createdByEmail: rawData.createdByEmail ? normalizeEmail(rawData.createdByEmail) : '',
  };
}

/**
 * Fallback lookup strictly scoped to the signed-in user's own email (`where('email', '==', cleanEmail)`)
 * to catch legacy documents whose Firestore document ID is not equal to the lowercase email.
 */
export async function lookupMyKpiAccountFallback(
  user: User,
  email?: string
): Promise<{
  account: KpiAccount | null;
  matchedDocId?: string;
  isLegacyDocId?: boolean;
  errorCode?: string;
  errorMessage?: string;
}> {
  const cleanEmail = normalizeEmail(email || user.email);
  if (!isValidGmailAddress(cleanEmail)) {
    return { account: null };
  }
  assertFirebaseAuthReady(user);
  try {
    const q = query(
      collection(db, 'kpi_accounts'),
      where('email', '==', cleanEmail),
      limit(10)
    );
    const snap = await getDocsFromServer(q);
    if (snap.empty) {
      logKpiPermissionDiagnostic('fallback-query-empty', {
        path: `kpi_accounts?email==${cleanEmail}`,
        operation: 'list(server)',
      });
      return { account: null };
    }
    const candidates: Array<{ rawId: string; acc: KpiAccount }> = [];
    snap.forEach((d) => {
      const normalized = normalizeKpiAccountRecord(d.id, d.data() as Partial<KpiAccount>);
      candidates.push({ rawId: d.id, acc: normalized });
    });
    // Prefer canonical doc ID == cleanEmail, otherwise active record
    candidates.sort((a, b) => {
      const aCanon = a.rawId === cleanEmail ? 1 : 0;
      const bCanon = b.rawId === cleanEmail ? 1 : 0;
      if (aCanon !== bCanon) return bCanon - aCanon;
      const aAct = isAccountActive(a.acc) ? 1 : 0;
      const bAct = isAccountActive(b.acc) ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return (b.acc.updatedAt || 0) - (a.acc.updatedAt || 0);
    });
    const best = candidates[0];
    const isLegacyDocId = best.rawId !== cleanEmail;
    if (isLegacyDocId) {
      logKpiPermissionDiagnostic(
        'legacy-doc-id-detected',
        {
          email: cleanEmail,
          matchedDocId: best.rawId,
          role: best.acc.role,
          isActive: best.acc.isActive,
          tenantAdminEmail: best.acc.tenantAdminEmail || null,
          hint: 'Nhấn Lưu lại nhân sự này trên màn hình Admin để chuẩn hóa Document ID thành email chữ thường.',
        },
        'warn'
      );
    }
    return {
      account: best.acc,
      matchedDocId: best.rawId,
      isLegacyDocId,
    };
  } catch (err) {
    const formatted = formatFirestoreSyncError(err);
    logKpiPermissionDiagnostic(
      'fallback-query-error',
      {
        path: `kpi_accounts?email==${cleanEmail}`,
        operation: 'list(server)',
        code: formatted.code,
        message: err instanceof Error ? err.message : String(err),
      },
      'error'
    );
    return {
      account: null,
      errorCode: formatted.code,
      errorMessage: formatted.message,
    };
  }
}

export async function fetchMyKpiAccountFromServer(
  user: User
): Promise<{
  account: KpiAccount | null;
  revoked: RevokedAccountRecord | null;
  assignments?: KpiAssignment[];
  isLegacyDocId?: boolean;
  errorCode?: string;
  errorMessage?: string;
}> {
  const cleanEmail = normalizeEmail(user.email);
  if (!isValidGmailAddress(cleanEmail)) {
    return { account: null, revoked: null };
  }
  assertFirebaseAuthReady(user);

  const [revRes, accRes] = await Promise.allSettled([
    getDocFromServer(doc(db, 'revoked_admins', cleanEmail)),
    getDocFromServer(doc(db, 'kpi_accounts', cleanEmail)),
  ]);

  if (revRes.status === 'fulfilled' && revRes.value.exists()) {
    logKpiPermissionDiagnostic('account-revoked', {
      path: `revoked_admins/${cleanEmail}`,
      operation: 'get(server)',
    }, 'warn');
    return { account: null, revoked: revRes.value.data() as RevokedAccountRecord };
  }
  if (revRes.status === 'rejected') {
    const formatted = formatFirestoreSyncError(revRes.reason);
    logKpiPermissionDiagnostic(
      'revoked-check-error',
      {
        path: `revoked_admins/${cleanEmail}`,
        operation: 'get(server)',
        code: formatted.code,
        message: revRes.reason instanceof Error ? revRes.reason.message : String(revRes.reason),
      },
      'error'
    );
  }

  let foundAccount: KpiAccount | null = null;
  let isLegacyDocId = false;
  let lookupError: { code: string; message: string } | null = null;

  if (accRes.status === 'fulfilled') {
    if (accRes.value.exists()) {
      foundAccount = normalizeKpiAccountRecord(
        accRes.value.id,
        accRes.value.data() as Partial<KpiAccount>
      );
      logKpiPermissionDiagnostic('direct-doc-found', {
        path: `kpi_accounts/${cleanEmail}`,
        operation: 'get(server)',
        role: foundAccount.role,
        isActive: foundAccount.isActive,
        tenantAdminEmail: foundAccount.tenantAdminEmail || null,
      });
    } else {
      logKpiPermissionDiagnostic('direct-doc-missing', {
        path: `kpi_accounts/${cleanEmail}`,
        operation: 'get(server)',
      });
    }
  } else {
    const formatted = formatFirestoreSyncError(accRes.reason);
    lookupError = formatted;
    logKpiPermissionDiagnostic(
      'direct-doc-error',
      {
        path: `kpi_accounts/${cleanEmail}`,
        operation: 'get(server)',
        code: formatted.code,
        message: accRes.reason instanceof Error ? accRes.reason.message : String(accRes.reason),
      },
      'error'
    );
  }

  // Fallback query strictly by email field if direct canonical doc didn't exist (or direct read failed with non-auth error)
  if (!foundAccount && lookupError?.code !== 'unauthenticated') {
    const fb = await lookupMyKpiAccountFallback(user, cleanEmail);
    if (fb.account) {
      foundAccount = fb.account;
      isLegacyDocId = Boolean(fb.isLegacyDocId);
      lookupError = null;
    } else if (fb.errorCode && !lookupError) {
      lookupError = { code: fb.errorCode, message: fb.errorMessage || '' };
    }
  }

  if (!foundAccount) {
    if (lookupError) {
      return {
        account: null,
        revoked: null,
        errorCode: lookupError.code,
        errorMessage: lookupError.message,
      };
    }
    return { account: null, revoked: null };
  }

  const local = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
  safeLocalSave(LOCAL_KEYS.accounts, [
    foundAccount,
    ...local.filter((x) => normalizeEmail(x.email) !== cleanEmail),
  ]);

  // If account is active, immediately pull fresh assignments from server too
  let assignments: KpiAssignment[] | undefined;
  if (isAccountActive(foundAccount)) {
    try {
      const assignQuery =
        foundAccount.role === 'admin'
          ? query(collection(db, 'kpi_assignments'), where('adminEmail', '==', cleanEmail), limit(200))
          : query(collection(db, 'kpi_assignments'), where('assigneeEmail', '==', cleanEmail), limit(200));
      const aSnap = await getDocsFromServer(assignQuery);
      const list: KpiAssignment[] = [];
      aSnap.forEach((d) => list.push(d.data() as KpiAssignment));
      list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
      assignments = list;
    } catch (err) {
      const formatted = formatFirestoreSyncError(err);
      logKpiPermissionDiagnostic(
        'assignments-refresh-error',
        {
          path: 'kpi_assignments',
          operation: 'list(server)',
          code: formatted.code,
          message: err instanceof Error ? err.message : String(err),
        },
        'error'
      );
    }
  }

  return {
    account: foundAccount,
    revoked: null,
    assignments,
    isLegacyDocId,
  };
}

export async function saveKpiAccount(
  actor: User,
  accountInput: {
    email: string;
    fullName: string;
    position?: string;
    department?: string;
    schoolName?: string;
    phone?: string;
    role: KpiRole;
    isActive: boolean;
    tenantAdminEmail?: string;
  },
  isNew: boolean
): Promise<KpiAccount> {
  const cleanEmail = normalizeEmail(accountInput.email);
  if (!isValidGmailAddress(cleanEmail)) {
    throw new Error('Email Google không hợp lệ. Vui lòng nhập đúng định dạng (ví dụ: giaovien@gmail.com).');
  }
  assertFirebaseAuthReady(actor);

  const now = Date.now();
  const actorEmail = normalizeEmail(actor.email);
  const existingLocal = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
  const prev = existingLocal.find((a) => normalizeEmail(a.email) === cleanEmail);

  const resolvedTenantAdmin =
    accountInput.role === 'admin'
      ? cleanEmail
      : normalizeEmail(accountInput.tenantAdminEmail || prev?.tenantAdminEmail || actorEmail);

  const isActive = Boolean(accountInput.isActive);
  const account: KpiAccount = {
    id: cleanEmail,
    email: cleanEmail,
    fullName: accountInput.fullName.trim().slice(0, 200),
    position: accountInput.position?.trim().slice(0, 120) || undefined,
    department: accountInput.department?.trim().slice(0, 160) || undefined,
    schoolName: accountInput.schoolName?.trim().slice(0, 200) || prev?.schoolName || undefined,
    phone: accountInput.phone?.trim().slice(0, 32) || prev?.phone || undefined,
    role: accountInput.role,
    isActive,
    status: isActive ? 'active' : 'inactive',
    tenantAdminEmail: resolvedTenantAdmin || undefined,
    userUid: prev?.userUid,
    createdByEmail: normalizeEmail(prev?.createdByEmail || actorEmail),
    activatedAt: prev?.activatedAt,
    lastLoginAt: prev?.lastLoginAt,
    createdAt: prev?.createdAt || now,
    updatedAt: now,
  };

  const payload = sanitizeFirestoreData(account);
  const docRef = doc(db, 'kpi_accounts', cleanEmail);
  try {
    let shouldFullCreate = isNew;
    if (!isNew) {
      try {
        const existingCanonical = await getDoc(docRef);
        if (!existingCanonical.exists()) {
          // Migrating from a legacy non-canonical doc ID -> must write full required fields
          shouldFullCreate = true;
        }
      } catch {
        // Proceed with normal update path; Firestore rules will enforce access
      }
    }

    if (shouldFullCreate) {
      await setDoc(docRef, payload);
    } else {
      const { id: _id, email: _em, createdAt: _c, ...updateFields } = payload;
      await setDoc(docRef, updateFields, { merge: true });
    }
    logKpiPermissionDiagnostic('save-account-success', {
      path: `kpi_accounts/${cleanEmail}`,
      operation: shouldFullCreate ? 'create/set' : 'update/merge',
      role: account.role,
      isActive: account.isActive,
      tenantAdminEmail: account.tenantAdminEmail || null,
    });
  } catch (err) {
    const formatted = formatFirestoreSyncError(err);
    logKpiPermissionDiagnostic(
      'save-account-error',
      {
        path: `kpi_accounts/${cleanEmail}`,
        operation: isNew ? 'create' : 'update',
        code: formatted.code,
        message: err instanceof Error ? err.message : String(err),
      },
      'error'
    );
    throwFirestoreSyncError(err);
  }

  // Mirror to local cache ONLY after Firestore commit succeeds
  safeLocalSave(LOCAL_KEYS.accounts, [
    account,
    ...existingLocal.filter((a) => normalizeEmail(a.email) !== cleanEmail),
  ]);
  notifyLocalListeners('accounts');
  return account;
}

export async function markKpiAccountActivated(user: User, account: KpiAccount): Promise<void> {
  const now = Date.now();
  const effectiveUid = auth.currentUser?.uid || (user.id && user.id !== 'guest' ? user.id : '');
  const needsUid = Boolean(effectiveUid && account.userUid !== effectiveUid);
  const needsActivatedAt = !account.activatedAt;
  if (!needsActivatedAt && !needsUid && account.lastLoginAt && now - account.lastLoginAt < 1000 * 60 * 15) {
    return;
  }
  const cleanEmail = normalizeEmail(account.email);
  if (account.id && account.id !== cleanEmail) {
    logKpiPermissionDiagnostic(
      'skip-activation-legacy-id',
      { email: cleanEmail, docId: account.id },
      'warn'
    );
    return;
  }
  const patch: Record<string, unknown> = {
    lastLoginAt: now,
    activatedAt: account.activatedAt || now,
    updatedAt: now,
    ...(effectiveUid ? { userUid: effectiveUid } : {}),
  };

  if (canSyncKpiWithFirestore(user)) {
    try {
      await setDoc(doc(db, 'kpi_accounts', cleanEmail), sanitizeFirestoreData(patch), {
        merge: true,
      });
      const existingLocal = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
      safeLocalSave(
        LOCAL_KEYS.accounts,
        existingLocal.map((a) =>
          normalizeEmail(a.email) === cleanEmail
            ? {
                ...a,
                lastLoginAt: now,
                activatedAt: a.activatedAt || now,
                updatedAt: now,
                ...(effectiveUid ? { userUid: effectiveUid } : {}),
              }
            : a
        )
      );
    } catch (err) {
      logKpiPermissionDiagnostic(
        'mark-activated-error',
        {
          path: `kpi_accounts/${cleanEmail}`,
          operation: 'update(merge)',
          code: extractFirestoreErrorCode(err),
          message: err instanceof Error ? err.message : String(err),
        },
        'warn'
      );
    }
  }
}

export async function deleteKpiAccount(actor: User, email: string): Promise<void> {
  const cleanEmail = normalizeEmail(email);
  assertFirebaseAuthReady(actor);
  try {
    await deleteDoc(doc(db, 'kpi_accounts', cleanEmail));
  } catch (err) {
    throwFirestoreSyncError(err);
  }
  const existingLocal = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
  safeLocalSave(
    LOCAL_KEYS.accounts,
    existingLocal.filter((a) => normalizeEmail(a.email) !== cleanEmail)
  );
  notifyLocalListeners('accounts');
}

export async function bootstrapFirstPrincipalAdmin(_user: User): Promise<KpiAccount> {
  throw new Error(
    `Tính năng tự khởi tạo quyền Hiệu trưởng đã bị tắt để đảm bảo bảo mật. Vui lòng liên hệ Admin hệ thống (${PRIMARY_SYSTEM_ADMIN_EMAIL}).`
  );
}

export function subscribeKpiAccounts(
  user: User,
  isAdmin: boolean,
  onData: (accounts: KpiAccount[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(user.email);
  const isSysAdmin = isSystemAdminEmail(cleanEmail);

  const filterForTenant = (list: KpiAccount[]): KpiAccount[] => {
    if (isSysAdmin) return list;
    if (isAdmin) {
      return list.filter(
        (a) =>
          normalizeEmail(a.email) === cleanEmail ||
          normalizeEmail(a.tenantAdminEmail) === cleanEmail ||
          normalizeEmail(a.createdByEmail) === cleanEmail
      );
    }
    return list.filter((a) => normalizeEmail(a.email) === cleanEmail);
  };

  if (canSyncKpiWithFirestore(user)) {
    if (isAdmin || isSysAdmin) {
      const q = isSysAdmin
        ? query(collection(db, 'kpi_accounts'), limit(200))
        : query(collection(db, 'kpi_accounts'), where('tenantAdminEmail', '==', cleanEmail), limit(200));
      return onSnapshot(
        q,
        (snap) => {
          const byEmail = new Map<string, { rawId: string; acc: KpiAccount }>();
          snap.forEach((d) => {
            const rawData = d.data() as Partial<KpiAccount>;
            const normalized = normalizeKpiAccountRecord(d.id, rawData);
            if (!normalized.email) return;
            if (d.id !== normalized.email) {
              logKpiPermissionDiagnostic(
                'admin-list-legacy-doc-id',
                {
                  docId: d.id,
                  email: normalized.email,
                  role: normalized.role,
                  tenantAdminEmail: normalized.tenantAdminEmail || null,
                },
                'warn'
              );
            }
            const existing = byEmail.get(normalized.email);
            if (!existing || (d.id === normalized.email && existing.rawId !== normalized.email)) {
              byEmail.set(normalized.email, { rawId: d.id, acc: normalized });
            }
          });
          const list = Array.from(byEmail.values()).map((entry) => entry.acc);
          const filtered = filterForTenant(list);
          filtered.sort((a, b) => {
            if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
            return a.fullName.localeCompare(b.fullName, 'vi');
          });
          safeLocalSave(LOCAL_KEYS.accounts, filtered);
          onData(filtered);
        },
        (err) => {
          logKpiPermissionDiagnostic(
            'subscribe-accounts-error',
            {
              path: 'kpi_accounts',
              operation: 'list(snapshot)',
              code: extractFirestoreErrorCode(err),
              message: err instanceof Error ? err.message : String(err),
            },
            'error'
          );
          onError?.(err);
        }
      );
    }

    // Non-admin strictly listens only to their own profile doc (never list collection)
    return onSnapshot(
      doc(db, 'kpi_accounts', cleanEmail),
      (snap) => {
        if (snap.exists()) {
          onData([snap.data() as KpiAccount]);
        } else {
          onData([]);
        }
      },
      (err) => {
        console.warn('Lỗi đọc tài khoản KPI cá nhân:', err);
        onError?.(err);
      }
    );
  }

  onData([]);
  return () => {};
}

// ==================== ASSIGNMENTS ====================

export async function createKpiAssignment(
  adminUser: User,
  input: {
    title: string;
    description: string;
    priority: KpiPriority;
    startDate: string;
    dueDate: string;
    linkUrl?: string;
    attachments: KpiAttachment[];
    assignee: KpiAccount;
  }
): Promise<KpiAssignment> {
  const now = Date.now();
  const id = generateId('kpi');
  const period = extractPeriodFromDate(input.dueDate);
  const adminEmail = normalizeEmail(adminUser.email);
  const assigneeEmail = normalizeEmail(input.assignee.email);

  const history: KpiHistoryLog[] = [
    {
      id: generateId('log'),
      action: 'assigned',
      actorEmail: adminEmail,
      actorName: adminUser.name || 'Hiệu trưởng',
      message: `Giao công việc "${input.title.trim()}" cho ${input.assignee.fullName} (hạn ${input.dueDate}).`,
      timestamp: now,
    },
  ];

  const assignment: KpiAssignment = {
    id,
    tenantAdminEmail: adminEmail,
    title: input.title.trim().slice(0, 512),
    description: input.description.trim().slice(0, 8000),
    priority: input.priority,
    startDate: input.startDate.slice(0, 32),
    dueDate: input.dueDate.slice(0, 32),
    linkUrl: input.linkUrl ? (ensureHttpUrl(input.linkUrl) || '').slice(0, 2048) : undefined,
    attachments: input.attachments || [],
    adminEmail,
    adminName: (adminUser.name || 'Hiệu trưởng').slice(0, 200),
    assigneeEmail,
    assigneeName: (input.assignee.fullName || assigneeEmail).slice(0, 200),
    assigneeDepartment: input.assignee.department?.slice(0, 160) || undefined,
    status: 'assigned',
    rejectionCount: 0,
    history,
    periodMonth: period.periodMonth,
    periodQuarter: period.periodQuarter,
    periodYear: period.periodYear,
    createdAt: now,
    updatedAt: now,
  };

  assertFirebaseAuthReady(adminUser);

  const fsPayload = sanitizeFirestoreData({
    ...assignment,
    attachments: stripLargeDataUrls(assignment.attachments),
    history: sanitizeHistory(assignment.history),
  });
  ensureFirestoreDocUnderLimit(fsPayload);

  try {
    // Ensure canonical kpi_accounts/{assigneeEmail} exists so assigned user immediately passes permission check
    if (isValidGmailAddress(assigneeEmail) && assigneeEmail !== adminEmail) {
      try {
        const accRef = doc(db, 'kpi_accounts', assigneeEmail);
        const accSnap = await getDoc(accRef);
        if (!accSnap.exists()) {
          const autoAccount = sanitizeFirestoreData({
            id: assigneeEmail,
            email: assigneeEmail,
            fullName: (input.assignee.fullName || assigneeEmail).slice(0, 200),
            ...(input.assignee.position ? { position: input.assignee.position.slice(0, 120) } : {}),
            ...(input.assignee.department ? { department: input.assignee.department.slice(0, 160) } : {}),
            ...(input.assignee.schoolName ? { schoolName: input.assignee.schoolName.slice(0, 200) } : {}),
            role: 'user',
            isActive: true,
            status: 'active',
            tenantAdminEmail: adminEmail,
            createdByEmail: adminEmail,
            createdAt: now,
            updatedAt: now,
          });
          await setDoc(accRef, autoAccount);
          logKpiPermissionDiagnostic('auto-provision-assignee', {
            path: `kpi_accounts/${assigneeEmail}`,
            tenantAdminEmail: adminEmail,
          });
        }
      } catch (accErr) {
        logKpiPermissionDiagnostic(
          'auto-provision-assignee-warning',
          {
            path: `kpi_accounts/${assigneeEmail}`,
            code: extractFirestoreErrorCode(accErr),
            message: accErr instanceof Error ? accErr.message : String(accErr),
          },
          'warn'
        );
      }
    }
    await setDoc(doc(db, 'kpi_assignments', id), fsPayload);
  } catch (err) {
    throwFirestoreSyncError(err);
  }

  const localList = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(LOCAL_KEYS.assignments, [assignment, ...localList]);
  notifyLocalListeners('assignments');

  // Create targeted notification strictly for the assigned User
  await createKpiNotification(adminUser, {
    recipientEmail: assigneeEmail,
    tenantAdminEmail: adminEmail,
    assignmentId: id,
    assignmentTitle: assignment.title,
    type: 'new_assignment',
    message: `Hiệu trưởng ${assignment.adminName} vừa giao công việc mới: "${assignment.title}".`,
    priority: assignment.priority,
    dueDate: assignment.dueDate,
    attachmentCount: assignment.attachments.length,
  });

  return assignment;
}

export interface BatchAssignmentProgress {
  stage: 'uploading' | 'sharing' | 'creating' | 'done';
  message: string;
  percent: number;
}

/**
 * Batch assign a task with all 7 required fields to multiple users simultaneously:
 * 1) Uploads each raw file ONCE to Google Drive (MY WORK - TIEN DO KPI/<year>)
 * 2) Shares reader permissions concurrently to ALL selected Gmails (Promise.allSettled + anyone fallback)
 * 3) Creates N independent KpiAssignment docs + N targeted KpiNotification docs via chunked writeBatch (400/batch)
 */
export async function createBatchAssignments(
  adminUser: User,
  input: {
    title: string;
    description: string;
    priority: KpiPriority;
    startDate: string;
    dueDate: string;
    linkUrl?: string;
    attachments: KpiAttachment[];
    assignees: KpiAccount[];
    driveAccessToken?: string | null;
  },
  onProgress?: (p: BatchAssignmentProgress) => void
): Promise<{
  batchId: string;
  assignments: KpiAssignment[];
  sharedCount: number;
  failedShareEmails: string[];
}> {
  const uniqueAssignees = Array.from(
    new Map(input.assignees.map((a) => [normalizeEmail(a.email), a])).values()
  );
  if (uniqueAssignees.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 01 người nhận công việc.');
  }

  const targetEmails = uniqueAssignees.map((a) => normalizeEmail(a.email));
  const batchId = uniqueAssignees.length > 1 ? generateId('batch') : undefined;
  const batchTotal = uniqueAssignees.length;
  const failedShareSet = new Set<string>();
  let sharedCount = 0;

  // Step 1: Share all already-uploaded Drive attachments with every selected Gmail once
  const driveAttachments = (input.attachments || []).filter(
    (att) => att.driveFileId && !att.driveFileId.startsWith('local_')
  );
  if (driveAttachments.length > 0 && input.driveAccessToken) {
    onProgress?.({
      stage: 'sharing',
      message: `Đang chia sẻ quyền xem ${driveAttachments.length} tệp Drive cho ${targetEmails.length} tài khoản...`,
      percent: 40,
    });
    for (const att of driveAttachments) {
      const shareRes = await driveService.shareFileWithMultipleUsers(
        input.driveAccessToken,
        att.driveFileId!,
        targetEmails
      );
      sharedCount = Math.max(sharedCount, shareRes.sharedEmails.length);
      shareRes.failedEmails.forEach((e) => failedShareSet.add(e));
    }
  }

  // Step 2: Build N independent assignments & N targeted notifications
  onProgress?.({
    stage: 'creating',
    message: `Đang tạo ${batchTotal} đầu việc & bắn pop-up đích danh cho từng người...`,
    percent: 75,
  });

  const now = Date.now();
  const period = extractPeriodFromDate(input.dueDate);
  const adminEmail = normalizeEmail(adminUser.email);
  const adminName = (adminUser.name || 'Hiệu trưởng').slice(0, 200);
  const cleanTitle = input.title.trim().slice(0, 512);
  const cleanDesc = input.description.trim().slice(0, 8000);
  const cleanLink = input.linkUrl ? (ensureHttpUrl(input.linkUrl) || '').slice(0, 2048) : undefined;
  const safeAttsFs = stripLargeDataUrls(input.attachments || []);

  const createdAssignments: KpiAssignment[] = [];
  const createdNotifications: KpiNotification[] = [];

  for (const assignee of uniqueAssignees) {
    const id = generateId('kpi');
    const assigneeEmail = normalizeEmail(assignee.email);
    const history: KpiHistoryLog[] = [
      {
        id: generateId('log'),
        action: 'assigned',
        actorEmail: adminEmail,
        actorName: adminName,
        message:
          batchTotal > 1
            ? `Giao công việc theo đợt (${batchTotal} người): "${cleanTitle}" cho ${assignee.fullName} (hạn ${input.dueDate}).`
            : `Giao công việc "${cleanTitle}" cho ${assignee.fullName} (hạn ${input.dueDate}).`,
        timestamp: now,
      },
    ];

    const assignment: KpiAssignment = {
      id,
      ...(batchId ? { batchId, batchTotal } : {}),
      tenantAdminEmail: adminEmail,
      title: cleanTitle,
      description: cleanDesc,
      priority: input.priority,
      startDate: input.startDate.slice(0, 32),
      dueDate: input.dueDate.slice(0, 32),
      linkUrl: cleanLink,
      attachments: input.attachments || [],
      adminEmail,
      adminName,
      assigneeEmail,
      assigneeName: (assignee.fullName || assigneeEmail).slice(0, 200),
      assigneeDepartment: assignee.department?.slice(0, 160) || undefined,
      status: 'assigned',
      rejectionCount: 0,
      history,
      periodMonth: period.periodMonth,
      periodQuarter: period.periodQuarter,
      periodYear: period.periodYear,
      createdAt: now,
      updatedAt: now,
    };

    const notif: KpiNotification = {
      id: generateId('ntf'),
      recipientEmail: assigneeEmail,
      senderEmail: adminEmail,
      senderName: adminName,
      tenantAdminEmail: adminEmail,
      assignmentId: id,
      assignmentTitle: cleanTitle,
      ...(batchId ? { batchId } : {}),
      type: 'new_assignment',
      message: `Hiệu trưởng ${adminName} vừa giao công việc mới: "${cleanTitle}".`,
      priority: input.priority,
      dueDate: input.dueDate.slice(0, 32),
      attachmentCount: (input.attachments || []).length,
      isRead: false,
      createdAt: now,
    };

    createdAssignments.push(assignment);
    createdNotifications.push(notif);
  }

  assertFirebaseAuthReady(adminUser);

  // Step 3: Ensure every assignee has a canonical kpi_accounts/{email} permission doc on Firestore
  const writes: Array<{ ref: DocumentReference; data: unknown }> = [];
  for (const assignee of uniqueAssignees) {
    const cleanAssignee = normalizeEmail(assignee.email);
    if (!isValidGmailAddress(cleanAssignee) || cleanAssignee === adminEmail) continue;
    try {
      const accRef = doc(db, 'kpi_accounts', cleanAssignee);
      const accSnap = await getDoc(accRef);
      if (!accSnap.exists()) {
        writes.push({
          ref: accRef,
          data: sanitizeFirestoreData({
            id: cleanAssignee,
            email: cleanAssignee,
            fullName: (assignee.fullName || cleanAssignee).slice(0, 200),
            ...(assignee.position ? { position: assignee.position.slice(0, 120) } : {}),
            ...(assignee.department ? { department: assignee.department.slice(0, 160) } : {}),
            ...(assignee.schoolName ? { schoolName: assignee.schoolName.slice(0, 200) } : {}),
            role: 'user',
            isActive: true,
            status: 'active',
            tenantAdminEmail: adminEmail,
            createdByEmail: adminEmail,
            createdAt: now,
            updatedAt: now,
          }),
        });
        logKpiPermissionDiagnostic('batch-auto-provision-assignee', {
          path: `kpi_accounts/${cleanAssignee}`,
          tenantAdminEmail: adminEmail,
        });
      }
    } catch (accErr) {
      logKpiPermissionDiagnostic(
        'batch-auto-provision-warning',
        {
          path: `kpi_accounts/${cleanAssignee}`,
          code: extractFirestoreErrorCode(accErr),
          message: accErr instanceof Error ? accErr.message : String(accErr),
        },
        'warn'
      );
    }
  }

  // Step 4: Commit in chunked Firestore writeBatches FIRST (max 400 writes per batch)
  for (const a of createdAssignments) {
    const docPayload = sanitizeFirestoreData({
      ...a,
      attachments: safeAttsFs,
      history: sanitizeHistory(a.history),
    });
    ensureFirestoreDocUnderLimit(docPayload);
    writes.push({
      ref: doc(db, 'kpi_assignments', a.id),
      data: docPayload,
    });
  }
  for (const n of createdNotifications) {
    writes.push({
      ref: doc(db, 'kpi_notifications', n.id),
      data: sanitizeFirestoreData(n),
    });
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = writes.slice(i, i + CHUNK_SIZE);
    for (const op of slice) {
      batch.set(op.ref, op.data);
    }
    try {
      await batch.commit();
    } catch (err) {
      throwFirestoreSyncError(err);
    }
  }

  // Update local mirror cache ONLY after Firestore commit succeeds
  const localAssignments = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(LOCAL_KEYS.assignments, [...createdAssignments, ...localAssignments]);
  notifyLocalListeners('assignments');

  const localNotifs = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
  safeLocalSave(LOCAL_KEYS.notifications, [...createdNotifications, ...localNotifs].slice(0, 250));
  notifyLocalListeners('notifications');

  onProgress?.({
    stage: 'done',
    message: `Đã giao thành công cho ${batchTotal} người!`,
    percent: 100,
  });

  return {
    batchId: batchId || createdAssignments[0].id,
    assignments: createdAssignments,
    sharedCount,
    failedShareEmails: Array.from(failedShareSet),
  };
}

export async function updateKpiAssignmentByAdmin(
  adminUser: User,
  existing: KpiAssignment,
  patch: {
    title: string;
    description: string;
    priority: KpiPriority;
    startDate: string;
    dueDate: string;
    linkUrl?: string;
    attachments: KpiAttachment[];
  }
): Promise<KpiAssignment> {
  const now = Date.now();
  const period = extractPeriodFromDate(patch.dueDate);
  const nextHistory: KpiHistoryLog[] = [
    ...(existing.history || []),
    {
      id: generateId('log'),
      action: 'updated',
      actorEmail: normalizeEmail(adminUser.email),
      actorName: adminUser.name || 'Hiệu trưởng',
      message: 'Cập nhật nội dung / thời hạn công việc.',
      timestamp: now,
    },
  ];
  const updated: KpiAssignment = {
    ...existing,
    title: patch.title.trim().slice(0, 512),
    description: patch.description.trim().slice(0, 8000),
    priority: patch.priority,
    startDate: patch.startDate.slice(0, 32),
    dueDate: patch.dueDate.slice(0, 32),
    linkUrl: patch.linkUrl ? (ensureHttpUrl(patch.linkUrl) || '').slice(0, 2048) : undefined,
    attachments: patch.attachments || [],
    history: sanitizeHistory(nextHistory),
    periodMonth: period.periodMonth,
    periodQuarter: period.periodQuarter,
    periodYear: period.periodYear,
    updatedAt: now,
  };

  assertFirebaseAuthReady(adminUser);

  const fsPayload = sanitizeFirestoreData({
    title: updated.title,
    description: updated.description,
    priority: updated.priority,
    startDate: updated.startDate,
    dueDate: updated.dueDate,
    linkUrl: updated.linkUrl || '',
    attachments: stripLargeDataUrls(updated.attachments),
    history: updated.history,
    periodMonth: updated.periodMonth,
    periodQuarter: updated.periodQuarter,
    periodYear: updated.periodYear,
    updatedAt: updated.updatedAt,
  });
  ensureFirestoreDocUnderLimit(fsPayload);

  try {
    await updateDoc(doc(db, 'kpi_assignments', existing.id), fsPayload);
  } catch (err) {
    throwFirestoreSyncError(err);
  }

  const localList = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(
    LOCAL_KEYS.assignments,
    localList.map((a) => (a.id === existing.id ? updated : a))
  );
  notifyLocalListeners('assignments');
  return updated;
}

export async function deleteKpiAssignment(adminUser: User, assignmentId: string): Promise<void> {
  assertFirebaseAuthReady(adminUser);
  try {
    await deleteDoc(doc(db, 'kpi_assignments', assignmentId));
  } catch (err) {
    throwFirestoreSyncError(err);
  }
  const localList = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(
    LOCAL_KEYS.assignments,
    localList.filter((a) => a.id !== assignmentId)
  );
  notifyLocalListeners('assignments');
}

export async function acceptKpiAssignment(
  user: User,
  assignment: KpiAssignment
): Promise<KpiAssignment> {
  const now = Date.now();
  const userEmail = normalizeEmail(user.email);
  const nextHistory: KpiHistoryLog[] = [
    ...(assignment.history || []),
    {
      id: generateId('log'),
      action: 'accepted',
      actorEmail: userEmail,
      actorName: user.name || assignment.assigneeName,
      message: 'Đã tiếp nhận công việc và bắt đầu thực hiện.',
      timestamp: now,
    },
  ];
  const updated: KpiAssignment = {
    ...assignment,
    status: 'accepted',
    acceptedAt: now,
    history: sanitizeHistory(nextHistory),
    updatedAt: now,
  };

  assertFirebaseAuthReady(user);

  const fsPayload = sanitizeFirestoreData({
    status: 'accepted',
    acceptedAt: now,
    history: updated.history,
    updatedAt: now,
  });
  try {
    await updateDoc(doc(db, 'kpi_assignments', assignment.id), fsPayload);
  } catch (err) {
    throwFirestoreSyncError(err);
  }

  const localList = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(
    LOCAL_KEYS.assignments,
    localList.map((a) => (a.id === assignment.id ? updated : a))
  );
  notifyLocalListeners('assignments');

  await createKpiNotification(user, {
    recipientEmail: normalizeEmail(assignment.adminEmail),
    assignmentId: assignment.id,
    assignmentTitle: assignment.title,
    type: 'user_accepted',
    message: `${assignment.assigneeName} đã tiếp nhận công việc "${assignment.title}".`,
    priority: assignment.priority,
    dueDate: assignment.dueDate,
  });

  return updated;
}

export async function submitKpiProgressReport(
  user: User,
  assignment: KpiAssignment,
  report: KpiProgressReport
): Promise<KpiAssignment> {
  const now = Date.now();
  const userEmail = normalizeEmail(user.email);
  const cleanReport = sanitizeReport({ ...report, submittedAt: now })!;
  const localFullReport: KpiProgressReport = {
    ...cleanReport,
    attachments: report.attachments || [],
  };

  const nextHistory: KpiHistoryLog[] = [
    ...(assignment.history || []),
    {
      id: generateId('log'),
      action: 'submitted',
      actorEmail: userEmail,
      actorName: user.name || assignment.assigneeName,
      message: `Nộp báo cáo tiến độ (${cleanReport.progressPercent}%): ${cleanReport.reportContent.slice(0, 260)}`,
      timestamp: now,
    },
  ];

  const updated: KpiAssignment = {
    ...assignment,
    status: 'submitted',
    latestReport: localFullReport,
    history: sanitizeHistory(nextHistory),
    updatedAt: now,
  };

  assertFirebaseAuthReady(user);

  const fsPayload = sanitizeFirestoreData({
    status: 'submitted',
    latestReport: cleanReport,
    history: updated.history,
    updatedAt: now,
  });
  ensureFirestoreDocUnderLimit(fsPayload);

  try {
    await updateDoc(doc(db, 'kpi_assignments', assignment.id), fsPayload);
  } catch (err) {
    throwFirestoreSyncError(err);
  }

  const localList = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(
    LOCAL_KEYS.assignments,
    localList.map((a) => (a.id === assignment.id ? updated : a))
  );
  notifyLocalListeners('assignments');

  await createKpiNotification(user, {
    recipientEmail: normalizeEmail(assignment.adminEmail),
    assignmentId: assignment.id,
    assignmentTitle: assignment.title,
    type: 'user_submitted',
    message: `Cán bộ ${assignment.assigneeName} vừa nộp báo cáo tiến độ (${cleanReport.progressPercent}%) công việc "${assignment.title}".`,
    priority: assignment.priority,
    dueDate: assignment.dueDate,
    attachmentCount: (report.attachments || []).length,
  });

  return updated;
}

export async function reviewKpiAssignment(
  adminUser: User,
  assignment: KpiAssignment,
  decision: {
    decision: 'approved' | 'rejected';
    rejectionReason?: string;
    adminNote?: string;
    kpiScore?: number;
  }
): Promise<KpiAssignment> {
  if (decision.decision === 'rejected' && !decision.rejectionReason?.trim()) {
    throw new Error('Vui lòng nhập rõ lý do / nội dung từ chối trước khi gửi phản hồi.');
  }

  const now = Date.now();
  const adminEmail = normalizeEmail(adminUser.email);
  const adminName = adminUser.name || 'Hiệu trưởng';
  const nextRejectionCount =
    decision.decision === 'rejected'
      ? (assignment.rejectionCount || 0) + 1
      : assignment.rejectionCount || 0;

  const scoreValue =
    decision.decision === 'approved'
      ? Math.max(0, Math.min(100, Math.round(decision.kpiScore ?? suggestKpiScore(assignment))))
      : undefined;

  const reviewObj = sanitizeReview({
    decision: decision.decision,
    rejectionReason: decision.rejectionReason?.trim(),
    adminNote: decision.adminNote?.trim(),
    kpiScore: scoreValue,
    reviewedByEmail: adminEmail,
    reviewedByName: adminName,
    reviewedAt: now,
  })!;

  const historyMessage =
    decision.decision === 'approved'
      ? `Chấp nhận kết quả (${scoreValue} điểm KPI)${decision.adminNote?.trim() ? ` — Nhận xét: ${decision.adminNote.trim()}` : '.'}`
      : `Từ chối & yêu cầu làm lại (lần ${nextRejectionCount}) — Lý do: ${decision.rejectionReason?.trim()}`;

  const nextHistory: KpiHistoryLog[] = [
    ...(assignment.history || []),
    {
      id: generateId('log'),
      action: decision.decision,
      actorEmail: adminEmail,
      actorName: adminName,
      message: historyMessage,
      timestamp: now,
    },
  ];

  const updated: KpiAssignment = {
    ...assignment,
    status: decision.decision,
    latestReview: reviewObj,
    rejectionCount: nextRejectionCount,
    history: sanitizeHistory(nextHistory),
    updatedAt: now,
  };

  assertFirebaseAuthReady(adminUser);

  const fsPayload = sanitizeFirestoreData({
    status: updated.status,
    latestReview: updated.latestReview,
    rejectionCount: updated.rejectionCount,
    history: updated.history,
    updatedAt: now,
  });
  try {
    await updateDoc(doc(db, 'kpi_assignments', assignment.id), fsPayload);
  } catch (err) {
    throwFirestoreSyncError(err);
  }

  const localList = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  safeLocalSave(
    LOCAL_KEYS.assignments,
    localList.map((a) => (a.id === assignment.id ? updated : a))
  );
  notifyLocalListeners('assignments');

  await createKpiNotification(adminUser, {
    recipientEmail: normalizeEmail(assignment.assigneeEmail),
    assignmentId: assignment.id,
    assignmentTitle: assignment.title,
    type: decision.decision === 'approved' ? 'admin_approved' : 'admin_rejected',
    message:
      decision.decision === 'approved'
        ? `Hiệu trưởng đã chấp nhận kết quả công việc "${assignment.title}" (${scoreValue}/100 điểm KPI).`
        : `Hiệu trưởng đã từ chối kết quả công việc "${assignment.title}" và yêu cầu làm lại.`,
    rejectionReason: decision.decision === 'rejected' ? decision.rejectionReason?.trim() : undefined,
    kpiScore: scoreValue,
    priority: assignment.priority,
    dueDate: assignment.dueDate,
  });

  return updated;
}

export function subscribeKpiAssignments(
  user: User,
  isAdmin: boolean,
  onData: (assignments: KpiAssignment[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(user.email);
  const isSysAdmin = isSystemAdminEmail(cleanEmail);

  const sortAssignments = (list: KpiAssignment[]) =>
    [...list].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

  const filterForRole = (list: KpiAssignment[]) => {
    if (isSysAdmin) return list;
    if (isAdmin) {
      return list.filter(
        (x) =>
          normalizeEmail(x.adminEmail) === cleanEmail ||
          normalizeEmail(x.tenantAdminEmail) === cleanEmail
      );
    }
    return list.filter((x) => normalizeEmail(x.assigneeEmail) === cleanEmail);
  };

  if (canSyncKpiWithFirestore(user)) {
    const colRef = collection(db, 'kpi_assignments');
    const q = isSysAdmin
      ? query(colRef, limit(200))
      : isAdmin
      ? query(colRef, where('adminEmail', '==', cleanEmail), limit(200))
      : query(colRef, where('assigneeEmail', '==', cleanEmail), limit(200));

    return onSnapshot(
      q,
      (snap) => {
        const remote: KpiAssignment[] = [];
        snap.forEach((d) => remote.push(d.data() as KpiAssignment));
        const local = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
        const merged = mergeLocalAttachmentDataUrls(remote, local);
        const sorted = sortAssignments(filterForRole(merged));
        if (isSysAdmin) {
          safeLocalSave(LOCAL_KEYS.assignments, sorted);
        } else {
          const others = local.filter((x) =>
            isAdmin
              ? normalizeEmail(x.adminEmail) !== cleanEmail && normalizeEmail(x.tenantAdminEmail) !== cleanEmail
              : normalizeEmail(x.assigneeEmail) !== cleanEmail
          );
          safeLocalSave(LOCAL_KEYS.assignments, sortAssignments([...sorted, ...others]));
        }
        onData(sorted);
      },
      (err) => {
        console.warn('Lỗi đồng bộ công việc KPI:', err);
        onError?.(err);
      }
    );
  }

  onData([]);
  return () => {};
}

// ==================== NOTIFICATIONS ====================

export async function createKpiNotification(
  sender: User,
  input: Omit<KpiNotification, 'id' | 'senderEmail' | 'senderName' | 'isRead' | 'createdAt'>
): Promise<KpiNotification> {
  const now = Date.now();
  const notif: KpiNotification = {
    id: generateId('ntf'),
    recipientEmail: normalizeEmail(input.recipientEmail),
    senderEmail: normalizeEmail(sender.email),
    senderName: (sender.name || 'MY WORK').slice(0, 200),
    tenantAdminEmail: input.tenantAdminEmail ? normalizeEmail(input.tenantAdminEmail) : undefined,
    assignmentId: input.assignmentId,
    assignmentTitle: String(input.assignmentTitle || '').slice(0, 512),
    batchId: input.batchId || undefined,
    type: input.type,
    message: String(input.message || '').slice(0, 1000),
    priority: input.priority,
    dueDate: input.dueDate?.slice(0, 32),
    attachmentCount:
      typeof input.attachmentCount === 'number' ? Math.max(0, Math.round(input.attachmentCount)) : undefined,
    rejectionReason: input.rejectionReason ? String(input.rejectionReason).slice(0, 2000) : undefined,
    kpiScore:
      typeof input.kpiScore === 'number' ? Math.max(0, Math.min(100, Math.round(input.kpiScore))) : undefined,
    isRead: false,
    createdAt: now,
  };

  const localList = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
  safeLocalSave(LOCAL_KEYS.notifications, [notif, ...localList].slice(0, 200));
  notifyLocalListeners('notifications');

  if (canSyncKpiWithFirestore(sender)) {
    try {
      await setDoc(doc(db, 'kpi_notifications', notif.id), sanitizeFirestoreData(notif));
    } catch (err) {
      // Do not crash primary workflow if notification creation fails
      console.warn('Không thể ghi thông báo KPI lên Firestore:', err);
    }
  }
  return notif;
}

export async function markKpiNotificationRead(user: User, notificationId: string): Promise<void> {
  const localList = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
  safeLocalSave(
    LOCAL_KEYS.notifications,
    localList.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n))
  );
  notifyLocalListeners('notifications');

  if (canSyncKpiWithFirestore(user)) {
    try {
      await updateDoc(doc(db, 'kpi_notifications', notificationId), { isRead: true });
    } catch (err) {
      console.warn('Không thể cập nhật trạng thái đã đọc thông báo:', err);
    }
  }
}

export async function markAllKpiNotificationsRead(
  user: User,
  notifications: KpiNotification[]
): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;

  const ids = new Set(unread.map((n) => n.id));
  const localList = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
  safeLocalSave(
    LOCAL_KEYS.notifications,
    localList.map((n) => (ids.has(n.id) ? { ...n, isRead: true } : n))
  );
  notifyLocalListeners('notifications');

  if (canSyncKpiWithFirestore(user)) {
    await Promise.allSettled(
      unread.map((n) => updateDoc(doc(db, 'kpi_notifications', n.id), { isRead: true }))
    );
  }
}

export async function deleteKpiNotification(user: User, notificationId: string): Promise<void> {
  const localList = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
  safeLocalSave(
    LOCAL_KEYS.notifications,
    localList.filter((n) => n.id !== notificationId)
  );
  notifyLocalListeners('notifications');

  if (canSyncKpiWithFirestore(user)) {
    try {
      await deleteDoc(doc(db, 'kpi_notifications', notificationId));
    } catch (err) {
      console.warn('Không thể xóa thông báo KPI:', err);
    }
  }
}

export function subscribeKpiNotifications(
  user: User,
  onData: (notifications: KpiNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(user.email);
  if (!cleanEmail) {
    onData([]);
    return () => {};
  }

  const sortFn = (list: KpiNotification[]) =>
    [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (canSyncKpiWithFirestore(user)) {
    const q = query(
      collection(db, 'kpi_notifications'),
      where('recipientEmail', '==', cleanEmail),
      limit(100)
    );
    return onSnapshot(
      q,
      (snap) => {
        const list: KpiNotification[] = [];
        snap.forEach((d) => list.push(d.data() as KpiNotification));
        const sorted = sortFn(list);
        const local = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
        const others = local.filter((n) => normalizeEmail(n.recipientEmail) !== cleanEmail);
        safeLocalSave(LOCAL_KEYS.notifications, sortFn([...sorted, ...others]).slice(0, 200));
        onData(sorted);
      },
      (err) => {
        console.warn('[KPI Sync Warning] notifications:', err);
        onError?.(err);
      }
    );
  }

  onData([]);
  return () => {};
}

// ==================== ATTACHMENT DOWNLOAD / PREVIEW ====================

export function openSafeExternalLink(url?: string): void {
  const safe = ensureHttpUrl(url);
  if (!safe) return;
  if (window.electronAPI?.window?.openExternal) {
    void window.electronAPI.window.openExternal(safe);
    return;
  }
  const a = document.createElement('a');
  a.href = safe;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function previewKpiAttachment(att: KpiAttachment): void {
  if (att.webViewLink && /^https?:\/\//i.test(att.webViewLink)) {
    openSafeExternalLink(att.webViewLink);
    return;
  }
  if (att.dataUrl && att.dataUrl.startsWith('data:')) {
    downloadKpiAttachment(att);
  }
}

export function downloadKpiAttachment(att: KpiAttachment): void {
  if (att.dataUrl && att.dataUrl.startsWith('data:')) {
    const a = document.createElement('a');
    a.href = att.dataUrl;
    a.download = att.name || 'tep-dinh-kem';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }
  const directDownload =
    att.webContentLink ||
    (att.driveFileId && !att.driveFileId.startsWith('local_')
      ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(att.driveFileId)}`
      : att.webViewLink);

  if (directDownload && /^https?:\/\//i.test(directDownload)) {
    openSafeExternalLink(directDownload);
  }
}

export async function checkIfAnyKpiAccountExists(user: User): Promise<boolean> {
  if (!canSyncKpiWithFirestore(user)) {
    const local = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
    return local.length > 0;
  }
  try {
    const snap = await getDocs(query(collection(db, 'kpi_accounts'), limit(1)));
    return !snap.empty;
  } catch {
    // Non-admin receives permission-denied on list, which indicates collection is secured/initialized
    return true;
  }
}

// ==================== SYSTEM ADMIN: REVOKED & IRREVERSIBLE PURGE ====================

export async function checkIfEmailRevoked(
  user: User,
  email: string
): Promise<RevokedAccountRecord | null> {
  const cleanEmail = normalizeEmail(email);
  if (!isValidGmailAddress(cleanEmail)) return null;

  if (canSyncKpiWithFirestore(user)) {
    try {
      const snap = await getDoc(doc(db, 'revoked_admins', cleanEmail));
      if (snap.exists()) {
        return snap.data() as RevokedAccountRecord;
      }
      return null;
    } catch {
      // Fallback to local cache check only when offline / permission denied
    }
  }
  const local = safeLocalRead<RevokedAccountRecord[]>(LOCAL_KEYS.revokedAdmins, []);
  return local.find((r) => normalizeEmail(r.email) === cleanEmail) || null;
}

export function subscribeRevokedAccount(
  user: User,
  email: string,
  onRevoked: (record: RevokedAccountRecord) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(email);
  if (!isValidGmailAddress(cleanEmail)) return () => {};

  if (canSyncKpiWithFirestore(user)) {
    return onSnapshot(
      doc(db, 'revoked_admins', cleanEmail),
      (snap) => {
        if (snap.exists()) {
          onRevoked(snap.data() as RevokedAccountRecord);
        }
      },
      () => {
        // Ignore transient permission errors
      }
    );
  }
  const emitLocal = () => {
    const local = safeLocalRead<RevokedAccountRecord[]>(LOCAL_KEYS.revokedAdmins, []);
    const found = local.find((r) => normalizeEmail(r.email) === cleanEmail);
    if (found) onRevoked(found);
  };
  emitLocal();
  listeners.revokedAdmins.add(emitLocal);
  return () => {
    listeners.revokedAdmins.delete(emitLocal);
  };
}

export function subscribeRevokedAdmins(
  user: User,
  onData: (records: RevokedAccountRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const sortFn = (list: RevokedAccountRecord[]) =>
    [...list].sort((a, b) => (b.revokedAt || 0) - (a.revokedAt || 0));

  if (canSyncKpiWithFirestore(user) && isSystemAdminEmail(user.email)) {
    const q = query(collection(db, 'revoked_admins'), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        const list: RevokedAccountRecord[] = [];
        snap.forEach((d) => list.push(d.data() as RevokedAccountRecord));
        const sorted = sortFn(list);
        safeLocalSave(LOCAL_KEYS.revokedAdmins, sorted);
        onData(sorted);
      },
      (err) => {
        console.warn('[KPI Sync Warning] revoked_admins:', err);
        onError?.(err);
        onData(sortFn(safeLocalRead<RevokedAccountRecord[]>(LOCAL_KEYS.revokedAdmins, [])));
      }
    );
  }

  const emitLocal = () => {
    onData(sortFn(safeLocalRead<RevokedAccountRecord[]>(LOCAL_KEYS.revokedAdmins, [])));
  };
  emitLocal();
  listeners.revokedAdmins.add(emitLocal);
  return () => {
    listeners.revokedAdmins.delete(emitLocal);
  };
}

export function toAdminManagedAccount(acc: KpiAccount): AdminManagedAccount {
  return {
    id: acc.id,
    email: acc.email,
    fullName: acc.fullName,
    schoolName: acc.schoolName || acc.department || 'Chưa cập nhật đơn vị',
    phone: acc.phone,
    position: acc.position || 'Hiệu trưởng',
    department: acc.department,
    role: 'admin',
    status: 'active',
    userUid: acc.userUid,
    createdBySystemAdmin: acc.createdByEmail,
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
    lastLoginAt: acc.lastLoginAt,
  };
}

export async function createOrUpdateAdminBySystemAdmin(
  sysAdmin: User,
  input: {
    email: string;
    fullName: string;
    schoolName: string;
    phone?: string;
    position?: string;
    department?: string;
  },
  isNew: boolean
): Promise<KpiAccount> {
  if (!isSystemAdminEmail(sysAdmin.email)) {
    throw new Error('Chỉ Chủ sở hữu / Admin hệ thống mới có quyền cấp hoặc chỉnh sửa tài khoản Hiệu trưởng.');
  }
  const cleanEmail = normalizeEmail(input.email);
  if (!isValidGmailAddress(cleanEmail)) {
    throw new Error('Địa chỉ Gmail không hợp lệ.');
  }
  if (isNew && isSystemAdminEmail(cleanEmail)) {
    throw new Error(
      `Không thể thêm trùng tài khoản Chủ sở hữu hệ thống (${cleanEmail}). Tài khoản này đã có toàn quyền tối cao.`
    );
  }
  if (!input.fullName.trim()) {
    throw new Error('Vui lòng nhập Họ tên Hiệu trưởng.');
  }
  if (!input.schoolName.trim()) {
    throw new Error('Vui lòng nhập Tên nhà trường / đơn vị.');
  }

  // If System Admin explicitly re-provisions a previously revoked Gmail, remove it from revoked_admins first
  if (isNew) {
    const localRevoked = safeLocalRead<RevokedAccountRecord[]>(LOCAL_KEYS.revokedAdmins, []);
    if (localRevoked.some((r) => normalizeEmail(r.email) === cleanEmail)) {
      safeLocalSave(
        LOCAL_KEYS.revokedAdmins,
        localRevoked.filter((r) => normalizeEmail(r.email) !== cleanEmail)
      );
      notifyLocalListeners('revokedAdmins');
    }
    if (canSyncKpiWithFirestore(sysAdmin)) {
      try {
        await deleteDoc(doc(db, 'revoked_admins', cleanEmail));
      } catch {
        // ignore if doc doesn't exist
      }
    }
  }

  return saveKpiAccount(
    sysAdmin,
    {
      email: cleanEmail,
      fullName: input.fullName.trim(),
      schoolName: input.schoolName.trim(),
      phone: input.phone?.trim() || undefined,
      position: input.position?.trim() || 'Hiệu trưởng',
      department: input.department?.trim() || input.schoolName.trim(),
      role: 'admin',
      isActive: true,
      tenantAdminEmail: cleanEmail,
    },
    isNew
  );
}

/**
 * Irreversible Hard-Delete Purge:
 * When System Admin locks or deletes a Principal (Admin) account:
 * 1) Writes `revoked_admins/{targetAdminEmail}` immediately to block login in real time.
 * 2) Chunked writeBatch (400 docs/batch) permanently deletes ALL data across:
 *    - kpi_accounts (Admin + managed Users)
 *    - kpi_assignments
 *    - kpi_notifications
 *    - tasks (matching userEmail or userId == adminUid)
 *    - official_documents (matching userEmail or userId == adminUid)
 *    - user_activities (matching userEmail or userId == adminUid)
 * 3) Updates `revoked_admins/{targetAdminEmail}.purgedSummary` with exact deletion counts.
 */
export async function purgeAndRevokeAdminAccount(
  sysAdmin: User,
  targetAdminEmail: string,
  action: 'locked' | 'deleted',
  reason?: string,
  onProgress?: (msg: string) => void
): Promise<RevokedAccountRecord> {
  if (!isSystemAdminEmail(sysAdmin.email)) {
    throw new Error('Chỉ Chủ sở hữu / Admin hệ thống mới có quyền khóa hoặc xóa vĩnh viễn tài khoản Admin.');
  }

  const cleanTarget = normalizeEmail(targetAdminEmail);
  if (!isValidGmailAddress(cleanTarget)) {
    throw new Error('Email Admin cần xử lý không hợp lệ.');
  }
  if (isSystemAdminEmail(cleanTarget)) {
    throw new Error('Không thể tự khóa hoặc xóa tài khoản Chủ sở hữu hệ thống.');
  }

  const now = Date.now();
  const purgedSummary = {
    deletedUsers: 0,
    deletedAssignments: 0,
    deletedNotifications: 0,
    deletedPersonalTasks: 0,
    deletedOfficialDocs: 0,
    deletedActivities: 0,
  };

  let targetFullName = '';
  let targetSchoolName = '';
  let targetAdminUid = '';

  const localAccounts = safeLocalRead<KpiAccount[]>(LOCAL_KEYS.accounts, []);
  const localAdmin = localAccounts.find((a) => normalizeEmail(a.email) === cleanTarget);
  if (localAdmin) {
    targetFullName = localAdmin.fullName;
    targetSchoolName = localAdmin.schoolName || localAdmin.department || '';
    targetAdminUid = localAdmin.userUid || '';
  }

  const initialRecord: RevokedAccountRecord = {
    id: cleanTarget,
    email: cleanTarget,
    fullName: targetFullName || cleanTarget,
    schoolName: targetSchoolName || undefined,
    action,
    revokedBySystemAdmin: normalizeEmail(sysAdmin.email),
    reason: reason?.trim().slice(0, 500) || (action === 'locked' ? 'Bị khóa vĩnh viễn bởi Admin hệ thống' : 'Bị xóa vĩnh viễn bởi Admin hệ thống'),
    revokedAt: now,
    purgedSummary,
  };

  if (canSyncKpiWithFirestore(sysAdmin)) {
    onProgress?.('Đang thu hồi quyền đăng nhập tức thì...');
    try {
      const adminSnap = await getDoc(doc(db, 'kpi_accounts', cleanTarget));
      if (adminSnap.exists()) {
        const d = adminSnap.data() as KpiAccount;
        targetFullName = d.fullName || targetFullName;
        targetSchoolName = d.schoolName || d.department || targetSchoolName;
        targetAdminUid = d.userUid || targetAdminUid;
        initialRecord.fullName = targetFullName || cleanTarget;
        initialRecord.schoolName = targetSchoolName || undefined;
      }
    } catch {
      // proceed with revocation
    }

    // Step 1: Write revoked_admins immediately so online clients self-wipe & sign out
    try {
      await setDoc(doc(db, 'revoked_admins', cleanTarget), sanitizeFirestoreData(initialRecord));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `revoked_admins/${cleanTarget}`);
    }

    // Helper: Collect unique DocumentReferences from multiple queries safely
    const collectDocs = async (
      colName: string,
      queries: Array<{ field: string; value: string }>
    ): Promise<DocumentReference[]> => {
      const seen = new Map<string, DocumentReference>();
      for (const qSpec of queries) {
        if (!qSpec.value) continue;
        try {
          const snap = await getDocs(
            query(collection(db, colName), where(qSpec.field, '==', qSpec.value), limit(500))
          );
          snap.forEach((docSnap) => {
            seen.set(docSnap.ref.path, docSnap.ref);
          });
        } catch (err) {
          console.warn(`Không thể truy vấn ${colName} (${qSpec.field}):`, err);
        }
      }
      return Array.from(seen.values());
    };

    const deleteRefsInChunks = async (refs: DocumentReference[]): Promise<number> => {
      if (refs.length === 0) return 0;
      let count = 0;
      const CHUNK = 400;
      for (let i = 0; i < refs.length; i += CHUNK) {
        const slice = refs.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        slice.forEach((ref) => batch.delete(ref));
        await batch.commit();
        count += slice.length;
      }
      return count;
    };

    // Step 2: kpi_accounts (Admin + managed users)
    onProgress?.('Đang xóa vĩnh viễn tài khoản Hiệu trưởng & nhân sự thuộc quyền...');
    const accountRefs = await collectDocs('kpi_accounts', [
      { field: 'tenantAdminEmail', value: cleanTarget },
      { field: 'createdByEmail', value: cleanTarget },
    ]);
    const adminRef = doc(db, 'kpi_accounts', cleanTarget);
    const allAccountRefsMap = new Map<string, DocumentReference>();
    allAccountRefsMap.set(adminRef.path, adminRef);
    const managedUserEmails: string[] = [];
    for (const ref of accountRefs) {
      allAccountRefsMap.set(ref.path, ref);
      const id = ref.id.toLowerCase();
      if (id !== cleanTarget && isValidGmailAddress(id)) {
        managedUserEmails.push(id);
      }
    }
    const deletedAccCount = await deleteRefsInChunks(Array.from(allAccountRefsMap.values()));
    purgedSummary.deletedUsers = Math.max(0, deletedAccCount - (localAdmin || accountRefs.some((r) => r.id === cleanTarget) ? 1 : 0));

    // Step 3: kpi_assignments
    onProgress?.('Đang xóa sạch toàn bộ công việc giao & báo cáo KPI...');
    const assignRefs = await collectDocs('kpi_assignments', [
      { field: 'adminEmail', value: cleanTarget },
      { field: 'tenantAdminEmail', value: cleanTarget },
    ]);
    purgedSummary.deletedAssignments = await deleteRefsInChunks(assignRefs);

    // Step 4: kpi_notifications
    onProgress?.('Đang xóa sạch toàn bộ thông báo pop-up KPI...');
    const notifQueries: Array<{ field: string; value: string }> = [
      { field: 'tenantAdminEmail', value: cleanTarget },
      { field: 'senderEmail', value: cleanTarget },
      { field: 'recipientEmail', value: cleanTarget },
    ];
    for (const uEmail of managedUserEmails.slice(0, 40)) {
      notifQueries.push({ field: 'recipientEmail', value: uEmail });
      notifQueries.push({ field: 'senderEmail', value: uEmail });
    }
    const notifRefs = await collectDocs('kpi_notifications', notifQueries);
    purgedSummary.deletedNotifications = await deleteRefsInChunks(notifRefs);

    // Step 5: Personal tasks, official_documents, user_activities of Admin
    onProgress?.('Đang xóa sạch công việc cá nhân, văn bản & nhật ký của tài khoản...');
    const personalQueries: Array<{ field: string; value: string }> = [
      { field: 'userEmail', value: cleanTarget },
    ];
    if (targetAdminUid) {
      personalQueries.push({ field: 'userId', value: targetAdminUid });
    }
    const taskRefs = await collectDocs('tasks', personalQueries);
    purgedSummary.deletedPersonalTasks = await deleteRefsInChunks(taskRefs);

    const docRefs = await collectDocs('official_documents', personalQueries);
    purgedSummary.deletedOfficialDocs = await deleteRefsInChunks(docRefs);

    const actRefs = await collectDocs('user_activities', personalQueries);
    purgedSummary.deletedActivities = await deleteRefsInChunks(actRefs);

    // Step 6: Update final purged summary counts
    initialRecord.purgedSummary = purgedSummary;
    try {
      await setDoc(doc(db, 'revoked_admins', cleanTarget), sanitizeFirestoreData(initialRecord));
    } catch {
      // summary update failure must not undo completed purge
    }
  }

  // Local mirror cleanup
  const keptAccounts = localAccounts.filter(
    (a) =>
      normalizeEmail(a.email) !== cleanTarget &&
      normalizeEmail(a.tenantAdminEmail) !== cleanTarget &&
      normalizeEmail(a.createdByEmail) !== cleanTarget
  );
  if (!canSyncKpiWithFirestore(sysAdmin)) {
    purgedSummary.deletedUsers = Math.max(0, localAccounts.length - keptAccounts.length - (localAdmin ? 1 : 0));
  }
  safeLocalSave(LOCAL_KEYS.accounts, keptAccounts);

  const localAssignments = safeLocalRead<KpiAssignment[]>(LOCAL_KEYS.assignments, []);
  const keptAssignments = localAssignments.filter(
    (a) =>
      normalizeEmail(a.adminEmail) !== cleanTarget &&
      normalizeEmail(a.tenantAdminEmail) !== cleanTarget
  );
  if (!canSyncKpiWithFirestore(sysAdmin)) {
    purgedSummary.deletedAssignments = localAssignments.length - keptAssignments.length;
  }
  safeLocalSave(LOCAL_KEYS.assignments, keptAssignments);

  const localNotifs = safeLocalRead<KpiNotification[]>(LOCAL_KEYS.notifications, []);
  const keptNotifs = localNotifs.filter(
    (n) =>
      normalizeEmail(n.tenantAdminEmail) !== cleanTarget &&
      normalizeEmail(n.senderEmail) !== cleanTarget &&
      normalizeEmail(n.recipientEmail) !== cleanTarget
  );
  if (!canSyncKpiWithFirestore(sysAdmin)) {
    purgedSummary.deletedNotifications = localNotifs.length - keptNotifs.length;
  }
  safeLocalSave(LOCAL_KEYS.notifications, keptNotifs);

  if (targetAdminUid) {
    try {
      localStorage.removeItem(`v_assistant_tasks_${targetAdminUid}`);
      localStorage.removeItem(`v_assistant_official_docs_${targetAdminUid}`);
      localStorage.removeItem(`v_assistant_activities_${targetAdminUid}`);
    } catch {
      // ignore
    }
  }

  const finalRecord: RevokedAccountRecord = {
    ...initialRecord,
    purgedSummary,
  };
  const existingRevoked = safeLocalRead<RevokedAccountRecord[]>(LOCAL_KEYS.revokedAdmins, []);
  safeLocalSave(LOCAL_KEYS.revokedAdmins, [
    finalRecord,
    ...existingRevoked.filter((r) => normalizeEmail(r.email) !== cleanTarget),
  ]);

  notifyLocalListeners('accounts');
  notifyLocalListeners('assignments');
  notifyLocalListeners('notifications');
  notifyLocalListeners('revokedAdmins');
  onProgress?.('Hoàn tất khóa/xóa vĩnh viễn và làm sạch toàn bộ dữ liệu.');

  return finalRecord;
}
