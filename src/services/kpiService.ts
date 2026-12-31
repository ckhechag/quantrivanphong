import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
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
  KpiNotificationType,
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
  ensureFirebaseAuthReady,
  sanitizeFirestoreData,
  getFirebaseProjectId,
  getFirebaseDatabaseId,
} from './firebaseService';
import { generateId, getVietnamDateParts, parseDateFlexible, ensureHttpUrl } from '../utils/dateUtils';
import { User } from '../types';
import { driveService } from './driveService';
import {
  PRIMARY_SYSTEM_ADMIN_EMAIL,
  getSeedPrincipalEmails,
  getSystemAdminEmails,
  isSeedPrincipalEmail,
  isSystemAdminEmail,
  isValidEmailFormat,
  normalizeEmail,
} from '../config/systemAdmin';

export {
  PRIMARY_SYSTEM_ADMIN_EMAIL,
  getSeedPrincipalEmails,
  getSystemAdminEmails,
  isSeedPrincipalEmail,
  isSystemAdminEmail,
  normalizeEmail,
  ensureFirebaseAuthReady,
};

export const KPI_COLLECTIONS = {
  revokedAdmins: 'revoked_admins',
  accounts: 'kpi_accounts',
  assignments: 'kpi_assignments',
  notifications: 'kpi_notifications',
} as const;

export interface KpiDiagnosticError {
  path: string;
  operation: string;
  code: string;
  message: string;
  timestamp: number;
}

let lastDiagnosticError: KpiDiagnosticError | null = null;
const diagnosticListeners = new Set<(err: KpiDiagnosticError | null) => void>();

export function getLastKpiDiagnosticError(): KpiDiagnosticError | null {
  return lastDiagnosticError;
}

export function subscribeLastKpiDiagnosticError(
  listener: (err: KpiDiagnosticError | null) => void
): () => void {
  diagnosticListeners.add(listener);
  return () => {
    diagnosticListeners.delete(listener);
  };
}

function mapOperationLabelVi(operation: string, path: string): string {
  const cleanTable = (path || '').split('?')[0].split('/')[0] || 'Firestore';
  const opLower = (operation || '').toLowerCase();
  if (opLower.includes('delete')) return `xóa ${cleanTable}`;
  if (opLower.includes('set') || opLower.includes('create') || opLower.includes('batch')) return `ghi ${cleanTable}`;
  if (opLower.includes('update')) return `cập nhật ${cleanTable}`;
  return `đọc ${cleanTable}`;
}

export function getAuthEmailDiagnosticLabel(): string {
  return auth.currentUser?.email || '(chưa có phiên Firebase Auth)';
}

export function recordKpiDiagnosticError(
  path: string,
  operation: string,
  err: unknown
): KpiDiagnosticError {
  const formatted = formatFirestoreSyncError(err, operation, path);
  const entry: KpiDiagnosticError = {
    path,
    operation,
    code: formatted.code,
    message: err instanceof Error ? err.message : String(err || formatted.message),
    timestamp: Date.now(),
  };
  lastDiagnosticError = entry;
  diagnosticListeners.forEach((fn) => fn(entry));
  logKpiPermissionDiagnostic('firestore-error', { ...entry }, 'error');
  return entry;
}

export function clearKpiDiagnosticError(): void {
  lastDiagnosticError = null;
  diagnosticListeners.forEach((fn) => fn(null));
}

export const FIRESTORE_RULES_PUBLISH_WARNING =
  'Firestore từ chối ghi/đọc (permission-denied). Dữ liệu CHƯA được lưu lên đám mây. Vui lòng nhấn "Sao chép Firestore Rules chuẩn", mở Firebase Firestore Rules và nhấn Publish.';

export interface FormattedFirestoreError {
  code: string;
  message: string;
  operationLabel?: string;
  authEmailLabel?: string;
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

export function formatFirestoreSyncError(
  err: unknown,
  operation?: string,
  path?: string
): FormattedFirestoreError {
  const code = extractFirestoreErrorCode(err);
  const authEmailLabel = getAuthEmailDiagnosticLabel();
  const effectivePath = path || lastDiagnosticError?.path || 'kpi_accounts';
  const effectiveOp = operation || lastDiagnosticError?.operation || 'get';
  const operationLabel = mapOperationLabelVi(effectiveOp, effectivePath);

  if (code === 'permission-denied') {
    return {
      code,
      operationLabel,
      authEmailLabel,
      message: `Firestore từ chối (permission-denied) · Thao tác: ${operationLabel} · Email Firebase Auth: ${authEmailLabel}. Hãy nhấn "Sao chép Firestore Rules chuẩn" → "Mở Firebase Firestore Rules ↗" → Publish.`,
    };
  }
  if (code === 'unauthenticated') {
    return {
      code,
      operationLabel,
      authEmailLabel,
      message: `Chưa có phiên xác thực Firebase Auth (unauthenticated) · Email Firebase Auth: ${authEmailLabel}. Vui lòng đăng xuất và đăng nhập lại bằng Google.`,
    };
  }
  if (code === 'unavailable') {
    return {
      code,
      operationLabel,
      authEmailLabel,
      message:
        'Không thể kết nối máy chủ Firestore (unavailable). Dữ liệu CHƯA được lưu lên đám mây — vui lòng kiểm tra mạng và thử lại.',
    };
  }
  const rawMsg = err instanceof Error ? err.message : String(err || 'Lỗi không xác định');
  return {
    code,
    operationLabel,
    authEmailLabel,
    message: `Lỗi đồng bộ Firestore (${code}) · Thao tác: ${operationLabel}: ${rawMsg}`,
  };
}

function throwFirestoreSyncError(err: unknown, operation?: string, path?: string): never {
  const formatted = formatFirestoreSyncError(err, operation, path);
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
        `Chưa có phiên xác thực Firebase Auth (unauthenticated) · Email Firebase Auth: ${getAuthEmailDiagnosticLabel()}. Vui lòng đăng nhập lại bằng Google để đồng bộ dữ liệu.`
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
    projectId: getFirebaseProjectId() || null,
    databaseId: getFirebaseDatabaseId() || null,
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

const LOCAL_KEYS = {
  accounts: 'mywork_kpi_accounts_v2',
  assignments: 'mywork_kpi_assignments_v2',
  notifications: 'mywork_kpi_notifications_v2',
};

export function isValidGmailAddress(email: string): boolean {
  return isValidEmailFormat(email);
}

/**
 * Resolve effective 3-tier role strictly from email + Firestore record:
 * 1) ckhechag@gmail.com -> ALWAYS system_admin (manages ONLY kpi_principals)
 * 2) Active kpi_principals/{email} -> admin (Principal)
 * 3) Active kpi_staff/{email} -> user (Staff)
 * 4) Otherwise -> null (Guest)
 */
export function resolveSystemRole(
  email?: string | null,
  account?: KpiAccount | null
): SystemRole | null {
  const clean = normalizeEmail(email);
  if (!clean) return null;
  if (isSystemAdminEmail(clean)) return 'system_admin';
  if (account && isAccountActive(account)) {
    return account.role === 'admin' ? 'admin' : 'user';
  }
  return null;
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
  return `kpi_cache_v2_${normalizeEmail(email)}`;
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

export function forceWipeLocalUserData(_email?: string | null, uid?: string | null): void {
  const cleanUid = (uid || '').trim();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith('mywork_kpi_') ||
        k.startsWith('kpi_cache_') ||
        (cleanUid && k.startsWith('v_assistant_') && k.includes(cleanUid))
      ) {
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
  } catch {
    // ignore
  }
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

export function normalizeTaskStatusToUi(raw?: unknown): KpiAssignmentStatus {
  const s = String(raw || '').toLowerCase();
  if (s === 'in_progress' || s === 'accepted') return 'accepted';
  if (s === 'submitted') return 'submitted';
  if (s === 'rejected') return 'rejected';
  if (s === 'approved') return 'approved';
  return 'assigned';
}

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
          : typeof a.kpiScore === 'number'
          ? a.kpiScore
          : suggestKpiScore(a);
      weightedSum += score * weight;
      weightTotal += weight;
    }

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

const MAX_INLINE_DATAURL_CHARS = 630_000;
const MAX_FIRESTORE_DOC_BYTES = 900_000;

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
    reportNote: report.reportNote ? String(report.reportNote).slice(0, 4000) : undefined,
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

function toTimestampMs(val: unknown, fallback = Date.now()): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'string') {
    const t = Date.parse(val);
    if (!Number.isNaN(t)) return t;
  }
  return fallback;
}

