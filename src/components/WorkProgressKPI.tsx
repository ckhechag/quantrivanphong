import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  Plus,
  Search,
  Users,
  BarChart3,
  ClipboardList,
  CheckCircle2,
  XCircle,
  Clock,
  Send,
  Paperclip,
  Link2,
  ExternalLink,
  Calendar,
  Flag,
  Pencil,
  Trash2,
  ShieldCheck,
  UserPlus,
  Power,
  AlertTriangle,
  Eye,
  LogIn,
  Layers,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
  Loader2,
  RefreshCw,
  Cloud,
  CloudOff,
} from 'lucide-react';
import { User } from '../types';
import {
  KpiAccount,
  KpiAssignment,
  KpiAssignmentStatus,
  KpiAttachment,
  KpiPriority,
  KpiRole,
  RevokedAccountRecord,
  SystemRole,
} from '../types/kpi';
import {
  BatchAssignmentProgress,
  PRIMARY_SYSTEM_ADMIN_EMAIL,
  PRIORITY_LABELS,
  KpiDiagnosticError,
  STATUS_LABELS,
  acceptKpiAssignment,
  createBatchAssignments,
  deleteKpiAccount,
  deleteKpiAssignment,
  isAccountActive,
  normalizeEmail,
  reviewKpiAssignment,
  saveKpiAccount,
  submitKpiProgressReport,
  updateKpiAssignmentByAdmin,
} from '../services/kpiService';
import { getFirebaseAuthStatus, getFirebaseProjectId } from '../services/firebaseService';
import { CloudSyncStatus } from '../context/KpiDataContext';
import { FirestoreRulesActions } from './kpi/FirestoreRulesActions';
import { DRIVE_FILE_SCOPE } from '../services/authService';
import { getVietnamDateParts, safeFormatDate } from '../utils/dateUtils';
import {
  AccountFormModal,
  AssignmentFormModal,
  ReviewAssignmentModal,
  UserReportModal,
} from './kpi/KpiModals';
import { KpiAssignmentCard } from './kpi/KpiAssignmentCard';

const LazyKpiAnalyticsPanel = React.lazy(() =>
  import('./kpi/KpiAnalyticsPanel').then((m) => ({ default: m.KpiAnalyticsPanel }))
);
const LazySystemAdminPanel = React.lazy(() =>
  import('./SystemAdminPanel').then((m) => ({ default: m.SystemAdminPanel }))
);

const TabLoadingFallback: React.FC<{ label?: string }> = ({ label = 'Đang tải...' }) => (
  <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs font-medium text-slate-500">
    {label}
  </div>
);

interface WorkProgressKPIProps {
  user: User;
  isAuthenticated: boolean;
  hasDriveToken: boolean;
  kpiAccount: KpiAccount | null;
  kpiRole: KpiRole | null;
  systemRole?: SystemRole | null;
  kpiAccounts: KpiAccount[];
  kpiAssignments: KpiAssignment[];
  revokedAdmins?: RevokedAccountRecord[];
  isLoadingKpi: boolean;
  isSyncing?: boolean;
  cloudSyncStatus?: CloudSyncStatus;
  cloudErrorCode?: string | null;
  cloudErrorMessage?: string | null;
  lastDiagnosticError?: KpiDiagnosticError | null;
  syncNotice?: string | null;
  onDismissSyncNotice?: () => void;
  onReportCloudError?: (err: unknown) => void;
  onCheckRoleFromServer?: () => Promise<{
    granted: boolean;
    role: KpiRole | null;
    errorCode?: string;
    errorMessage?: string;
  }>;
  isSigningIn?: boolean;
  focusAssignmentId: string | null;
  openSystemAdminTick?: number;
  onClearFocusAssignment: () => void;
  onRequestGoogleSignIn: () => void;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onRefreshKpiRole: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const STATUS_STYLE_MAP: Record<KpiAssignmentStatus, string> = {
  assigned: 'text-slate-700',
  accepted: 'text-blue-700',
  submitted: 'text-amber-700',
  rejected: 'text-[#C1272D]',
  approved: 'text-emerald-700',
};

export const WorkProgressKPI: React.FC<WorkProgressKPIProps> = ({
  user,
  isAuthenticated,
  hasDriveToken,
  kpiAccount,
  kpiRole,
  systemRole,
  kpiAccounts,
  kpiAssignments,
  revokedAdmins = [],
  isLoadingKpi,
  isSyncing = false,
  cloudSyncStatus = 'synced',
  cloudErrorCode = null,
  cloudErrorMessage = null,
  lastDiagnosticError = null,
  syncNotice = null,
  onDismissSyncNotice,
  onReportCloudError,
  onCheckRoleFromServer,
  isSigningIn = false,
  focusAssignmentId,
  openSystemAdminTick = 0,
  onClearFocusAssignment,
  onRequestGoogleSignIn,
  onRequestDriveAccess,
  onRefreshKpiRole,
  onNotify,
}) => {
  const now = useMemo(() => getVietnamDateParts(), []);
  const isSystemAdmin = systemRole === 'system_admin';
  const isAdmin = kpiRole === 'admin' && !isSystemAdmin;
  const isUser = kpiRole === 'user' && !isSystemAdmin;
  const canSeeDiagnostics = isSystemAdmin || isAdmin || cloudErrorCode === 'permission-denied';

  const detectedRoleLabel = isSystemAdmin
    ? 'Admin hệ thống'
    : isAdmin
    ? 'Hiệu trưởng (Admin)'
    : isUser
    ? 'Cán bộ / Giáo viên'
    : 'Chưa xác định';

  const renderDiagnosticBar = () => {
    if (!canSeeDiagnostics) return null;
    const authStatus = getFirebaseAuthStatus();
    const projectId = getFirebaseProjectId() || '(chưa cấu hình)';
    const databaseLabel = authStatus.databaseId || '(default)';
    const lastErrLabel = lastDiagnosticError
      ? `${lastDiagnosticError.path} · ${lastDiagnosticError.operation} · ${lastDiagnosticError.code}`
      : cloudErrorCode || 'Không có lỗi mới';
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-red-200/80 bg-white/80 p-2.5 text-[11px] font-mono text-slate-700">
        <div className="min-w-0 truncate">
          <span className="font-sans font-bold text-slate-500">Firebase Auth: </span>
          {authStatus.isSignedIn ? (
            <span className="text-emerald-700">
              {authStatus.email || '(không email)'} · {authStatus.uid?.slice(0, 10)}…
            </span>
          ) : (
            <span className="text-[#C1272D]">Chưa đăng nhập Firebase Auth</span>
          )}
        </div>
        <div className="min-w-0 truncate" title={`${projectId} (${databaseLabel})`}>
          <span className="font-sans font-bold text-slate-500">Project / DB: </span>
          <span className="text-slate-900">
            {projectId} ({databaseLabel})
          </span>
        </div>
        <div className="min-w-0 truncate">
          <span className="font-sans font-bold text-slate-500">Vai trò xác định: </span>
          <span className="font-sans font-semibold text-slate-900">{detectedRoleLabel}</span>
        </div>
        <div className="min-w-0 truncate" title={lastErrLabel}>
          <span className="font-sans font-bold text-slate-500">Chi tiết lỗi cuối: </span>
          <span className="text-[#C1272D]">{lastErrLabel}</span>
        </div>
      </div>
    );
  };

