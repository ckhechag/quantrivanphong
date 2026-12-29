import React, { useEffect, useMemo, useState } from 'react';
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
  PRIORITY_LABELS,
  STATUS_LABELS,
  acceptKpiAssignment,
  bootstrapFirstPrincipalAdmin,
  checkIfAnyKpiAccountExists,
  createBatchAssignments,
  deleteKpiAccount,
  deleteKpiAssignment,
  isPrincipalAdminEmail,
  normalizeEmail,
  openSafeExternalLink,
  reviewKpiAssignment,
  saveKpiAccount,
  submitKpiProgressReport,
  updateKpiAssignmentByAdmin,
} from '../services/kpiService';
import { DRIVE_FILE_SCOPE } from '../services/authService';
import { getVietnamDateParts, safeFormatDate } from '../utils/dateUtils';
import {
  AccountFormModal,
  AssignmentFormModal,
  KpiAttachmentList,
  ReviewAssignmentModal,
  UserReportModal,
} from './kpi/KpiModals';
import { KpiAnalyticsPanel } from './kpi/KpiAnalyticsPanel';
import { SystemAdminPanel } from './SystemAdminPanel';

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
  isSigningIn?: boolean;
  focusAssignmentId: string | null;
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
  isSigningIn = false,
  focusAssignmentId,
  onClearFocusAssignment,
  onRequestGoogleSignIn,
  onRequestDriveAccess,
  onRefreshKpiRole,
  onNotify,
}) => {
  const now = useMemo(() => getVietnamDateParts(), []);
  const isSystemAdmin = systemRole === 'system_admin';
  const isAdmin = kpiRole === 'admin' || isSystemAdmin;
  const isUser = kpiRole === 'user' && !isSystemAdmin;

  // Admin sub-tabs: assignments | accounts | analytics | system_admin
  // User sub-tabs: assignments | analytics
  const [adminTab, setAdminTab] = useState<'assignments' | 'accounts' | 'analytics' | 'system_admin'>('assignments');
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

  // Modals
  const [showAssignmentModal, setShowAssignmentModal] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<KpiAssignment | null>(null);
  const [reviewingAssignment, setReviewingAssignment] = useState<KpiAssignment | null>(null);
  const [reportingAssignment, setReportingAssignment] = useState<KpiAssignment | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [editingAccount, setEditingAccount] = useState<KpiAccount | null>(null);

  // Bootstrap check when unauthorized
  const [canBootstrap, setCanBootstrap] = useState(false);
  const [isBootstrapping, setIsBootstrapping] = useState(false);

  useEffect(() => {
    if (!isAuthenticated || kpiRole) {
      setCanBootstrap(false);
      return;
    }
    let active = true;
    if (isPrincipalAdminEmail(user.email)) {
      setCanBootstrap(true);
      return;
    }
    void checkIfAnyKpiAccountExists(user).then((exists) => {
      if (active) setCanBootstrap(!exists);
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated, kpiRole, user]);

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

  const handleBootstrapAdmin = async () => {
    setIsBootstrapping(true);
    try {
      await bootstrapFirstPrincipalAdmin(user);
      onNotify('Đã thiết lập tài khoản của bạn làm Quản trị viên (Hiệu trưởng).', 'success');
      onRefreshKpiRole();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể khởi tạo quyền Hiệu trưởng.', 'error');
    } finally {
      setIsBootstrapping(false);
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
      onNotify('Đã cập nhật thông tin công việc.', 'success');
      setEditingAssignment(null);
      return;
    }

    let driveToken: string | null = null;
    if (hasDriveToken && payload.attachments.some((a) => a.driveFileId && !a.driveFileId.startsWith('local_'))) {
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
        ? `Đã giao việc theo đợt và bắn pop-up đích danh cho ${payload.assignees.length} cán bộ/giáo viên${shareNote}.`
        : `Đã giao công việc và gửi pop-up đích danh cho ${payload.assignees[0].fullName}${shareNote}.`,
      'success'
    );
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

  const handleDeleteAssignment = async (assignment: KpiAssignment) => {
    const confirmed = window.confirm(
      `Bạn có chắc muốn xóa công việc "${assignment.title}" giao cho ${assignment.assigneeName}?`
    );
    if (!confirmed) return;
    await deleteKpiAssignment(user, assignment.id);
    onNotify('Đã xóa công việc.', 'info');
  };

  const handleAcceptAssignment = async (assignment: KpiAssignment) => {
    try {
      await acceptKpiAssignment(user, assignment);
      onNotify(`Đã tiếp nhận công việc "${assignment.title}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tiếp nhận công việc.', 'error');
    }
  };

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
    await submitKpiProgressReport(user, assignment, {
      ...report,
      submittedAt: Date.now(),
    });
    onNotify('Đã gửi báo cáo tiến độ lên Hiệu trưởng.', 'success');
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
    await reviewKpiAssignment(user, assignment, decision);
    onNotify(
      decision.decision === 'approved'
        ? `Đã chấp nhận kết quả (${decision.kpiScore} điểm KPI) và gửi thông báo tới ${assignment.assigneeName}.`
        : `Đã từ chối và gửi lý do yêu cầu làm lại tới ${assignment.assigneeName}.`,
      decision.decision === 'approved' ? 'success' : 'info'
    );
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
    await saveKpiAccount(user, payload, isNew);
    onNotify(
      isNew
        ? `Đã thêm tài khoản ${payload.fullName} (${payload.email}).`
        : `Đã cập nhật tài khoản ${payload.fullName}.`,
      'success'
    );
    setEditingAccount(null);
  };

  const handleToggleAccountActive = async (acc: KpiAccount) => {
    if (normalizeEmail(acc.email) === normalizeEmail(user.email)) {
      onNotify('Không thể tự khóa tài khoản đang đăng nhập.', 'error');
      return;
    }
    await saveKpiAccount(
      user,
      {
        email: acc.email,
        fullName: acc.fullName,
        position: acc.position,
        department: acc.department,
        role: acc.role,
        isActive: !acc.isActive,
      },
      false
    );
    onNotify(
      acc.isActive ? `Đã tạm khóa quyền truy cập của ${acc.fullName}.` : `Đã mở lại quyền cho ${acc.fullName}.`,
      'info'
    );
  };

  const handleDeleteAccount = async (acc: KpiAccount) => {
    if (normalizeEmail(acc.email) === normalizeEmail(user.email)) {
      onNotify('Không thể tự xóa tài khoản của chính mình.', 'error');
      return;
    }
    const ok = window.confirm(`Xóa tài khoản ${acc.fullName} (${acc.email}) khỏi hệ thống KPI?`);
    if (!ok) return;
    await deleteKpiAccount(user, acc.email);
    onNotify(`Đã xóa tài khoản ${acc.email}.`, 'info');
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

  // ==================== UNAUTHORIZED / NOT YET PROVISIONED ====================
  if (!kpiRole || (kpiAccount && !kpiAccount.isActive)) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 max-w-2xl mx-auto mt-6 space-y-5 text-center">
        <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900">
            {kpiAccount && !kpiAccount.isActive
              ? 'Tài khoản tạm thời bị khóa quyền KPI'
              : 'Chưa được cấp quyền tham gia phân hệ Tiến độ công việc & KPI'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {kpiAccount && !kpiAccount.isActive ? (
              <>
                Tài khoản Google <strong className="text-slate-900">{user.email}</strong> hiện đang bị tạm khóa quyền truy cập. Vui lòng liên hệ Hiệu trưởng (Admin) để mở lại.
              </>
            ) : (
              <>
                Tài khoản Google <strong className="text-slate-900">{user.email}</strong> chưa được Hiệu trưởng (Admin) cấp quyền tham gia phân hệ Tiến độ công việc &amp; KPI. Vui lòng liên hệ Quản trị viên để được thêm tài khoản.
              </>
            )}
          </p>
        </div>

        {canBootstrap && !kpiAccount && (
          <div className="p-4 rounded-xl bg-red-50/70 border border-red-200 space-y-3">
            <p className="text-xs text-red-900 leading-relaxed">
              Hệ thống nhận diện bạn là chủ sở hữu hoặc chưa có Quản trị viên KPI nào được khởi tạo. Bạn có thể thiết lập tài khoản hiện tại làm Hiệu trưởng (Admin).
            </p>
            <button
              type="button"
              onClick={() => void handleBootstrapAdmin()}
              disabled={isBootstrapping}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-sm font-bold text-white transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {isBootstrapping
                  ? 'Đang thiết lập...'
                  : 'Thiết lập tài khoản này làm Quản trị viên (Hiệu trưởng)'}
              </span>
            </button>
          </div>
        )}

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

  // ==================== MAIN AUTHENTICATED VIEW ====================
  return (
    <div className="space-y-6">
      {/* Header & Role Context */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#C1272D] mb-1">
            {isSystemAdmin
              ? 'Chủ sở hữu / Admin hệ thống (System Admin)'
              : isAdmin
              ? 'Quản trị Hiệu trưởng (Admin)'
              : 'Không gian Cán bộ / Giáo viên (User)'}
            {activeAccountProfile.department ? ` · ${activeAccountProfile.department}` : ''}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Tiến độ công việc &amp; Đánh giá KPI
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {isAdmin
              ? 'Giao việc đích danh, kiểm tra báo cáo tiến độ, phê duyệt kết quả và xếp hạng KPI toàn trường.'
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
            {isSystemAdmin && (
              <button
                type="button"
                onClick={() => setAdminTab('system_admin')}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  adminTab === 'system_admin'
                    ? 'bg-[#C1272D] text-white shadow-xs'
                    : 'text-[#C1272D] hover:bg-red-50'
                }`}
              >
                <ShieldAlert className="w-4 h-4" />
                <span>Quản trị Hệ thống</span>
              </button>
            )}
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

      {/* ==================== TAB: SYSTEM ADMIN (OWNER ONLY) ==================== */}
      {isSystemAdmin && adminTab === 'system_admin' && (
        <SystemAdminPanel
          systemAdminUser={user}
          allAccounts={kpiAccounts}
          allAssignments={kpiAssignments}
          revokedAdmins={revokedAdmins}
          onNotify={onNotify}
        />
      )}

      {/* ==================== TAB: ANALYTICS ==================== */}
      {((isAdmin && adminTab === 'analytics') || (isUser && userTab === 'analytics')) && (
        <KpiAnalyticsPanel
          mode={isAdmin ? 'admin' : 'user'}
          currentAccount={activeAccountProfile}
          allAccounts={kpiAccounts}
          assignments={kpiAssignments}
          onNotify={onNotify}
        />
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
                          acc.isActive ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {acc.isActive ? 'Đang hoạt động' : 'Tạm khóa'}
                      </span>
                      <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        {acc.lastLoginAt
                          ? `Đã kích hoạt (${new Date(acc.lastLoginAt).toLocaleDateString('vi-VN')})`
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
              {filteredAssignments.map((assignment) => {
                const isRejected = assignment.status === 'rejected';
                const isApproved = assignment.status === 'approved';
                const isSubmitted = assignment.status === 'submitted';

                return (
                  <article
                    key={assignment.id}
                    id={`kpi-card-${assignment.id}`}
                    className={`bg-white rounded-2xl border p-5 space-y-4 transition-shadow hover:shadow-sm ${
                      isRejected ? 'border-red-300' : 'border-slate-200'
                    }`}
                  >
                    {/* Rejection Alert Callout for User (or Admin reference) */}
                    {isRejected && assignment.latestReview?.rejectionReason && (
                      <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3">
                        <AlertTriangle className="w-4 h-4 text-[#C1272D] shrink-0 mt-0.5" />
                        <div className="min-w-0 text-xs">
                          <p className="font-bold text-red-900">
                            Hiệu trưởng đã từ chối kết quả (Lần {assignment.rejectionCount}) — Yêu cầu điều chỉnh &amp; nộp lại:
                          </p>
                          <p className="text-sm text-red-800 mt-1 whitespace-pre-wrap">
                            {assignment.latestReview.rejectionReason}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Top Row: Clean unboxed metadata + Title */}
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className={`font-bold ${STATUS_STYLE_MAP[assignment.status]}`}>
                            {STATUS_LABELS[assignment.status]}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                            <Flag className={`w-3.5 h-3.5 ${assignment.priority === 'high' ? 'text-[#C1272D]' : assignment.priority === 'medium' ? 'text-amber-600' : 'text-slate-400'}`} />
                            Ưu tiên {PRIORITY_LABELS[assignment.priority]}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-600 tabular-nums">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            {safeFormatDate(assignment.startDate)} – {safeFormatDate(assignment.dueDate)}
                          </span>
                          {isAdmin && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="font-medium text-slate-700">
                                Người nhận: <strong>{assignment.assigneeName}</strong> ({assignment.assigneeEmail})
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                          {assignment.title}
                        </h3>
                        <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">
                          {assignment.description}
                        </p>
                      </div>

                      {/* Score Display when Approved */}
                      {isApproved && typeof assignment.latestReview?.kpiScore === 'number' && (
                        <div className="shrink-0 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-center min-w-[100px]">
                          <p className="text-[11px] font-semibold text-emerald-800">Điểm KPI</p>
                          <p className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums">
                            {assignment.latestReview.kpiScore}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Link & Admin Attachments */}
                    {(assignment.linkUrl || assignment.attachments.length > 0) && (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        {assignment.linkUrl && (
                          <button
                            type="button"
                            onClick={() => openSafeExternalLink(assignment.linkUrl)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C1272D] hover:underline break-all text-left"
                          >
                            <Link2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{assignment.linkUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </button>
                        )}
                        {assignment.attachments.length > 0 && (
                          <div>
                            <p className="text-[11px] font-semibold text-slate-500 mb-1.5 flex items-center gap-1">
                              <Paperclip className="w-3 h-3" />
                              Tệp đính kèm từ Hiệu trưởng ({assignment.attachments.length})
                            </p>
                            <KpiAttachmentList attachments={assignment.attachments} compact />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Approved Note or Latest Report Summary */}
                    {isApproved && assignment.latestReview?.adminNote && (
                      <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900">
                        <strong>Nhận xét của Hiệu trưởng:</strong> {assignment.latestReview.adminNote}
                      </div>
                    )}

                    {assignment.latestReport && (
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span>
                          Báo cáo mới nhất ({safeFormatDate(assignment.latestReport.reportDate)}):{' '}
                          <strong className="text-slate-900 font-mono tabular-nums">
                            {assignment.latestReport.progressPercent}%
                          </strong>
                          {assignment.latestReport.attachments.length > 0
                            ? ` · ${assignment.latestReport.attachments.length} file minh chứng`
                            : ''}
                        </span>
                        {assignment.latestReport.reportLinkUrl && (
                          <button
                            type="button"
                            onClick={() => openSafeExternalLink(assignment.latestReport?.reportLinkUrl)}
                            className="inline-flex items-center gap-1 text-blue-700 font-semibold hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Mở link minh chứng</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Actions Row */}
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        {isSubmitted && isUser && (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800">
                            <Clock className="w-3.5 h-3.5" />
                            Đã nộp — Chờ Hiệu trưởng phê duyệt
                          </span>
                        )}
                        {isApproved && (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Đã được Hiệu trưởng chấp nhận
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {isAdmin ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAssignment(assignment);
                                setShowAssignmentModal(true);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAssignment(assignment)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-[#C1272D]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setReviewingAssignment(assignment)}
                              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold text-white transition-colors ${
                                isSubmitted
                                  ? 'bg-[#C1272D] hover:bg-[#A02025]'
                                  : 'bg-slate-800 hover:bg-slate-900'
                              }`}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>{isSubmitted ? 'Kiểm tra & Phê duyệt' : 'Xem chi tiết & Duyệt'}</span>
                            </button>
                          </>
                        ) : (
                          <>
                            {assignment.status === 'assigned' && (
                              <button
                                type="button"
                                onClick={() => void handleAcceptAssignment(assignment)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white transition-colors"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                                <span>Tiếp nhận công việc</span>
                              </button>
                            )}
                            {(assignment.status === 'accepted' || assignment.status === 'rejected') && (
                              <button
                                type="button"
                                onClick={() => setReportingAssignment(assignment)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white transition-colors"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>
                                  {assignment.status === 'rejected'
                                    ? 'Chỉnh sửa & Nộp lại báo cáo'
                                    : 'Báo cáo tiến độ / Nộp kết quả'}
                                </span>
                              </button>
                            )}
                            {assignment.status === 'submitted' && (
                              <button
                                type="button"
                                onClick={() => setReportingAssignment(assignment)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Cập nhật bổ sung báo cáo</span>
                              </button>
                            )}
                            {assignment.status === 'approved' && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                                <XCircle className="w-3.5 h-3.5 hidden" />
                                Hoàn tất
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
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