// ==================== MAPPERS ====================

export function mapKpiAccountDoc(rawId: string, rawData: Record<string, unknown>): KpiAccount {
  const cleanEmail = normalizeEmail(String(rawData.email || rawId));
  const role: KpiRole = rawData.role === 'admin' ? 'admin' : 'user';
  const isActive =
    typeof rawData.isActive === 'boolean'
      ? rawData.isActive
      : typeof rawData.active === 'boolean'
      ? rawData.active
      : rawData.status === 'active'
      ? true
      : rawData.status === 'inactive'
      ? false
      : true;
  const tenantAdminEmail = normalizeEmail(
    String(
      rawData.tenantAdminEmail ||
        rawData.adminEmail ||
        rawData.principalEmail ||
        (role === 'admin' ? cleanEmail : '')
    )
  );
  const now = Date.now();
  return {
    id: cleanEmail,
    email: cleanEmail,
    fullName: String(rawData.fullName || rawData.name || cleanEmail).trim(),
    position: rawData.position ? String(rawData.position) : role === 'admin' ? 'Hiệu trưởng' : undefined,
    department: rawData.department
      ? String(rawData.department)
      : rawData.schoolName
      ? String(rawData.schoolName)
      : undefined,
    schoolName: rawData.schoolName ? String(rawData.schoolName) : undefined,
    phone: rawData.phone ? String(rawData.phone) : undefined,
    role,
    isActive,
    status: isActive ? 'active' : 'inactive',
    adminEmail: tenantAdminEmail || undefined,
    adminName: rawData.adminName ? String(rawData.adminName) : undefined,
    tenantAdminEmail: tenantAdminEmail || undefined,
    userUid: rawData.userUid ? String(rawData.userUid) : rawData.uid ? String(rawData.uid) : undefined,
    displayName: rawData.displayName ? String(rawData.displayName) : undefined,
    photoURL: rawData.photoURL ? String(rawData.photoURL) : undefined,
    createdByEmail: normalizeEmail(
      String(rawData.createdByEmail || rawData.createdBy || PRIMARY_SYSTEM_ADMIN_EMAIL)
    ),
    activatedAt: typeof rawData.activatedAt === 'number' ? rawData.activatedAt : undefined,
    lastLoginAt: typeof rawData.lastLoginAt === 'number' ? rawData.lastLoginAt : undefined,
    createdAt: toTimestampMs(rawData.createdAt, now),
    updatedAt: toTimestampMs(rawData.updatedAt, now),
  };
}

export function mapPrincipalDocToAccount(rawId: string, rawData: Record<string, unknown>): KpiAccount {
  return mapKpiAccountDoc(rawId, { ...rawData, role: 'admin' });
}

export function mapStaffDocToAccount(rawId: string, rawData: Record<string, unknown>): KpiAccount {
  return mapKpiAccountDoc(rawId, { ...rawData, role: rawData.role || 'user' });
}

export function mapTaskDocToAssignment(rawId: string, rawData: Record<string, unknown>): KpiAssignment {
  const now = Date.now();
  const assigneeEmail = normalizeEmail(String(rawData.assigneeEmail || ''));
  const adminEmail = normalizeEmail(String(rawData.adminEmail || ''));
  const status = normalizeTaskStatusToUi(rawData.status);
  const reportsArr = Array.isArray(rawData.reports) ? (rawData.reports as KpiProgressReport[]) : [];
  const lastReportFromArr = reportsArr.length > 0 ? reportsArr[reportsArr.length - 1] : undefined;

  const fallbackLatestReport: KpiProgressReport | undefined =
    rawData.reportContent || rawData.reportSubmittedAt || Array.isArray(rawData.reportAttachments)
      ? {
          progressPercent: 100,
          reportContent: String(rawData.reportContent || ''),
          reportNote: rawData.reportNote ? String(rawData.reportNote) : undefined,
          reportDate: rawData.reportSubmittedAt
            ? new Date(toTimestampMs(rawData.reportSubmittedAt)).toISOString().slice(0, 10)
            : new Date(now).toISOString().slice(0, 10),
          attachments: Array.isArray(rawData.reportAttachments)
            ? (rawData.reportAttachments as KpiAttachment[])
            : [],
          submittedAt: toTimestampMs(rawData.reportSubmittedAt, now),
        }
      : undefined;

  const latestReport =
    (rawData.latestReport as KpiProgressReport | undefined) ||
    lastReportFromArr ||
    fallbackLatestReport;

  const rawReview = rawData.latestReview as KpiReviewDecision | undefined;
  const rejectedReason = rawData.rejectedReason
    ? String(rawData.rejectedReason)
    : rawReview?.rejectionReason;
  const kpiScore =
    typeof rawData.kpiScore === 'number'
      ? rawData.kpiScore
      : typeof rawReview?.kpiScore === 'number'
      ? rawReview.kpiScore
      : undefined;

  const latestReview: KpiReviewDecision | undefined =
    rawReview || status === 'rejected' || status === 'approved'
      ? {
          decision: status === 'rejected' ? 'rejected' : rawReview?.decision || 'approved',
          rejectionReason: rejectedReason,
          adminNote: rawReview?.adminNote,
          kpiScore,
          reviewedByEmail: rawReview?.reviewedByEmail || String(rawData.rejectedBy || adminEmail),
          reviewedByName: rawReview?.reviewedByName || String(rawData.adminName || 'Hiệu trưởng'),
          reviewedAt: toTimestampMs(rawData.rejectedAt || rawData.approvedAt || rawReview?.reviewedAt, now),
        }
      : undefined;

  const dueDate = String(rawData.dueDate || '');
  const period = extractPeriodFromDate(dueDate);

  return {
    ...(rawData as unknown as KpiAssignment),
    id: String(rawData.id || rawId),
    adminEmail,
    adminName: String(rawData.adminName || 'Hiệu trưởng'),
    tenantAdminEmail: adminEmail || undefined,
    assigneeEmail,
    assigneeName: String(rawData.assigneeName || assigneeEmail),
    title: String(rawData.title || ''),
    description: String(rawData.description || ''),
    priority: (rawData.priority === 'high' || rawData.priority === 'low' ? rawData.priority : 'medium') as KpiPriority,
    startDate: String(rawData.startDate || dueDate),
    dueDate,
    status,
    attachments: Array.isArray(rawData.attachments) ? (rawData.attachments as KpiAttachment[]) : [],
    latestReport,
    latestReview,
    reports: reportsArr,
    rejectedReason,
    kpiScore,
    history: Array.isArray(rawData.history) ? (rawData.history as KpiHistoryLog[]) : [],
    rejectionCount: typeof rawData.rejectionCount === 'number' ? rawData.rejectionCount : status === 'rejected' ? 1 : 0,
    periodMonth: typeof rawData.periodMonth === 'number' ? rawData.periodMonth : period.periodMonth,
    periodQuarter:
      rawData.periodQuarter === 1 || rawData.periodQuarter === 2 || rawData.periodQuarter === 3 || rawData.periodQuarter === 4
        ? rawData.periodQuarter
        : period.periodQuarter,
    periodYear: typeof rawData.periodYear === 'number' ? rawData.periodYear : period.periodYear,
    createdAt: toTimestampMs(rawData.createdAt, now),
    updatedAt: toTimestampMs(rawData.updatedAt, now),
  };
}