  // Admin (Principal) sub-tabs: assignments | accounts | analytics
  // User sub-tabs: assignments | analytics
  const [adminTab, setAdminTab] = useState<'assignments' | 'accounts' | 'analytics'>('assignments');
  const [userTab, setUserTab] = useState<'assignments' | 'analytics'>('assignments');

  // Admin view mode: individual items vs grouped by batchId
  const [viewMode, setViewMode] = useState<'individual' | 'batch'>('individual');
  const [expandedBatchIds, setExpandedBatchIds] = useState<Set<string>>(() => new Set());

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | KpiAssignmentStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | KpiPriority>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [periodFilter, setPeriodFilter] = useState<string>('all'); // 'all' | 'm:12' | 'q:4'
  const [pageSize, setPageSize] = useState<number>(20); // 20 | 40 | 50 | 0 (all)
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Modals
  const [showAssignmentModal, setShowAssignmentModal] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<KpiAssignment | null>(null);
  const [reviewingAssignment, setReviewingAssignment] = useState<KpiAssignment | null>(null);
  const [reportingAssignment, setReportingAssignment] = useState<KpiAssignment | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [editingAccount, setEditingAccount] = useState<KpiAccount | null>(null);

  // Manual server-side permission re-check (bypasses local cache)
  const [isCheckingRole, setIsCheckingRole] = useState(false);
  const [showRulesPanel, setShowRulesPanel] = useState(false);