export function mapNotificationDoc(rawId: string, rawData: Record<string, unknown>): KpiNotification {
  const now = Date.now();
  const type = String(rawData.type || 'TASK_ASSIGNED') as KpiNotificationType;
  const taskId = String(rawData.taskId || rawData.assignmentId || '');
  const taskTitle = String(rawData.taskTitle || rawData.assignmentTitle || '');
  const reason = rawData.reason
    ? String(rawData.reason)
    : rawData.rejectionReason
    ? String(rawData.rejectionReason)
    : undefined;
  const adminEmail = normalizeEmail(String(rawData.adminEmail || rawData.tenantAdminEmail || ''));
  const userEmail = normalizeEmail(String(rawData.userEmail || ''));
  const recipientEmail = normalizeEmail(String(rawData.recipientEmail || ''));
  const senderEmail = normalizeEmail(String(rawData.senderEmail || ''));
  const senderName = String(rawData.senderName || 'MY WORK');

  const isRejected = type === 'TASK_REJECTED' || type === 'admin_rejected';
  const defaultMsg = isRejected
    ? `Báo cáo công việc "${taskTitle}" bị từ chối.${reason ? ` Lý do: ${reason}` : ''}`
    : type === 'REPORT_SUBMITTED' || type === 'user_submitted'
    ? `Cán bộ ${senderName} vừa nộp báo cáo công việc "${taskTitle}".`
    : type === 'TASK_APPROVED' || type === 'admin_approved'
    ? `Hiệu trưởng đã chấp nhận kết quả công việc "${taskTitle}".`
    : `Hiệu trưởng ${senderName} vừa giao công việc mới: "${taskTitle}".`;

  return {
    id: String(rawData.id || rawId),
    type,
    adminEmail,
    userEmail,
    senderEmail,
    senderName,
    recipientEmail,
    taskId,
    taskTitle,
    reason,
    assignmentId: taskId,
    assignmentTitle: taskTitle,
    tenantAdminEmail: adminEmail || undefined,
    batchId: rawData.batchId ? String(rawData.batchId) : undefined,
    message: String(rawData.message || defaultMsg),
    priority:
      rawData.priority === 'high' || rawData.priority === 'medium' || rawData.priority === 'low'
        ? rawData.priority
        : undefined,
    dueDate: rawData.dueDate ? String(rawData.dueDate) : undefined,
    attachmentCount: typeof rawData.attachmentCount === 'number' ? rawData.attachmentCount : undefined,
    rejectionReason: reason,
    kpiScore: typeof rawData.kpiScore === 'number' ? rawData.kpiScore : undefined,
    isRead: rawData.isRead === true,
    popupDismissed: rawData.popupDismissed === true,
    readAt: rawData.readAt ?? null,
    createdAt: toTimestampMs(rawData.createdAt, now),
  };
}

// ==================== SYSTEM ADMIN: PRINCIPALS CRUD (kpi_principals ONLY) ====================

export function toAdminManagedAccount(acc: KpiAccount): AdminManagedAccount {
  const active = isAccountActive(acc);
  return {
    id: acc.id,
    email: acc.email,
    fullName: acc.fullName,
    schoolName: acc.schoolName || acc.department || 'Chưa cập nhật đơn vị',
    phone: acc.phone,
    position: acc.position || 'Hiệu trưởng',
    department: acc.department,
    role: 'admin',
    status: active ? 'active' : 'inactive',
    active,
    userUid: acc.userUid,
    createdBySystemAdmin: acc.createdByEmail || PRIMARY_SYSTEM_ADMIN_EMAIL,
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
    lastLoginAt: acc.lastLoginAt,
  };
}

/**
 * System Admin (ckhechag@gmail.com) lists collection(db, 'kpi_accounts')
 * and shows all Principal Admin accounts (excluding ckhechag@gmail.com itself).
 */
export function subscribePrincipals(
  sysAdmin: User,
  onData: (principals: KpiAccount[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!isSystemAdminEmail(sysAdmin.email) || !canSyncKpiWithFirestore(sysAdmin)) {
    onData([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, KPI_COLLECTIONS.accounts)),
    (snap) => {
      const list: KpiAccount[] = [];
      snap.forEach((d) => {
        const cleanId = normalizeEmail(d.id);
        if (cleanId === PRIMARY_SYSTEM_ADMIN_EMAIL) return;
        const mapped = mapKpiAccountDoc(d.id, d.data() as Record<string, unknown>);
        if (mapped.role === 'admin') {
          list.push(mapped);
        }
      });
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
      onData(list);
    },
    (err) => {
      recordKpiDiagnosticError(KPI_COLLECTIONS.accounts, 'list(snapshot)', err);
      onError?.(err);
    }
  );
}

/**
 * Self-heals legacy Admin docs in kpi_accounts missing required fields
 * (id, email, role, isActive, status, tenantAdminEmail, createdByEmail).
 */
export async function selfHealAdminAccounts(
  sysAdmin: User
): Promise<{ healedCount: number; healedEmails: string[] }> {
  if (!isSystemAdminEmail(sysAdmin.email)) {
    throw new Error('Chỉ Admin hệ thống (ckhechag@gmail.com) mới được chuẩn hóa tài khoản.');
  }
  assertFirebaseAuthReady(sysAdmin);

  const healedEmails: string[] = [];
  try {
    const snap = await getDocsFromServer(collection(db, KPI_COLLECTIONS.accounts));
    const now = Date.now();
    const writes: Array<{ ref: DocumentReference; data: Record<string, unknown>; email: string }> = [];

    snap.forEach((d) => {
      const raw = (d.data() || {}) as Record<string, unknown>;
      const cleanEmail = normalizeEmail(String(raw.email || d.id));
      if (!isValidGmailAddress(cleanEmail) || cleanEmail === PRIMARY_SYSTEM_ADMIN_EMAIL) return;
      if (raw.role !== 'admin') return;

      const expectedActive =
        typeof raw.isActive === 'boolean'
          ? raw.isActive
          : typeof raw.active === 'boolean'
          ? raw.active
          : raw.status !== 'inactive';
      const expectedStatus = expectedActive ? 'active' : 'inactive';

      const needsHeal =
        raw.id !== cleanEmail ||
        raw.email !== cleanEmail ||
        raw.tenantAdminEmail !== cleanEmail ||
        typeof raw.isActive !== 'boolean' ||
        raw.status !== expectedStatus ||
        !raw.createdByEmail;

      if (needsHeal) {
        writes.push({
          email: cleanEmail,
          ref: doc(db, KPI_COLLECTIONS.accounts, cleanEmail),
          data: sanitizeFirestoreData({
            id: cleanEmail,
            email: cleanEmail,
            role: 'admin',
            isActive: expectedActive,
            status: expectedStatus,
            tenantAdminEmail: cleanEmail,
            createdByEmail: PRIMARY_SYSTEM_ADMIN_EMAIL,
            fullName: String(raw.fullName || raw.name || cleanEmail).trim(),
            updatedAt: now,
          }),
        });
      }
    });

    for (const item of writes) {
      await setDoc(item.ref, item.data, { merge: true });
      healedEmails.push(item.email);
    }
    if (healedEmails.length > 0) {
      clearKpiDiagnosticError();
    }
  } catch (err) {
    recordKpiDiagnosticError(KPI_COLLECTIONS.accounts, 'set(selfHeal)', err);
    throwFirestoreSyncError(err, 'set(selfHeal)', KPI_COLLECTIONS.accounts);
  }

  return { healedCount: healedEmails.length, healedEmails };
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
    active?: boolean;
  },
  isNew: boolean
): Promise<KpiAccount> {
  if (!isSystemAdminEmail(sysAdmin.email)) {
    throw new Error('Chỉ Admin hệ thống (ckhechag@gmail.com) mới có quyền quản lý tài khoản Hiệu trưởng.');
  }
  const cleanEmail = normalizeEmail(input.email);
  if (!isValidGmailAddress(cleanEmail)) {
    throw new Error('Địa chỉ Gmail không hợp lệ.');
  }
  if (cleanEmail === PRIMARY_SYSTEM_ADMIN_EMAIL) {
    throw new Error('Không thể thêm hoặc chỉnh sửa tài khoản Admin hệ thống trong danh sách Hiệu trưởng.');
  }
  if (!input.fullName.trim()) {
    throw new Error('Vui lòng nhập Họ tên Hiệu trưởng.');
  }
  if (!input.schoolName.trim()) {
    throw new Error('Vui lòng nhập Tên nhà trường / đơn vị.');
  }
  assertFirebaseAuthReady(sysAdmin);

  const now = Date.now();
  const isActive = input.active !== undefined ? Boolean(input.active) : true;
  const payload = sanitizeFirestoreData({
    id: cleanEmail,
    email: cleanEmail,
    fullName: input.fullName.trim().slice(0, 200),
    name: input.fullName.trim().slice(0, 200),
    schoolName: input.schoolName.trim().slice(0, 200),
    department: input.schoolName.trim().slice(0, 200),
    position: input.position?.trim().slice(0, 120) || 'Hiệu trưởng',
    phone: input.phone?.trim().slice(0, 32) || undefined,
    role: 'admin',
    isActive,
    status: isActive ? 'active' : 'inactive',
    tenantAdminEmail: cleanEmail,
    adminEmail: cleanEmail,
    createdByEmail: PRIMARY_SYSTEM_ADMIN_EMAIL,
    ...(isNew ? { createdAt: now } : {}),
    updatedAt: now,
  });

  const targetPath = `${KPI_COLLECTIONS.accounts}/${cleanEmail}`;
  try {
    await setDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail), payload, { merge: true });
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(targetPath, isNew ? 'set' : 'update', err);
    throwFirestoreSyncError(err, isNew ? 'set' : 'update', targetPath);
  }
  return mapKpiAccountDoc(cleanEmail, { ...payload, createdAt: now });
}

export async function togglePrincipalActiveBySystemAdmin(
  sysAdmin: User,
  principal: KpiAccount,
  active: boolean
): Promise<void> {
  if (!isSystemAdminEmail(sysAdmin.email)) {
    throw new Error('Chỉ Admin hệ thống (ckhechag@gmail.com) mới có quyền khóa/mở tài khoản Hiệu trưởng.');
  }
  const cleanEmail = normalizeEmail(principal.email);
  if (cleanEmail === PRIMARY_SYSTEM_ADMIN_EMAIL) {
    throw new Error('Không thể khóa tài khoản Admin hệ thống.');
  }
  assertFirebaseAuthReady(sysAdmin);
  const targetPath = `${KPI_COLLECTIONS.accounts}/${cleanEmail}`;
  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail), {
      isActive: Boolean(active),
      status: active ? 'active' : 'inactive',
      tenantAdminEmail: cleanEmail,
      updatedAt: Date.now(),
    });
    if (!active) {
      await setDoc(doc(db, KPI_COLLECTIONS.revokedAdmins, cleanEmail), {
        id: cleanEmail,
        email: cleanEmail,
        action: 'locked',
        revokedBySystemAdmin: PRIMARY_SYSTEM_ADMIN_EMAIL,
        reason: 'Đã tạm khóa bởi Admin hệ thống.',
        revokedAt: Date.now(),
      });
    } else {
      await deleteDoc(doc(db, KPI_COLLECTIONS.revokedAdmins, cleanEmail)).catch(() => {});
    }
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(targetPath, 'update', err);
    throwFirestoreSyncError(err, 'update', targetPath);
  }
}

export async function deletePrincipalBySystemAdmin(
  sysAdmin: User,
  principalEmail: string
): Promise<void> {
  if (!isSystemAdminEmail(sysAdmin.email)) {
    throw new Error('Chỉ Admin hệ thống (ckhechag@gmail.com) mới có quyền xóa tài khoản Hiệu trưởng.');
  }
  const cleanEmail = normalizeEmail(principalEmail);
  if (cleanEmail === PRIMARY_SYSTEM_ADMIN_EMAIL) {
    throw new Error('Không thể xóa tài khoản Admin hệ thống.');
  }
  assertFirebaseAuthReady(sysAdmin);
  const targetPath = `${KPI_COLLECTIONS.accounts}/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail));
    await deleteDoc(doc(db, KPI_COLLECTIONS.revokedAdmins, cleanEmail)).catch(() => {});
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(targetPath, 'delete', err);
    throwFirestoreSyncError(err, 'delete', targetPath);
  }
}

// ==================== ROLE LOOKUP ON LOGIN ====================

export async function getKpiAccountByEmail(
  user: User,
  email: string
): Promise<KpiAccount | null> {
  const cleanEmail = normalizeEmail(email);
  if (!isValidGmailAddress(cleanEmail) || !canSyncKpiWithFirestore(user)) return null;
  if (isSystemAdminEmail(cleanEmail)) return null;

  try {
    const snap = await getDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail));
    if (snap.exists()) {
      return mapKpiAccountDoc(snap.id, snap.data() as Record<string, unknown>);
    }
    return null;
  } catch (err) {
    recordKpiDiagnosticError(`${KPI_COLLECTIONS.accounts}/${cleanEmail}`, 'get', err);
    return null;
  }
}

export async function seedPrincipalRecordIfNeeded(_user: User): Promise<KpiAccount | null> {
  return null;
}

export async function lookupMyKpiAccountFallback(
  _user: User,
  _email?: string
): Promise<{
  account: KpiAccount | null;
  matchedDocId?: string;
  isLegacyDocId?: boolean;
  errorCode?: string;
  errorMessage?: string;
}> {
  return { account: null };
}

/**
 * Exact login role check flow for non-ckhechag@gmail.com users:
 * 1. Single GET on revoked_admins/{myEmail}
 * 2. Single GET on kpi_accounts/{myEmail} (NEVER calls list on kpi_accounts for user!)
 * 3. Pulls scoped tasks matching where('adminEmail'|'assigneeEmail', '==', myEmail)
 */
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
  if (!isValidGmailAddress(cleanEmail) || isSystemAdminEmail(cleanEmail)) {
    return { account: null, revoked: null };
  }
  assertFirebaseAuthReady(user);

  const revoked = await checkIfEmailRevoked(user, cleanEmail);
  if (revoked) {
    return { account: null, revoked };
  }

  let foundAccount: KpiAccount | null = null;
  try {
    const snap = await getDocFromServer(doc(db, KPI_COLLECTIONS.accounts, cleanEmail));
    if (snap.exists()) {
      foundAccount = mapKpiAccountDoc(snap.id, snap.data() as Record<string, unknown>);
      clearKpiDiagnosticError();
    }
  } catch (err) {
    const entry = recordKpiDiagnosticError(`${KPI_COLLECTIONS.accounts}/${cleanEmail}`, 'get(server)', err);
    return {
      account: null,
      revoked: null,
      errorCode: entry.code,
      errorMessage: formatFirestoreSyncError(err, 'get(server)', `${KPI_COLLECTIONS.accounts}/${cleanEmail}`).message,
    };
  }

  if (!foundAccount) {
    return { account: null, revoked: null };
  }

  // If user, check whether their tenantAdminEmail has been revoked
  if (foundAccount.role === 'user' && foundAccount.tenantAdminEmail) {
    const adminRevoked = await checkIfEmailRevoked(user, foundAccount.tenantAdminEmail);
    if (adminRevoked) {
      return { account: null, revoked: adminRevoked };
    }
  }

  // Pull fresh scoped tasks immediately for instant UX
  let assignments: KpiAssignment[] | undefined;
  if (isAccountActive(foundAccount)) {
    try {
      const taskQuery =
        foundAccount.role === 'admin'
          ? query(collection(db, KPI_COLLECTIONS.assignments), where('adminEmail', '==', cleanEmail))
          : query(collection(db, KPI_COLLECTIONS.assignments), where('assigneeEmail', '==', cleanEmail));

      const tSnap = await getDocsFromServer(taskQuery);
      const list: KpiAssignment[] = [];
      tSnap.forEach((d) => {
        list.push(mapTaskDocToAssignment(d.id, d.data() as Record<string, unknown>));
      });
      list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
      assignments = list;
    } catch (err) {
      recordKpiDiagnosticError(KPI_COLLECTIONS.assignments, 'list(server)', err);
    }
  }

  return {
    account: foundAccount,
    revoked: null,
    assignments,
  };
}

// ==================== PRINCIPAL: STAFF CRUD (kpi_accounts scoped by tenantAdminEmail) ====================

export async function checkStaffEmailAvailability(
  principalUser: User,
  targetEmail: string
): Promise<void> {
  const cleanTarget = normalizeEmail(targetEmail);
  const myEmail = normalizeEmail(principalUser.email);
  if (!isValidGmailAddress(cleanTarget)) {
    throw new Error('Địa chỉ Email Google không hợp lệ.');
  }
  if (cleanTarget === PRIMARY_SYSTEM_ADMIN_EMAIL) {
    throw new Error('Không thể thêm tài khoản Admin hệ thống vào danh sách nhân sự.');
  }
  if (cleanTarget === myEmail) {
    throw new Error('Không thể tự thêm email Hiệu trưởng vào danh sách nhân sự.');
  }
  assertFirebaseAuthReady(principalUser);

  try {
    const snap = await getDoc(doc(db, KPI_COLLECTIONS.accounts, cleanTarget));
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      const existingAdmin = normalizeEmail(String(data.tenantAdminEmail || data.adminEmail || ''));
      if (data.role === 'admin' || (existingAdmin && existingAdmin !== myEmail)) {
        throw new Error('Email này đã thuộc quyền quản lý của một đơn vị/Hiệu trưởng khác');
      }
    }
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new Error('Email này đã thuộc quyền quản lý của một đơn vị/Hiệu trưởng khác');
    }
    if (err instanceof Error && err.message.includes('đơn vị/Hiệu trưởng khác')) {
      throw err;
    }
    throwFirestoreSyncError(err, 'get', `${KPI_COLLECTIONS.accounts}/${cleanTarget}`);
  }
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
  const actorEmail = normalizeEmail(actor.email);
  const isSysAdmin = isSystemAdminEmail(actorEmail);
  const cleanEmail = normalizeEmail(accountInput.email);
  if (!isValidGmailAddress(cleanEmail)) {
    throw new Error('Email Google không hợp lệ. Vui lòng nhập đúng định dạng (ví dụ: giaovien@gmail.com).');
  }
  assertFirebaseAuthReady(actor);

  if (isNew && !isSysAdmin) {
    await checkStaffEmailAvailability(actor, cleanEmail);
  }

  const now = Date.now();
  const isActive = Boolean(accountInput.isActive);
  const role: KpiRole = isSysAdmin ? accountInput.role : 'user';
  const tenantAdminEmail = role === 'admin' ? cleanEmail : normalizeEmail(accountInput.tenantAdminEmail || actorEmail);

  const payload = sanitizeFirestoreData({
    id: cleanEmail,
    email: cleanEmail,
    fullName: accountInput.fullName.trim().slice(0, 200),
    name: accountInput.fullName.trim().slice(0, 200),
    position: accountInput.position?.trim().slice(0, 120) || undefined,
    department: accountInput.department?.trim().slice(0, 160) || undefined,
    schoolName: accountInput.schoolName?.trim().slice(0, 200) || undefined,
    phone: accountInput.phone?.trim().slice(0, 32) || undefined,
    role,
    isActive,
    status: isActive ? 'active' : 'inactive',
    tenantAdminEmail,
    adminEmail: tenantAdminEmail,
    adminName: (actor.name || 'Hiệu trưởng').trim().slice(0, 200),
    createdByEmail: actorEmail,
    ...(isNew ? { createdAt: now } : {}),
    updatedAt: now,
  });

  const targetPath = `${KPI_COLLECTIONS.accounts}/${cleanEmail}`;
  try {
    await setDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail), payload, { merge: true });
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(targetPath, isNew ? 'set' : 'update', err);
    throwFirestoreSyncError(err, isNew ? 'set' : 'update', targetPath);
  }

  return mapKpiAccountDoc(cleanEmail, { ...payload, createdAt: now });
}

export async function markKpiAccountActivated(user: User, account: KpiAccount): Promise<void> {
  if (isSystemAdminEmail(user.email)) return;
  const cleanEmail = normalizeEmail(account.email);
  const now = Date.now();
  if (account.lastLoginAt && now - account.lastLoginAt < 1000 * 60 * 15 && account.userUid === auth.currentUser?.uid) {
    return;
  }
  if (!canSyncKpiWithFirestore(user)) return;

  const patch: Record<string, unknown> = {
    lastLoginAt: now,
    activatedAt: account.activatedAt || now,
  };
  if (auth.currentUser?.uid) {
    patch.userUid = auth.currentUser.uid;
    patch.uid = auth.currentUser.uid;
  }
  if (user.name) patch.displayName = user.name.slice(0, 200);
  if (user.picture) patch.photoURL = user.picture.slice(0, 1024);

  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail), patch);
  } catch (err) {
    logKpiPermissionDiagnostic(
      'mark-account-activated-warning',
      {
        path: `${KPI_COLLECTIONS.accounts}/${cleanEmail}`,
        code: extractFirestoreErrorCode(err),
      },
      'warn'
    );
  }
}

export async function deleteKpiAccount(actor: User, email: string): Promise<void> {
  const cleanEmail = normalizeEmail(email);
  assertFirebaseAuthReady(actor);
  const targetPath = `${KPI_COLLECTIONS.accounts}/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, KPI_COLLECTIONS.accounts, cleanEmail));
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(targetPath, 'delete', err);
    throwFirestoreSyncError(err, 'delete', targetPath);
  }
}