  // Open focused assignment triggered from global notification pop-up or Windows notification
  useEffect(() => {
    if (!focusAssignmentId) return;
    const target = kpiAssignments.find((a) => a.id === focusAssignmentId);
    if (!target) return;
    if (isAdmin) {
      setAdminTab('assignments');
      setReviewingAssignment(target);
    } else if (isUser) {
      setUserTab('assignments');
      if (target.status === 'accepted' || target.status === 'rejected') {
        setReportingAssignment(target);
      } else {
        // Scroll card into view
        setTimeout(() => {
          const el = document.getElementById(`kpi-card-${target.id}`);
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 120);
      }
    }
    onClearFocusAssignment();
  }, [focusAssignmentId, kpiAssignments, isAdmin, isUser, onClearFocusAssignment]);

  // Kept for prop compatibility (System Admin now always opens directly to SystemAdminPanel)
  useEffect(() => {
    if (openSystemAdminTick > 0 && isSystemAdmin) {
      // No-op: SystemAdminPanel is the exclusive view for System Admin
    }
  }, [openSystemAdminTick, isSystemAdmin]);

  const userAccounts = useMemo(
    () => kpiAccounts.filter((a) => a.role === 'user'),
    [kpiAccounts]
  );

  const filteredAssignments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return kpiAssignments.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && a.priority !== priorityFilter) return false;
      if (isAdmin && assigneeFilter !== 'all' && normalizeEmail(a.assigneeEmail) !== assigneeFilter) {
        return false;
      }
      if (periodFilter.startsWith('m:')) {
        const m = Number(periodFilter.slice(2));
        if (a.periodYear !== now.year || a.periodMonth !== m) return false;
      } else if (periodFilter.startsWith('q:')) {
        const qr = Number(periodFilter.slice(2));
        if (a.periodYear !== now.year || a.periodQuarter !== qr) return false;
      }
      if (q) {
        const hay = `${a.title} ${a.description} ${a.assigneeName} ${a.assigneeEmail} ${a.assigneeDepartment || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [kpiAssignments, searchQuery, statusFilter, priorityFilter, assigneeFilter, periodFilter, isAdmin, now.year]);

  const quickCounts = useMemo(() => {
    const total = kpiAssignments.length;
    const active = kpiAssignments.filter((a) => a.status === 'assigned' || a.status === 'accepted').length;
    const submitted = kpiAssignments.filter((a) => a.status === 'submitted').length;
    const rejected = kpiAssignments.filter((a) => a.status === 'rejected').length;
    const approved = kpiAssignments.filter((a) => a.status === 'approved').length;
    return { total, active, submitted, rejected, approved };
  }, [kpiAssignments]);

  const handleCheckRoleNow = async () => {
    setIsCheckingRole(true);
    try {
      if (onCheckRoleFromServer) {
        const res = await onCheckRoleFromServer();
        if (res.granted) {
          onNotify('Đã xác nhận quyền truy cập KPI từ máy chủ Firestore!', 'success');
        } else if (res.errorMessage) {
          onNotify(res.errorMessage, 'error');
        } else {
          onNotify(
            `Tài khoản ${user.email} vẫn chưa được cấp quyền trên máy chủ Firestore.`,
            'info'
          );
        }
      } else {
        onRefreshKpiRole();
      }
    } finally {
      setIsCheckingRole(false);
    }
  };

  const handleSaveAssignment = async (
    payload: {
      title: string;
      description: string;
      priority: KpiPriority;
      startDate: string;
      dueDate: string;
      linkUrl?: string;
      attachments: KpiAttachment[];
      assignees: KpiAccount[];
    },
    onProgress?: (p: BatchAssignmentProgress) => void
  ) => {
    try {
      if (editingAssignment) {
        await updateKpiAssignmentByAdmin(user, editingAssignment, {
          title: payload.title,
          description: payload.description,
          priority: payload.priority,
          startDate: payload.startDate,
          dueDate: payload.dueDate,
          linkUrl: payload.linkUrl,
          attachments: payload.attachments,
        });
        onNotify('Đã cập nhật thông tin công việc lên đám mây Firestore.', 'success');
        setEditingAssignment(null);
        return;
      }

      let driveToken: string | null = null;
      if (
        hasDriveToken &&
        payload.attachments.some((a) => a.driveFileId && !a.driveFileId.startsWith('local_'))
      ) {
        driveToken = await onRequestDriveAccess(false, DRIVE_FILE_SCOPE);
      }

      const res = await createBatchAssignments(
        user,
        {
          title: payload.title,
          description: payload.description,
          priority: payload.priority,
          startDate: payload.startDate,
          dueDate: payload.dueDate,
          linkUrl: payload.linkUrl,
          attachments: payload.attachments,
          assignees: payload.assignees,
          driveAccessToken: driveToken,
        },
        onProgress
      );

      const shareNote =
        res.failedShareEmails.length > 0
          ? ` (${res.failedShareEmails.length} email không chia sẻ được trực tiếp, đã fallback link xem)`
          : '';
      onNotify(
        payload.assignees.length > 1
          ? `Đã giao việc theo đợt lên Firestore và bắn pop-up đích danh cho ${payload.assignees.length} cán bộ/giáo viên${shareNote}.`
          : `Đã giao công việc lên Firestore và gửi pop-up đích danh cho ${payload.assignees[0].fullName}${shareNote}.`,
        'success'
      );
    } catch (err) {
      onReportCloudError?.(err);
      setShowRulesPanel(true);
      onNotify(
        err instanceof Error ? err.message : 'Không thể lưu công việc lên đám mây Firestore.',
        'error'
      );
      throw err;
    }
  };

  const batchGroups = useMemo(() => {
    const map = new Map<string, KpiAssignment[]>();
    for (const a of filteredAssignments) {
      const key = a.batchId || `single:${a.id}`;
      const list = map.get(key) || [];
      list.push(a);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([key, items]) => {
      const lead = items[0];
      const approved = items.filter((i) => i.status === 'approved').length;
      const submitted = items.filter((i) => i.status === 'submitted').length;
      const accepted = items.filter((i) => i.status === 'accepted').length;
      const assigned = items.filter((i) => i.status === 'assigned').length;
      const rejected = items.filter((i) => i.status === 'rejected').length;
      return {
        key,
        isBatch: Boolean(lead.batchId) || items.length > 1,
        lead,
        items,
        total: items.length,
        approved,
        submitted,
        inProgress: accepted + assigned,
        rejected,
      };
    });
  }, [filteredAssignments]);

  const toggleBatchExpand = (key: string) => {
    setExpandedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDeleteAssignment = useCallback(
    async (assignment: KpiAssignment) => {
      const confirmed = window.confirm(
        `Bạn có chắc muốn xóa công việc "${assignment.title}" giao cho ${assignment.assigneeName}?`
      );
      if (!confirmed) return;
      try {
        await deleteKpiAssignment(user, assignment.id);
        onNotify('Đã xóa công việc trên đám mây Firestore.', 'info');
      } catch (err) {
        onReportCloudError?.(err);
        onNotify(
          err instanceof Error ? err.message : 'Không thể xóa công việc trên Firestore.',
          'error'
        );
      }
    },
    [user, onNotify, onReportCloudError]
  );

  const handleAcceptAssignment = useCallback(
    async (assignment: KpiAssignment) => {
      try {
        await acceptKpiAssignment(user, assignment);
        onNotify(`Đã tiếp nhận công việc "${assignment.title}".`, 'success');
      } catch (err) {
        onReportCloudError?.(err);
        onNotify(err instanceof Error ? err.message : 'Không thể tiếp nhận công việc.', 'error');
      }
    },
    [user, onNotify, onReportCloudError]
  );

  const handleEditAssignment = useCallback((assignment: KpiAssignment) => {
    setEditingAssignment(assignment);
    setShowAssignmentModal(true);
  }, []);

  const handleReviewAssignment = useCallback((assignment: KpiAssignment) => {
    setReviewingAssignment(assignment);
  }, []);

  const handleReportAssignment = useCallback((assignment: KpiAssignment) => {
    setReportingAssignment(assignment);
  }, []);

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, priorityFilter, assigneeFilter, periodFilter, pageSize]);

  const totalPages = useMemo(() => {
    if (pageSize <= 0) return 1;
    return Math.max(1, Math.ceil(filteredAssignments.length / pageSize));
  }, [filteredAssignments.length, pageSize]);

  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedAssignments = useMemo(() => {
    if (pageSize <= 0) return filteredAssignments;
    const start = (safeCurrentPage - 1) * pageSize;
    return filteredAssignments.slice(start, start + pageSize);
  }, [filteredAssignments, pageSize, safeCurrentPage]);

  const handleSubmitReport = async (
    assignment: KpiAssignment,
    report: {
      reportTitle?: string;
      progressPercent: number;
      reportContent: string;
      actualStartDate?: string;
      reportDate: string;
      reportLinkUrl?: string;
      attachments: KpiAttachment[];
    }
  ) => {
    try {
      await submitKpiProgressReport(user, assignment, {
        ...report,
        submittedAt: Date.now(),
      });
      onNotify('Đã gửi báo cáo tiến độ lên Hiệu trưởng.', 'success');
    } catch (err) {
      onReportCloudError?.(err);
      onNotify(
        err instanceof Error ? err.message : 'Không thể gửi báo cáo tiến độ lên Firestore.',
        'error'
      );
      throw err;
    }
  };

  const handleReviewDecision = async (
    assignment: KpiAssignment,
    decision: {
      decision: 'approved' | 'rejected';
      rejectionReason?: string;
      adminNote?: string;
      kpiScore?: number;
    }
  ) => {
    try {
      await reviewKpiAssignment(user, assignment, decision);
      onNotify(
        decision.decision === 'approved'
          ? `Đã chấp nhận kết quả (${decision.kpiScore} điểm KPI) và gửi thông báo tới ${assignment.assigneeName}.`
          : `Đã từ chối và gửi lý do yêu cầu làm lại tới ${assignment.assigneeName}.`,
        decision.decision === 'approved' ? 'success' : 'info'
      );
    } catch (err) {
      onReportCloudError?.(err);
      onNotify(
        err instanceof Error ? err.message : 'Không thể cập nhật kết quả duyệt lên Firestore.',
        'error'
      );
      throw err;
    }
  };

  const handleSaveAccount = async (
    payload: {
      email: string;
      fullName: string;
      position?: string;
      department?: string;
      role: KpiRole;
      isActive: boolean;
    },
    isNew: boolean
  ) => {
    try {
      await saveKpiAccount(user, payload, isNew);
      onNotify(
        isNew
          ? `Đã lưu tài khoản ${payload.fullName} (${payload.email}) lên đám mây Firestore.`
          : `Đã cập nhật tài khoản ${payload.fullName} trên Firestore.`,
        'success'
      );
      setEditingAccount(null);
    } catch (err) {
      onReportCloudError?.(err);
      setShowRulesPanel(true);
      onNotify(
        err instanceof Error ? err.message : 'Không thể lưu tài khoản lên Firestore.',
        'error'
      );
      throw err;
    }
  };

  const handleToggleAccountActive = async (acc: KpiAccount) => {
    if (normalizeEmail(acc.email) === normalizeEmail(user.email)) {
      onNotify('Không thể tự khóa tài khoản đang đăng nhập.', 'error');
      return;
    }
    const nextActive = !isAccountActive(acc);
    try {
      await saveKpiAccount(
        user,
        {
          email: acc.email,
          fullName: acc.fullName,
          position: acc.position,
          department: acc.department,
          role: acc.role,
          isActive: nextActive,
        },
        false
      );
      onNotify(
        nextActive
          ? `Đã mở lại quyền cho ${acc.fullName} trên Firestore.`
          : `Đã tạm khóa quyền truy cập của ${acc.fullName} trên Firestore.`,
        'info'
      );
    } catch (err) {
      onReportCloudError?.(err);
      onNotify(
        err instanceof Error ? err.message : 'Không thể cập nhật trạng thái tài khoản.',
        'error'
      );
    }
  };

  const handleDeleteAccount = async (acc: KpiAccount) => {
    if (normalizeEmail(acc.email) === normalizeEmail(user.email)) {
      onNotify('Không thể tự xóa tài khoản của chính mình.', 'error');
      return;
    }
    const ok = window.confirm(`Xóa tài khoản ${acc.fullName} (${acc.email}) khỏi hệ thống KPI?`);
    if (!ok) return;
    try {
      await deleteKpiAccount(user, acc.email);
      onNotify(`Đã xóa tài khoản ${acc.email} trên Firestore.`, 'info');
    } catch (err) {
      onReportCloudError?.(err);
      onNotify(
        err instanceof Error ? err.message : 'Không thể xóa tài khoản trên Firestore.',
        'error'
      );
    }
  };

  // ==================== AUTH GATE ====================
  if (!isAuthenticated || !user.email) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-12 text-center max-w-2xl mx-auto mt-6 space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-red-50 text-[#C1272D] flex items-center justify-center mx-auto">
          <ClipboardList className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Tiến độ công việc &amp; Đánh giá KPI Nhà trường
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Đăng nhập bằng tài khoản Google (Gmail) để xem công việc Hiệu trưởng giao, gửi báo cáo tiến độ, nhận thông báo pop-up đích danh và xuất báo cáo đánh giá KPI theo tháng / quý.
          </p>
        </div>
        <div className="pt-1">
          <button
            type="button"
            disabled={isSigningIn}
            onClick={onRequestGoogleSignIn}
            className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 disabled:cursor-not-allowed text-sm font-bold text-white transition-colors"
          >
            {isSigningIn ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LogIn className="w-4 h-4" />
            )}
            <span>
              {isSigningIn ? 'Đang mở đăng nhập Google...' : 'Đăng nhập bằng tài khoản Google'}
            </span>
          </button>
          <p className="text-[11px] text-slate-500 mt-3 max-w-md mx-auto leading-relaxed">
            Hỗ trợ tự động phân quyền cho Admin hệ thống, Hiệu trưởng (Admin) và Cán bộ/Giáo viên (User) theo tài khoản Google.
          </p>
        </div>
        <p className="text-xs text-slate-400">
          Các phân hệ Lịch Khmer, Quản lý công việc cá nhân và Quản lý văn bản vẫn hoạt động bình thường.
        </p>
      </div>
    );
  }

  // ==================== LOADING ====================
  if (isLoadingKpi) {
    return (
      <div className="space-y-4">
        <div className="h-20 bg-white rounded-2xl border border-slate-200 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white rounded-2xl border border-slate-200 animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white rounded-2xl border border-slate-200 animate-pulse" />
      </div>
    );
  }

  // ==================== UNAUTHORIZED / SYNC ERROR / NOT YET PROVISIONED ====================
  if (!kpiRole || (kpiAccount && !isAccountActive(kpiAccount))) {
    const normalizedCurrentEmail = normalizeEmail(user.email);
    const isLocked = Boolean(kpiAccount && !isAccountActive(kpiAccount));
    const hasCloudError = Boolean(cloudSyncStatus === 'error' || cloudErrorCode || cloudErrorMessage);
    const isOfflineAuth = !hasCloudError && cloudSyncStatus === 'offline';

    const title = isLocked
      ? 'Tài khoản tạm thời bị khóa quyền KPI'
      : hasCloudError
      ? 'Không thể kiểm tra quyền KPI trên máy chủ Firestore'
      : isOfflineAuth
      ? 'Chưa kết nối xác thực đám mây Firebase Auth'
      : 'Chưa được cấp quyền tham gia phân hệ Tiến độ công việc & KPI';

    const iconBg = isLocked
      ? 'bg-amber-50 text-amber-700'
      : hasCloudError
      ? 'bg-red-50 text-[#C1272D]'
      : isOfflineAuth
      ? 'bg-slate-100 text-slate-700'
      : 'bg-amber-50 text-amber-700';

    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 max-w-2xl mx-auto mt-6 space-y-5 text-center">
        <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${iconBg}`}>
          {hasCloudError ? (
            <AlertTriangle className="w-7 h-7" />
          ) : isOfflineAuth ? (
            <CloudOff className="w-7 h-7" />
          ) : (
            <ShieldCheck className="w-7 h-7" />
          )}
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isLocked ? (
              <>
                Tài khoản Google <strong className="font-mono text-slate-900">{normalizedCurrentEmail}</strong> hiện đang bị tạm khóa quyền truy cập. Vui lòng liên hệ Hiệu trưởng (Admin) để mở lại.
              </>
            ) : hasCloudError ? (
              <>
                Hệ thống gặp lỗi khi đối chiếu quyền của <strong className="font-mono text-slate-900">{normalizedCurrentEmail}</strong> với máy chủ Firestore. Đây là lỗi kết nối hoặc quy tắc bảo mật, không có nghĩa là bạn chưa được cấp quyền.
              </>
            ) : isOfflineAuth ? (
              <>
                Phiên xác thực đám mây Firebase Auth cho <strong className="font-mono text-slate-900">{normalizedCurrentEmail}</strong> chưa sẵn sàng. Vui lòng đăng xuất và đăng nhập lại bằng Google, sau đó bấm kiểm tra lại.
              </>
            ) : (
              <>
                Máy chủ Firestore xác nhận tài khoản <strong className="font-mono text-slate-900">{normalizedCurrentEmail}</strong> chưa có trong danh sách cấp quyền KPI. Nếu bạn là Giáo viên/Nhân viên, vui lòng liên hệ Hiệu trưởng kiểm tra lại email đã thêm. Nếu bạn là Hiệu trưởng, vui lòng liên hệ Admin hệ thống (
                <strong className="font-mono text-slate-900">{PRIMARY_SYSTEM_ADMIN_EMAIL}</strong>).
              </>
            )}
          </p>
        </div>

        {hasCloudError && (
          <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-left space-y-2.5 text-xs text-red-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-[#C1272D] shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold">
                  {canSeeDiagnostics
                    ? `Lỗi đồng bộ Firestore (${cloudErrorCode || 'error'})`
                    : 'Không thể kết nối máy chủ đồng bộ'}
                </p>
                <p className="leading-relaxed">
                  {canSeeDiagnostics
                    ? cloudErrorMessage || 'Không thể kiểm tra quyền từ máy chủ Firestore.'
                    : 'Hệ thống đang tạm gián đoạn kết nối. Vui lòng bấm "Thử kết nối lại" sau ít giây hoặc báo Hiệu trưởng nếu sự cố tiếp diễn.'}
                </p>
              </div>
            </div>
            {canSeeDiagnostics ? (
              <>
                {renderDiagnosticBar()}
                <FirestoreRulesActions onNotify={onNotify} />
              </>
            ) : (
              <div>
                <button
                  type="button"
                  disabled={isCheckingRole}
                  onClick={() => void handleCheckRoleNow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-bold text-[#C1272D] hover:bg-red-50 disabled:opacity-60 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isCheckingRole ? 'animate-spin' : ''}`} />
                  <span>Thử kết nối lại</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            disabled={isCheckingRole}
            onClick={() => void handleCheckRoleNow()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-sm font-bold text-white transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${isCheckingRole ? 'animate-spin' : ''}`} />
            <span>{isCheckingRole ? 'Đang kiểm tra máy chủ...' : 'Kiểm tra lại quyền ngay'}</span>
          </button>
          {isOfflineAuth && (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={onRequestGoogleSignIn}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-sm font-bold text-white transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>Đăng nhập lại Google</span>
            </button>
          )}
        </div>

        <p className="text-xs text-slate-400">
          Bạn vẫn có thể sử dụng bình thường 3 phân hệ: Lịch Khmer, Quản lý công việc và Quản lý văn bản.
        </p>
      </div>
    );
  }

  const activeAccountProfile: Pick<KpiAccount, 'fullName' | 'email' | 'position' | 'department'> = {
    fullName: kpiAccount?.fullName || user.name || 'Người dùng',
    email: normalizeEmail(user.email),
    position: kpiAccount?.position || (isAdmin ? 'Hiệu trưởng' : 'Cán bộ / Giáo viên'),
    department: kpiAccount?.department || (isAdmin ? 'Ban Giám hiệu' : undefined),
  };

  // ==================== STRICT SYSTEM ADMIN VIEW (ONLY kpi_principals) ====================
  if (isSystemAdmin) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#C1272D] mb-1">
              Quản trị hệ thống (System Admin) · {normalizeEmail(user.email)}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Quản lý tài khoản Hiệu trưởng
              </h1>
              {cloudSyncStatus === 'error' ? (
                <button
                  type="button"
                  onClick={() => setShowRulesPanel((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 border border-red-200 text-[11px] font-bold text-[#C1272D] hover:bg-red-100 transition-colors"
                >
                  <CloudOff className="w-3.5 h-3.5" />
                  <span>Lỗi đồng bộ Firestore ({cloudErrorCode || 'error'})</span>
                </button>
              ) : isSyncing || cloudSyncStatus === 'syncing' ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600">
                  <Loader2 className="w-3 h-3 animate-spin text-[#C1272D]" />
                  <span>Đang đồng bộ Firestore...</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Đám mây Firestore: Cô lập đa cấp</span>
                </span>
              )}
            </div>
            <p className="text-sm text-slate-500 mt-1">
              Cấp phép, chỉnh sửa, tạm khóa hoặc xóa tài khoản Hiệu trưởng (Admin). Dữ liệu nội bộ từng trường được cô lập hoàn toàn.
            </p>
          </div>
        </div>

        {(syncNotice || cloudSyncStatus === 'error' || showRulesPanel) && (
          <div
            className={`rounded-xl border px-4 py-3 space-y-2.5 text-xs ${
              cloudSyncStatus === 'error'
                ? 'border-red-200 bg-red-50/90 text-red-900'
                : 'border-amber-200 bg-amber-50/90 text-amber-900'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    cloudSyncStatus === 'error' ? 'text-[#C1272D]' : 'text-amber-600'
                  }`}
                />
                <span className="leading-relaxed">
                  {cloudErrorMessage ||
                    syncNotice ||
                    'Kiểm tra và Publish firestore.rules mới nhất lên Firebase Console để kích hoạt cô lập đa cấp.'}
                </span>
              </div>
              {(onDismissSyncNotice || showRulesPanel) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowRulesPanel(false);
                    onDismissSyncNotice?.();
                  }}
                  className="text-[11px] font-bold hover:underline shrink-0"
                >
                  Ẩn
                </button>
              )}
            </div>
            {renderDiagnosticBar()}
            <FirestoreRulesActions onNotify={onNotify} />
          </div>
        )}

        <Suspense fallback={<TabLoadingFallback label="Đang mở Quản trị tài khoản Hiệu trưởng..." />}>
          <LazySystemAdminPanel
            systemAdminUser={user}
            allAccounts={kpiAccounts}
            onNotify={onNotify}
          />
        </Suspense>
      </div>
    );
  }

  // ==================== MAIN AUTHENTICATED VIEW (PRINCIPAL / STAFF) ====================
  return (
    <div className="space-y-6">
      {/* Header & Role Context */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#C1272D] mb-1">
            {isAdmin
              ? 'Quản trị Hiệu trưởng (Admin)'
              : 'Không gian Cán bộ / Giáo viên (User)'}
            {activeAccountProfile.department ? ` · ${activeAccountProfile.department}` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Tiến độ công việc &amp; Đánh giá KPI
            </h1>
            {cloudSyncStatus === 'error' ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 border border-red-200 text-[11px] font-bold text-[#C1272D]">
                <CloudOff className="w-3.5 h-3.5" />
                <span>Gián đoạn đồng bộ ({cloudErrorCode || 'error'})</span>
              </span>
            ) : cloudSyncStatus === 'offline' ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                <CloudOff className="w-3.5 h-3.5" />
                <span>Chưa kết nối Firebase Auth</span>
              </span>
            ) : isSyncing || cloudSyncStatus === 'syncing' ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600">
                <Loader2 className="w-3 h-3 animate-spin text-[#C1272D]" />
                <span>Đang đồng bộ Firestore...</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
                <Cloud className="w-3.5 h-3.5" />
                <span>Đám mây Firestore: Đang đồng bộ thời gian thực</span>
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 mt-1">
            {isAdmin
              ? 'Giao việc đích danh, kiểm tra báo cáo tiến độ, phê duyệt kết quả và xếp hạng KPI trong đơn vị.'
              : 'Theo dõi công việc được Hiệu trưởng giao, nộp báo cáo minh chứng và xuất báo cáo KPI cá nhân.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setEditingAssignment(null);
                setShowAssignmentModal(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-sm font-bold text-white transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Giao việc mới</span>
            </button>
          )}
        </div>
      </div>

      {/* Firestore sync error banner — technical Rules controls are strictly gated to System Admin */}
      {(syncNotice || cloudSyncStatus === 'error') && (
        <div
          className={`rounded-xl border px-4 py-3 space-y-2.5 text-xs ${
            cloudSyncStatus === 'error'
              ? 'border-red-200 bg-red-50/90 text-red-900'
              : 'border-amber-200 bg-amber-50/90 text-amber-900'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  cloudSyncStatus === 'error' ? 'text-[#C1272D]' : 'text-amber-600'
                }`}
              />
              <span className="leading-relaxed">
                {cloudErrorMessage ||
                  syncNotice ||
                  'Hệ thống đang tạm gián đoạn đồng bộ dữ liệu. Vui lòng bấm "Thử kết nối lại" hoặc liên hệ Admin hệ thống nếu sự cố kéo dài.'}
              </span>
            </div>
            {onDismissSyncNotice && (
              <button
                type="button"
                onClick={() => {
                  setShowRulesPanel(false);
                  onDismissSyncNotice?.();
                }}
                className="text-[11px] font-bold hover:underline shrink-0"
              >
                Ẩn
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canSeeDiagnostics && (
              <div className="w-full space-y-2">
                {renderDiagnosticBar()}
                <FirestoreRulesActions onNotify={onNotify} />
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                onRefreshKpiRole();
                void handleCheckRoleNow();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-bold text-[#C1272D] hover:bg-red-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCheckingRole ? 'animate-spin' : ''}`} />
              <span>Thử kết nối lại</span>
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
        {isAdmin ? (
          <>
            <button
              type="button"
              onClick={() => setAdminTab('assignments')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                adminTab === 'assignments'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Giao việc &amp; Theo dõi</span>
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('accounts')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                adminTab === 'accounts'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Quản lý nhân sự ({kpiAccounts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('analytics')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                adminTab === 'analytics'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Tổng hợp &amp; Báo cáo KPI</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setUserTab('assignments')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                userTab === 'assignments'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Công việc được giao ({kpiAssignments.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setUserTab('analytics')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                userTab === 'analytics'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Xem &amp; Báo cáo KPI</span>
            </button>
          </>
        )}
      </div>

      {/* ==================== TAB: ANALYTICS ==================== */}
      {((isAdmin && adminTab === 'analytics') || (isUser && userTab === 'analytics')) && (
        <Suspense fallback={<TabLoadingFallback label="Đang tải biểu đồ thống kê KPI..." />}>
          <LazyKpiAnalyticsPanel
            mode={isAdmin ? 'admin' : 'user'}
            currentAccount={activeAccountProfile}
            allAccounts={kpiAccounts}
            assignments={kpiAssignments}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {/* ==================== TAB: ADMIN ACCOUNTS ==================== */}
      {isAdmin && adminTab === 'accounts' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Danh sách tài khoản Google được cấp quyền KPI
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chỉ những Gmail trong danh sách này và đang mở quyền mới truy cập được phân hệ Tiến độ công việc.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingAccount(null);
                setShowAccountModal(true);
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              <span>Thêm User (Gmail)</span>
            </button>
          </div>

          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[740px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Họ và tên</th>
                  <th className="py-3 px-4">Email Google (Gmail)</th>
                  <th className="py-3 px-4">Chức vụ / Tổ CM</th>
                  <th className="py-3 px-4 text-center">Vai trò</th>
                  <th className="py-3 px-4 text-center">Trạng thái</th>
                  <th className="py-3 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {kpiAccounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900">{acc.fullName}</td>
                    <td className="py-3 px-4 font-mono text-slate-600">{acc.email}</td>
                    <td className="py-3 px-4 text-slate-600">
                      {acc.position || '—'}
                      {acc.department ? ` · ${acc.department}` : ''}
                    </td>
                    <td className="py-3 px-4 text-center font-semibold">
                      {acc.role === 'admin' ? (
                        <span className="text-[#C1272D]">Hiệu trưởng (Admin)</span>
                      ) : (
                        <span className="text-slate-700">User</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`font-semibold ${
                          isAccountActive(acc) ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {isAccountActive(acc) ? 'Đang hoạt động' : 'Tạm khóa'}
                      </span>
                      <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        {acc.activatedAt || acc.lastLoginAt
                          ? `Đã kích hoạt (${new Date(acc.activatedAt || acc.lastLoginAt!).toLocaleDateString('vi-VN')})`
                          : 'Chưa đăng nhập'}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccount(acc);
                            setShowAccountModal(true);
                          }}
                          title="Chỉnh sửa"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleAccountActive(acc)}
                          title={acc.isActive ? 'Tạm khóa' : 'Mở lại quyền'}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50"
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAccount(acc)}
                          title="Xóa tài khoản"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#C1272D] hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {kpiAccounts.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      Chưa có tài khoản nào. Nhấn <strong>Thêm User (Gmail)</strong> để bắt đầu cấp quyền.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB: ASSIGNMENTS (BOTH ADMIN & USER) ==================== */}
      {((isAdmin && adminTab === 'assignments') || (isUser && userTab === 'assignments')) && (
        <div className="space-y-5">
          {/* Quick Stats Row (4 cards) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`text-left bg-white rounded-2xl border p-4 sm:p-5 transition-colors ${
                statusFilter === 'all' ? 'border-[#C1272D]' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                {isAdmin ? 'Tổng việc đã giao' : 'Tổng việc được giao'}
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-mono tabular-nums mt-1">
                {quickCounts.total}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('accepted')}
              className={`text-left bg-white rounded-2xl border p-4 sm:p-5 transition-colors ${
                statusFilter === 'accepted' ? 'border-blue-500' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">Chờ tiếp nhận / Đang làm</p>
              <p className="text-2xl sm:text-3xl font-extrabold text-blue-700 font-mono tabular-nums mt-1">
                {quickCounts.active}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('submitted')}
              className={`text-left bg-white rounded-2xl border p-4 sm:p-5 transition-colors ${
                statusFilter === 'submitted' ? 'border-amber-500' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                {isAdmin ? 'Chờ Hiệu trưởng duyệt' : 'Đang chờ duyệt'}
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold text-amber-700 font-mono tabular-nums mt-1">
                {quickCounts.submitted}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('approved')}
              className={`text-left bg-white rounded-2xl border p-4 sm:p-5 transition-colors ${
                statusFilter === 'approved' ? 'border-emerald-500' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                Đã hoàn thành (Chấp nhận)
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold text-emerald-700 font-mono tabular-nums mt-1">
                {quickCounts.approved}
              </p>
            </button>
          </div>

          {/* Search & Filters */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên công việc, nội dung hoặc cán bộ..."
                className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm text-slate-900"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <select
                  value={assigneeFilter}
                  onChange={(e) => setAssigneeFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                >
                  <option value="all">Tất cả nhân sự</option>
                  {userAccounts.map((u) => (
                    <option key={u.id} value={u.email}>
                      {u.fullName}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | KpiAssignmentStatus)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="all">Tất cả trạng thái</option>
                <option value="assigned">Chờ tiếp nhận</option>
                <option value="accepted">Đang thực hiện</option>
                <option value="submitted">Chờ duyệt</option>
                <option value="rejected">Bị từ chối</option>
                <option value="approved">Đã chấp nhận</option>
              </select>

              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as 'all' | KpiPriority)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="all">Mọi mức ưu tiên</option>
                <option value="high">Cao</option>
                <option value="medium">Trung bình</option>
                <option value="low">Thấp</option>
              </select>

              <select
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="all">Mọi thời gian</option>
                <option value={`m:${now.month}`}>Tháng này (T{now.month}/{now.year})</option>
                <option value={`q:${Math.floor((now.month - 1) / 3) + 1}`}>
                  Quý này (Q{Math.floor((now.month - 1) / 3) + 1}/{now.year})
                </option>
              </select>

              {isAdmin && (
                <div className="inline-flex items-center p-0.5 rounded-xl border border-slate-200 bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setViewMode('individual')}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      viewMode === 'individual'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    Từng việc lẻ
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('batch')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      viewMode === 'batch'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Gom theo đợt giao</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Assignment Cards List */}
          {filteredAssignments.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
              <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                {kpiAssignments.length === 0
                  ? isAdmin
                    ? 'Chưa có công việc nào được giao.'
                    : 'Bạn chưa có công việc nào được Hiệu trưởng giao.'
                  : 'Không tìm thấy công việc phù hợp với bộ lọc hiện tại.'}
              </p>
              {isAdmin && kpiAssignments.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingAssignment(null);
                    setShowAssignmentModal(true);
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white"
                >
                  <Plus className="w-4 h-4" />
                  <span>Giao công việc đầu tiên</span>
                </button>
              )}
            </div>
          ) : isAdmin && viewMode === 'batch' ? (
            <div className="space-y-4">
              {batchGroups.map((group) => {
                const expanded = expandedBatchIds.has(group.key);
                const pct = group.total > 0 ? Math.round((group.approved / group.total) * 100) : 0;
                return (
                  <article
                    key={group.key}
                    className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleBatchExpand(group.key)}
                      className="w-full text-left p-5 hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className="inline-flex items-center gap-1 font-bold text-[#C1272D]">
                            <Layers className="w-3.5 h-3.5" />
                            {group.isBatch ? `Đợt giao ${group.total} người` : 'Giao cá nhân'}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                            <Flag className={`w-3.5 h-3.5 ${group.lead.priority === 'high' ? 'text-[#C1272D]' : group.lead.priority === 'medium' ? 'text-amber-600' : 'text-slate-400'}`} />
                            Ưu tiên {PRIORITY_LABELS[group.lead.priority]}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-600 tabular-nums">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            {safeFormatDate(group.lead.startDate)} – {safeFormatDate(group.lead.dueDate)}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 leading-snug">
                          {group.lead.title}
                        </h3>
                        <p className="text-xs text-slate-600 tabular-nums">
                          <strong className="text-emerald-700">Đã xong {group.approved}/{group.total} người</strong>
                          <span className="mx-1.5 text-slate-300">•</span>
                          <span className="text-amber-700 font-semibold">Chờ duyệt {group.submitted}</span>
                          <span className="mx-1.5 text-slate-300">•</span>
                          <span className="text-blue-700 font-semibold">Đang làm {group.inProgress}</span>
                          {group.rejected > 0 && (
                            <>
                              <span className="mx-1.5 text-slate-300">•</span>
                              <span className="text-[#C1272D] font-semibold">Bị từ chối {group.rejected}</span>
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="w-32 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className="text-slate-500">Tiến độ đợt</span>
                            <span className="font-bold text-slate-900">{pct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 rounded-full transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                        {expanded ? (
                          <ChevronUp className="w-5 h-5 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-5 h-5 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {expanded && (
                      <div className="border-t border-slate-200 divide-y divide-slate-100 bg-slate-50/40">
                        {group.items.map((item) => (
                          <div
                            key={item.id}
                            className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-slate-900 truncate">
                                {item.assigneeName}{' '}
                                <span className="font-normal font-mono text-slate-500">
                                  ({item.assigneeEmail})
                                </span>
                              </p>
                              <p className="text-slate-600 mt-0.5 tabular-nums">
                                <span className={`font-semibold ${STATUS_STYLE_MAP[item.status]}`}>
                                  {STATUS_LABELS[item.status]}
                                </span>
                                {item.latestReport && (
                                  <span className="ml-2">
                                    · Báo cáo {item.latestReport.progressPercent}% ({safeFormatDate(item.latestReport.reportDate)})
                                  </span>
                                )}
                                {item.status === 'approved' && typeof item.latestReview?.kpiScore === 'number' && (
                                  <span className="ml-2 font-bold text-emerald-700 font-mono">
                                    · {item.latestReview.kpiScore}/100đ KPI
                                  </span>
                                )}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setReviewingAssignment(item)}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold text-white ${
                                  item.status === 'submitted'
                                    ? 'bg-[#C1272D] hover:bg-[#A02025]'
                                    : 'bg-slate-800 hover:bg-slate-900'
                                }`}
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{item.status === 'submitted' ? 'Duyệt ngay' : 'Chi tiết'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteAssignment(item)}
                                title="Xóa riêng người này"
                                className="p-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-[#C1272D]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              {paginatedAssignments.map((assignment) => (
                <KpiAssignmentCard
                  key={assignment.id}
                  assignment={assignment}
                  isAdmin={isAdmin}
                  isUser={isUser}
                  onEdit={handleEditAssignment}
                  onDelete={handleDeleteAssignment}
                  onReview={handleReviewAssignment}
                  onAccept={handleAcceptAssignment}
                  onReport={handleReportAssignment}
                />
              ))}

              {/* Pagination bar — keeps DOM lightweight at 20 rows/page default */}
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    Hiển thị{' '}
                    <strong className="font-mono text-slate-900">
                      {pageSize > 0
                        ? `${(safeCurrentPage - 1) * pageSize + 1}–${Math.min(
                            safeCurrentPage * pageSize,
                            filteredAssignments.length
                          )}`
                        : filteredAssignments.length}
                    </strong>{' '}
                    / <strong className="font-mono text-slate-900">{filteredAssignments.length}</strong> công việc
                  </span>
                  <span className="text-slate-300" aria-hidden="true">|</span>
                  <label className="inline-flex items-center gap-1.5">
                    <span>Mỗi trang:</span>
                    <select
                      value={pageSize}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                      className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                    >
                      <option value={20}>20</option>
                      <option value={40}>40</option>
                      <option value={50}>50</option>
                      <option value={0}>Tất cả</option>
                    </select>
                  </label>
                </div>

                {pageSize > 0 && totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeCurrentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 font-semibold text-slate-700"
                    >
                      Trước
                    </button>
                    <span className="px-2 font-mono font-semibold text-slate-800 tabular-nums">
                      {safeCurrentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeCurrentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 font-semibold text-slate-700"
                    >
                      Sau
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODALS ==================== */}
      <AnimatePresence>
        {showAssignmentModal && isAdmin && (
          <AssignmentFormModal
            adminUser={user}
            userAccounts={kpiAccounts}
            editingAssignment={editingAssignment}
            hasDriveToken={hasDriveToken}
            onRequestDriveAccess={onRequestDriveAccess}
            onSave={handleSaveAssignment}
            onClose={() => {
              setShowAssignmentModal(false);
              setEditingAssignment(null);
            }}
            onNotify={onNotify}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reviewingAssignment && isAdmin && (
          <ReviewAssignmentModal
            assignment={reviewingAssignment}
            onDecision={(decision) => handleReviewDecision(reviewingAssignment, decision)}
            onClose={() => setReviewingAssignment(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reportingAssignment && isUser && (
          <UserReportModal
            user={user}
            assignment={reportingAssignment}
            hasDriveToken={hasDriveToken}
            onRequestDriveAccess={onRequestDriveAccess}
            onSubmit={(report) => handleSubmitReport(reportingAssignment, report)}
            onClose={() => setReportingAssignment(null)}
            onNotify={onNotify}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showAccountModal && isAdmin && (
          <AccountFormModal
            editingAccount={editingAccount}
            onSave={handleSaveAccount}
            onClose={() => {
              setShowAccountModal(false);
              setEditingAccount(null);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