export async function bootstrapFirstPrincipalAdmin(_user: User): Promise<KpiAccount> {
  throw new Error(
    `Tính năng tự khởi tạo quyền Hiệu trưởng đã bị tắt để đảm bảo bảo mật. Vui lòng liên hệ Admin hệ thống (${PRIMARY_SYSTEM_ADMIN_EMAIL}).`
  );
}

/**
 * Subscribe strictly matching firestore.rules allow list:
 * - system_admin: collection(db, 'kpi_accounts')
 * - admin: where('tenantAdminEmail', '==', myEmail)
 * - user: NEVER calls list on kpi_accounts (returns noop [])
 */
export function subscribeKpiAccounts(
  user: User,
  isAdmin: boolean,
  onData: (accounts: KpiAccount[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(user.email);
  if (!isAdmin || !canSyncKpiWithFirestore(user)) {
    onData([]);
    return () => {};
  }

  const colRef = collection(db, KPI_COLLECTIONS.accounts);
  const q = isSystemAdminEmail(cleanEmail)
    ? query(colRef)
    : query(colRef, where('tenantAdminEmail', '==', cleanEmail));

  const diagPath = isSystemAdminEmail(cleanEmail)
    ? KPI_COLLECTIONS.accounts
    : `${KPI_COLLECTIONS.accounts}?tenantAdminEmail==${cleanEmail}`;

  return onSnapshot(
    q,
    (snap) => {
      const list: KpiAccount[] = [];
      snap.forEach((d) => {
        const mapped = mapKpiAccountDoc(d.id, d.data() as Record<string, unknown>);
        if (isSystemAdminEmail(cleanEmail) && normalizeEmail(mapped.email) === PRIMARY_SYSTEM_ADMIN_EMAIL) {
          return;
        }
        list.push(mapped);
      });
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
      onData(list);
    },
    (err) => {
      recordKpiDiagnosticError(diagPath, 'list(snapshot)', err);
      onError?.(err);
    }
  );
}

// ==================== ASSIGNMENTS (kpi_tasks) ====================

export interface BatchAssignmentProgress {
  stage: 'uploading' | 'sharing' | 'creating' | 'done';
  message: string;
  percent: number;
}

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
  if (isSystemAdminEmail(adminUser.email)) {
    throw new Error('Admin hệ thống không có quyền giao việc cho nhân sự nhà trường.');
  }
  const uniqueAssignees = Array.from(
    new Map(input.assignees.map((a) => [normalizeEmail(a.email), a])).values()
  );
  if (uniqueAssignees.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 01 nhân sự nhận công việc.');
  }
  assertFirebaseAuthReady(adminUser);

  const adminEmail = normalizeEmail(adminUser.email);
  const adminName = (adminUser.name || 'Hiệu trưởng').slice(0, 200);
  const targetEmails = uniqueAssignees.map((a) => normalizeEmail(a.email));
  const batchId = uniqueAssignees.length > 1 ? generateId('batch') : undefined;
  const batchTotal = uniqueAssignees.length;
  const failedShareSet = new Set<string>();
  let sharedCount = 0;

  // Step 1: Share Drive attachments if token is present
  const driveAttachments = (input.attachments || []).filter(
    (att) => att.driveFileId && !att.driveFileId.startsWith('local_')
  );
  if (driveAttachments.length > 0 && input.driveAccessToken) {
    onProgress?.({
      stage: 'sharing',
      message: `Đang chia sẻ quyền xem ${driveAttachments.length} tệp Drive cho ${targetEmails.length} tài khoản...`,
      percent: 35,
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

  // Step 2: Ensure each assignee is active and owned by this Principal FIRST (so Firestore rules get() passes!)
  onProgress?.({
    stage: 'creating',
    message: `Đang tạo ${batchTotal} công việc & gửi thông báo đích danh...`,
    percent: 70,
  });

  const now = Date.now();
  const period = extractPeriodFromDate(input.dueDate);
  const cleanTitle = input.title.trim().slice(0, 512);
  const cleanDesc = input.description.trim().slice(0, 8000);
  const cleanLink = input.linkUrl ? (ensureHttpUrl(input.linkUrl) || '').slice(0, 2048) : undefined;
  const safeAttsFs = stripLargeDataUrls(input.attachments || []);

  const createdAssignments: KpiAssignment[] = [];
  const writes: Array<{ ref: DocumentReference; data: Record<string, unknown> }> = [];

  for (const assignee of uniqueAssignees) {
    const assigneeEmail = normalizeEmail(assignee.email);
    const id = generateId('kpi');
    const history: KpiHistoryLog[] = [
      {
        id: generateId('log'),
        action: 'assigned',
        actorEmail: adminEmail,
        actorName: adminName,
        message: `Giao công việc "${cleanTitle}" cho ${assignee.fullName} (hạn ${input.dueDate}).`,
        timestamp: now,
      },
    ];

    const taskDoc = sanitizeFirestoreData({
      id,
      ...(batchId ? { batchId, batchTotal } : {}),
      adminEmail,
      tenantAdminEmail: adminEmail,
      adminName,
      assigneeEmail,
      assigneeName: (assignee.fullName || assigneeEmail).slice(0, 200),
      assigneeDepartment: assignee.department?.slice(0, 160) || undefined,
      title: cleanTitle,
      description: cleanDesc,
      priority: input.priority,
      startDate: input.startDate.slice(0, 32),
      dueDate: input.dueDate.slice(0, 32),
      linkUrl: cleanLink,
      attachments: safeAttsFs,
      status: 'assigned',
      rejectionCount: 0,
      history: sanitizeHistory(history),
      reports: [],
      periodMonth: period.periodMonth,
      periodQuarter: period.periodQuarter,
      periodYear: period.periodYear,
      createdAt: now,
      updatedAt: now,
    });
    ensureFirestoreDocUnderLimit(taskDoc);
    writes.push({ ref: doc(db, KPI_COLLECTIONS.assignments, id), data: taskDoc });

    const notifId = generateId('ntf');
    const notifDoc = sanitizeFirestoreData({
      id: notifId,
      type: 'TASK_ASSIGNED',
      adminEmail,
      tenantAdminEmail: adminEmail,
      userEmail: assigneeEmail,
      senderEmail: adminEmail,
      senderName: adminName,
      recipientEmail: assigneeEmail,
      taskId: id,
      taskTitle: cleanTitle,
      assignmentId: id,
      assignmentTitle: cleanTitle,
      ...(batchId ? { batchId } : {}),
      reason: '',
      message: `Hiệu trưởng ${adminName} vừa giao công việc mới: "${cleanTitle}".`,
      priority: input.priority,
      dueDate: input.dueDate.slice(0, 32),
      attachmentCount: (input.attachments || []).length,
      isRead: false,
      popupDismissed: false,
      readAt: null,
      createdAt: now,
    });
    writes.push({ ref: doc(db, KPI_COLLECTIONS.notifications, notifId), data: notifDoc });

    createdAssignments.push(mapTaskDocToAssignment(id, taskDoc));
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const op of writes.slice(i, i + CHUNK_SIZE)) {
      batch.set(op.ref, op.data);
    }
    try {
      await batch.commit();
      clearKpiDiagnosticError();
    } catch (err) {
      recordKpiDiagnosticError(KPI_COLLECTIONS.assignments, 'batch-set', err);
      throwFirestoreSyncError(err, 'batch-set', KPI_COLLECTIONS.assignments);
    }
  }

  onProgress?.({
    stage: 'done',
    message: `Đã giao thành công cho ${batchTotal} nhân sự!`,
    percent: 100,
  });

  return {
    batchId: batchId || createdAssignments[0].id,
    assignments: createdAssignments,
    sharedCount,
    failedShareEmails: Array.from(failedShareSet),
  };
}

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
  const res = await createBatchAssignments(adminUser, {
    ...input,
    assignees: [input.assignee],
  });
  return res.assignments[0];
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
  assertFirebaseAuthReady(adminUser);
  const now = Date.now();
  const period = extractPeriodFromDate(patch.dueDate);
  const nextHistory: KpiHistoryLog[] = sanitizeHistory([
    ...(existing.history || []),
    {
      id: generateId('log'),
      action: 'updated',
      actorEmail: normalizeEmail(adminUser.email),
      actorName: adminUser.name || 'Hiệu trưởng',
      message: 'Cập nhật nội dung / thời hạn công việc.',
      timestamp: now,
    },
  ]);

  const fsPayload = sanitizeFirestoreData({
    adminEmail: normalizeEmail(existing.adminEmail || adminUser.email),
    tenantAdminEmail: normalizeEmail(existing.tenantAdminEmail || existing.adminEmail || adminUser.email),
    assigneeEmail: normalizeEmail(existing.assigneeEmail),
    title: patch.title.trim().slice(0, 512),
    description: patch.description.trim().slice(0, 8000),
    priority: patch.priority,
    startDate: patch.startDate.slice(0, 32),
    dueDate: patch.dueDate.slice(0, 32),
    linkUrl: patch.linkUrl ? (ensureHttpUrl(patch.linkUrl) || '').slice(0, 2048) : '',
    attachments: stripLargeDataUrls(patch.attachments || []),
    history: nextHistory,
    periodMonth: period.periodMonth,
    periodQuarter: period.periodQuarter,
    periodYear: period.periodYear,
    updatedAt: now,
  });
  ensureFirestoreDocUnderLimit(fsPayload);

  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.assignments, existing.id), fsPayload);
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(`${KPI_COLLECTIONS.assignments}/${existing.id}`, 'update', err);
    throwFirestoreSyncError(err, 'update', `${KPI_COLLECTIONS.assignments}/${existing.id}`);
  }
  return { ...existing, ...fsPayload, id: existing.id } as KpiAssignment;
}

export async function deleteKpiAssignment(adminUser: User, assignmentId: string): Promise<void> {
  assertFirebaseAuthReady(adminUser);
  try {
    await deleteDoc(doc(db, KPI_COLLECTIONS.assignments, assignmentId));
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(`${KPI_COLLECTIONS.assignments}/${assignmentId}`, 'delete', err);
    throwFirestoreSyncError(err, 'delete', `${KPI_COLLECTIONS.assignments}/${assignmentId}`);
  }
}

/**
 * Staff accepts a task: updateDoc ONLY (preserves adminEmail, assigneeEmail, tenantAdminEmail)
 * setting status = 'accepted'.
 */
export async function acceptKpiAssignment(
  user: User,
  assignment: KpiAssignment
): Promise<KpiAssignment> {
  assertFirebaseAuthReady(user);
  const now = Date.now();
  const fsPayload = sanitizeFirestoreData({
    status: 'accepted',
    acceptedAt: now,
    updatedAt: now,
  });
  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.assignments, assignment.id), fsPayload);
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(`${KPI_COLLECTIONS.assignments}/${assignment.id}`, 'update(accept)', err);
    throwFirestoreSyncError(err, 'update(accept)', `${KPI_COLLECTIONS.assignments}/${assignment.id}`);
  }
  return { ...assignment, status: 'accepted', acceptedAt: now, updatedAt: now };
}

/**
 * Staff submits a progress report: updateDoc ONLY (preserves adminEmail, assigneeEmail, tenantAdminEmail)
 * setting status = 'submitted' + creates a REPORT_SUBMITTED notification to adminEmail.
 */
export async function submitKpiProgressReport(
  user: User,
  assignment: KpiAssignment,
  report: KpiProgressReport
): Promise<KpiAssignment> {
  assertFirebaseAuthReady(user);
  const now = Date.now();
  const myEmail = normalizeEmail(user.email);
  const adminEmail = normalizeEmail(assignment.adminEmail || assignment.tenantAdminEmail);
  const cleanReport = sanitizeReport({ ...report, submittedAt: now })!;
  const existingReports = Array.isArray(assignment.reports) ? assignment.reports : [];
  const nextReports = [...existingReports.slice(-19), cleanReport];

  const fsPayload = sanitizeFirestoreData({
    status: 'submitted',
    reportContent: cleanReport.reportContent,
    reportNote: cleanReport.reportNote || cleanReport.reportLinkUrl || '',
    reportAttachments: cleanReport.attachments,
    reportSubmittedAt: now,
    reports: nextReports,
    latestReport: cleanReport,
    updatedAt: now,
  });
  ensureFirestoreDocUnderLimit(fsPayload);

  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.assignments, assignment.id), fsPayload);
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(`${KPI_COLLECTIONS.assignments}/${assignment.id}`, 'update(submit)', err);
    throwFirestoreSyncError(err, 'update(submit)', `${KPI_COLLECTIONS.assignments}/${assignment.id}`);
  }

  await createKpiNotification(user, {
    type: 'REPORT_SUBMITTED',
    adminEmail,
    userEmail: myEmail,
    recipientEmail: adminEmail,
    taskId: assignment.id,
    taskTitle: assignment.title,
    assignmentId: assignment.id,
    assignmentTitle: assignment.title,
    reason: '',
    message: `Cán bộ ${assignment.assigneeName} vừa nộp báo cáo tiến độ (${cleanReport.progressPercent}%) công việc "${assignment.title}".`,
    priority: assignment.priority,
    dueDate: assignment.dueDate,
    attachmentCount: (report.attachments || []).length,
  });

  return {
    ...assignment,
    status: 'submitted',
    latestReport: cleanReport,
    reports: nextReports,
    reportContent: cleanReport.reportContent,
    reportNote: cleanReport.reportNote,
    reportAttachments: cleanReport.attachments,
    reportSubmittedAt: now,
    updatedAt: now,
  };
}

/**
 * Principal approves or rejects a report.
 * Rejecting MUST include rejectedReason and sends a TASK_REJECTED notification
 * with popupDismissed: false so the real-time modal pop-up triggers immediately.
 */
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
  const cleanReason = decision.rejectionReason?.trim() || '';
  if (decision.decision === 'rejected' && !cleanReason) {
    throw new Error('Vui lòng nhập rõ lý do / nội dung từ chối trước khi gửi phản hồi.');
  }
  assertFirebaseAuthReady(adminUser);

  const now = Date.now();
  const myEmail = normalizeEmail(adminUser.email);
  const staffEmail = normalizeEmail(assignment.assigneeEmail);
  const adminName = (adminUser.name || 'Hiệu trưởng').slice(0, 200);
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
    rejectionReason: cleanReason || undefined,
    adminNote: decision.adminNote?.trim(),
    kpiScore: scoreValue,
    reviewedByEmail: myEmail,
    reviewedByName: adminName,
    reviewedAt: now,
  })!;

  const historyMessage =
    decision.decision === 'approved'
      ? `Chấp nhận kết quả (${scoreValue} điểm KPI)${decision.adminNote?.trim() ? ` — Nhận xét: ${decision.adminNote.trim()}` : '.'}`
      : `Từ chối báo cáo (lần ${nextRejectionCount}) — Lý do: ${cleanReason}`;

  const nextHistory = sanitizeHistory([
    ...(assignment.history || []),
    {
      id: generateId('log'),
      action: decision.decision,
      actorEmail: myEmail,
      actorName: adminName,
      message: historyMessage,
      timestamp: now,
    },
  ]);

  const fsPayload = sanitizeFirestoreData({
    adminEmail: myEmail,
    tenantAdminEmail: myEmail,
    assigneeEmail: staffEmail,
    status: decision.decision,
    latestReview: reviewObj,
    rejectionCount: nextRejectionCount,
    history: nextHistory,
    ...(decision.decision === 'approved'
      ? { approvedAt: now, kpiScore: scoreValue, rejectedReason: '' }
      : { rejectedReason: cleanReason, rejectedAt: now, rejectedBy: myEmail }),
    updatedAt: now,
  });

  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.assignments, assignment.id), fsPayload);
    clearKpiDiagnosticError();
  } catch (err) {
    recordKpiDiagnosticError(`${KPI_COLLECTIONS.assignments}/${assignment.id}`, 'update(review)', err);
    throwFirestoreSyncError(err, 'update(review)', `${KPI_COLLECTIONS.assignments}/${assignment.id}`);
  }

  await createKpiNotification(adminUser, {
    type: decision.decision === 'approved' ? 'TASK_APPROVED' : 'TASK_REJECTED',
    adminEmail: myEmail,
    tenantAdminEmail: myEmail,
    userEmail: staffEmail,
    recipientEmail: staffEmail,
    taskId: assignment.id,
    taskTitle: assignment.title,
    assignmentId: assignment.id,
    assignmentTitle: assignment.title,
    reason: decision.decision === 'rejected' ? cleanReason : '',
    rejectionReason: decision.decision === 'rejected' ? cleanReason : undefined,
    kpiScore: scoreValue,
    message:
      decision.decision === 'approved'
        ? `Hiệu trưởng đã chấp nhận kết quả công việc "${assignment.title}" (${scoreValue}/100 điểm KPI).`
        : `Báo cáo công việc "${assignment.title}" bị từ chối. Lý do: ${cleanReason}`,
    priority: assignment.priority,
    dueDate: assignment.dueDate,
  });

  return {
    ...assignment,
    status: decision.decision,
    latestReview: reviewObj,
    rejectionCount: nextRejectionCount,
    history: nextHistory,
    rejectedReason: decision.decision === 'rejected' ? cleanReason : undefined,
    kpiScore: scoreValue,
    updatedAt: now,
  };
}

/**
 * Subscribe strictly matching firestore.rules allow list:
 * - admin: where('adminEmail', '==', myEmail)
 * - user: where('assigneeEmail', '==', myEmail)
 */
export function subscribeKpiAssignments(
  user: User,
  isAdmin: boolean,
  _myAdminEmail: string | undefined,
  onData: (assignments: KpiAssignment[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(user.email);
  if (isSystemAdminEmail(cleanEmail) || !canSyncKpiWithFirestore(user)) {
    onData([]);
    return () => {};
  }

  const colRef = collection(db, KPI_COLLECTIONS.assignments);
  const q = isAdmin
    ? query(colRef, where('adminEmail', '==', cleanEmail))
    : query(colRef, where('assigneeEmail', '==', cleanEmail));

  const diagPath = isAdmin
    ? `${KPI_COLLECTIONS.assignments}?adminEmail==${cleanEmail}`
    : `${KPI_COLLECTIONS.assignments}?assigneeEmail==${cleanEmail}`;

  return onSnapshot(
    q,
    (snap) => {
      const list: KpiAssignment[] = [];
      snap.forEach((d) => {
        list.push(mapTaskDocToAssignment(d.id, d.data() as Record<string, unknown>));
      });
      list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
      onData(list);
    },
    (err) => {
      recordKpiDiagnosticError(diagPath, 'list(snapshot)', err);
      onError?.(err);
    }
  );
}

// ==================== NOTIFICATIONS (kpi_notifications) ====================

export async function createKpiNotification(
  sender: User,
  input: Omit<KpiNotification, 'id' | 'senderEmail' | 'senderName' | 'isRead' | 'createdAt' | 'popupDismissed' | 'readAt'>
): Promise<KpiNotification> {
  const now = Date.now();
  const senderEmail = normalizeEmail(sender.email);
  const taskId = input.taskId || input.assignmentId;
  const taskTitle = String(input.taskTitle || input.assignmentTitle || '').slice(0, 512);
  const reason = String(input.reason || input.rejectionReason || '').slice(0, 4000);

  const notif: KpiNotification = {
    id: generateId('ntf'),
    type: input.type,
    adminEmail: normalizeEmail(input.adminEmail || input.tenantAdminEmail),
    userEmail: normalizeEmail(input.userEmail),
    senderEmail,
    senderName: (sender.name || 'MY WORK').slice(0, 200),
    recipientEmail: normalizeEmail(input.recipientEmail),
    taskId,
    taskTitle,
    reason,
    assignmentId: taskId,
    assignmentTitle: taskTitle,
    tenantAdminEmail: normalizeEmail(input.adminEmail || input.tenantAdminEmail) || undefined,
    batchId: input.batchId || undefined,
    message: String(input.message || '').slice(0, 1000),
    priority: input.priority,
    dueDate: input.dueDate?.slice(0, 32),
    attachmentCount:
      typeof input.attachmentCount === 'number' ? Math.max(0, Math.round(input.attachmentCount)) : undefined,
    rejectionReason: reason || undefined,
    kpiScore:
      typeof input.kpiScore === 'number' ? Math.max(0, Math.min(100, Math.round(input.kpiScore))) : undefined,
    isRead: false,
    popupDismissed: false,
    readAt: null,
    createdAt: now,
  };

  if (canSyncKpiWithFirestore(sender) && !isSystemAdminEmail(senderEmail)) {
    try {
      await setDoc(doc(db, KPI_COLLECTIONS.notifications, notif.id), sanitizeFirestoreData(notif));
    } catch (err) {
      console.warn('Không thể ghi thông báo KPI lên Firestore:', err);
    }
  }
  return notif;
}

/**
 * Marks a notification read and dismissed using strictly ['isRead', 'popupDismissed', 'readAt']
 * to match Firestore Security Rules verbatim.
 */
export async function markKpiNotificationRead(user: User, notificationId: string): Promise<void> {
  if (!canSyncKpiWithFirestore(user) || isSystemAdminEmail(user.email)) return;
  try {
    await updateDoc(doc(db, KPI_COLLECTIONS.notifications, notificationId), {
      isRead: true,
      popupDismissed: true,
      readAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Không thể cập nhật trạng thái đã đọc thông báo:', err);
  }
}

export async function dismissKpiNotificationPopup(user: User, notificationId: string): Promise<void> {
  return markKpiNotificationRead(user, notificationId);
}

export async function markAllKpiNotificationsRead(
  user: User,
  notifications: KpiNotification[]
): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead || !n.popupDismissed);
  if (unread.length === 0 || !canSyncKpiWithFirestore(user) || isSystemAdminEmail(user.email)) return;
  await Promise.allSettled(unread.map((n) => markKpiNotificationRead(user, n.id)));
}

export async function deleteKpiNotification(user: User, notificationId: string): Promise<void> {
  if (!canSyncKpiWithFirestore(user) || isSystemAdminEmail(user.email)) return;
  try {
    await deleteDoc(doc(db, KPI_COLLECTIONS.notifications, notificationId));
  } catch (err) {
    console.warn('Không thể xóa thông báo KPI:', err);
  }
}

/**
 * Subscribe strictly matching firestore.rules allow list:
 * Both admin and user query where('recipientEmail', '==', myEmail).
 */
export function subscribeKpiNotifications(
  user: User,
  _isAdmin: boolean,
  _myAdminEmail: string | undefined,
  onData: (notifications: KpiNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(user.email);
  if (!cleanEmail || isSystemAdminEmail(cleanEmail) || !canSyncKpiWithFirestore(user)) {
    onData([]);
    return () => {};
  }

  const q = query(
    collection(db, KPI_COLLECTIONS.notifications),
    where('recipientEmail', '==', cleanEmail)
  );

  return onSnapshot(
    q,
    (snap) => {
      const list: KpiNotification[] = [];
      snap.forEach((d) => {
        list.push(mapNotificationDoc(d.id, d.data() as Record<string, unknown>));
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onData(list);
    },
    (err) => {
      recordKpiDiagnosticError(`${KPI_COLLECTIONS.notifications}?recipientEmail==${cleanEmail}`, 'list(snapshot)', err);
      onError?.(err);
    }
  );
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

// ==================== REVOKED ADMINS LOOKUP (single GET allowed for signed-in users) ====================

export async function checkIfEmailRevoked(
  user: User,
  email: string
): Promise<RevokedAccountRecord | null> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || isSystemAdminEmail(cleanEmail) || !canSyncKpiWithFirestore(user)) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, KPI_COLLECTIONS.revokedAdmins, cleanEmail));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    return {
      id: snap.id,
      email: cleanEmail,
      action: raw.action === 'deleted' ? 'deleted' : 'locked',
      revokedBySystemAdmin: String(raw.revokedBySystemAdmin || PRIMARY_SYSTEM_ADMIN_EMAIL),
      reason: raw.reason ? String(raw.reason) : undefined,
      revokedAt: toTimestampMs(raw.revokedAt, Date.now()),
      purgedSummary: {
        deletedUsers: 0,
        deletedAssignments: 0,
        deletedNotifications: 0,
        deletedPersonalTasks: 0,
        deletedOfficialDocs: 0,
        deletedActivities: 0,
      },
    };
  } catch (err) {
    logKpiPermissionDiagnostic(
      'check-revoked-warning',
      { path: `${KPI_COLLECTIONS.revokedAdmins}/${cleanEmail}`, code: extractFirestoreErrorCode(err) },
      'warn'
    );
    return null;
  }
}

export function subscribeRevokedAccount(
  user: User,
  targetEmail: string,
  onRevoked: (record: RevokedAccountRecord) => void
): Unsubscribe {
  const cleanEmail = normalizeEmail(targetEmail);
  if (!cleanEmail || isSystemAdminEmail(cleanEmail) || !canSyncKpiWithFirestore(user)) {
    return () => {};
  }
  return onSnapshot(
    doc(db, KPI_COLLECTIONS.revokedAdmins, cleanEmail),
    (snap) => {
      if (!snap.exists()) return;
      const raw = snap.data() as Record<string, unknown>;
      onRevoked({
        id: snap.id,
        email: cleanEmail,
        action: raw.action === 'deleted' ? 'deleted' : 'locked',
        revokedBySystemAdmin: String(raw.revokedBySystemAdmin || PRIMARY_SYSTEM_ADMIN_EMAIL),
        reason: raw.reason ? String(raw.reason) : undefined,
        revokedAt: toTimestampMs(raw.revokedAt, Date.now()),
        purgedSummary: {
          deletedUsers: 0,
          deletedAssignments: 0,
          deletedNotifications: 0,
          deletedPersonalTasks: 0,
          deletedOfficialDocs: 0,
          deletedActivities: 0,
        },
      });
    },
    (err) => {
      logKpiPermissionDiagnostic(
        'revoked-snapshot-warning',
        { path: `${KPI_COLLECTIONS.revokedAdmins}/${cleanEmail}`, code: extractFirestoreErrorCode(err) },
        'warn'
      );
    }
  );
}

export function subscribeRevokedAdmins(
  sysAdmin: User,
  onData: (records: RevokedAccountRecord[]) => void
): Unsubscribe {
  if (!isSystemAdminEmail(sysAdmin.email) || !canSyncKpiWithFirestore(sysAdmin)) {
    onData([]);
    return () => {};
  }
  return onSnapshot(
    collection(db, KPI_COLLECTIONS.revokedAdmins),
    (snap) => {
      const list: RevokedAccountRecord[] = [];
      snap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        list.push({
          id: d.id,
          email: normalizeEmail(String(raw.email || d.id)),
          action: raw.action === 'deleted' ? 'deleted' : 'locked',
          revokedBySystemAdmin: String(raw.revokedBySystemAdmin || PRIMARY_SYSTEM_ADMIN_EMAIL),
          reason: raw.reason ? String(raw.reason) : undefined,
          revokedAt: toTimestampMs(raw.revokedAt, Date.now()),
          purgedSummary: {
            deletedUsers: 0,
            deletedAssignments: 0,
            deletedNotifications: 0,
            deletedPersonalTasks: 0,
            deletedOfficialDocs: 0,
            deletedActivities: 0,
          },
        });
      });
      onData(list);
    },
    () => onData([])
  );
}

export async function checkIfAnyKpiAccountExists(_user: User): Promise<boolean> {
  return true;
}

export async function purgeAndRevokeAdminAccount(
  sysAdmin: User,
  targetAdminEmail: string,
  action: 'locked' | 'deleted',
  reason?: string
): Promise<RevokedAccountRecord> {
  const cleanTarget = normalizeEmail(targetAdminEmail);
  assertFirebaseAuthReady(sysAdmin);
  if (action === 'deleted') {
    await deletePrincipalBySystemAdmin(sysAdmin, cleanTarget);
  } else {
    await togglePrincipalActiveBySystemAdmin(
      sysAdmin,
      {
        id: cleanTarget,
        email: cleanTarget,
        fullName: cleanTarget,
        role: 'admin',
        isActive: false,
        createdByEmail: PRIMARY_SYSTEM_ADMIN_EMAIL,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      false
    );
  }
  const rec: RevokedAccountRecord = {
    id: cleanTarget,
    email: cleanTarget,
    action,
    revokedBySystemAdmin: PRIMARY_SYSTEM_ADMIN_EMAIL,
    reason,
    revokedAt: Date.now(),
    purgedSummary: {
      deletedUsers: 0,
      deletedAssignments: 0,
      deletedNotifications: 0,
      deletedPersonalTasks: 0,
      deletedOfficialDocs: 0,
      deletedActivities: 0,
    },
  };
  await setDoc(doc(db, KPI_COLLECTIONS.revokedAdmins, cleanTarget), sanitizeFirestoreData(rec));
  return rec;
}
