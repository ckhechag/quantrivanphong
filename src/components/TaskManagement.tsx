import React, { useMemo, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  LayoutDashboard,
  BarChart3,
  ArrowLeft,
  Plus,
  Search,
  Trash2,
  Eye,
  FileDown,
  ExternalLink,
  X,
  Upload,
  Calendar as CalendarIcon,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Paperclip,
  Download,
  HardDrive,
} from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { format, subDays } from 'date-fns';
import { Task, TaskAttachment, User } from '../types';
import {
  ensureHttpUrl,
  fileToDataUrl,
  generateId,
  getDeadlineInfo,
  getDynamicGreeting,
  getVietnamDateParts,
  getVietnamTodayISO,
  parseDateFlexible,
  safeFormatDate,
  sortTasksByStatusAndDate,
} from '../utils/dateUtils';
import { driveService } from '../services/driveService';
import { calendarService } from '../services/calendarService';
import { FileIcon } from './FileIcon';

interface TaskManagementProps {
  user: User;
  tasks: Task[];
  isAuthenticated: boolean;
  hasDriveToken: boolean;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onSaveTask: (task: Task, isNew: boolean) => Promise<Task>;
  onDeleteTasks: (taskIds: string[]) => Promise<void>;
  onBackHome: () => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const STATUS_META: Record<Task['status'], { label: string; selectClass: string }> = {
  pending: {
    label: 'Chưa làm',
    selectClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  in_progress: {
    label: 'Đang làm',
    selectClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  completed: {
    label: 'Hoàn thành',
    selectClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
};

const PRIORITY_META: Record<Task['priority'], { label: string; textClass: string }> = {
  high: { label: 'Cao', textClass: 'text-[#C1272D]' },
  medium: { label: 'Trung bình', textClass: 'text-amber-700' },
  low: { label: 'Thấp', textClass: 'text-slate-600' },
};

const AGENCY_KEY = 'my_work_agency_config';

export const TaskManagement: React.FC<TaskManagementProps> = ({
  user,
  tasks,
  isAuthenticated,
  hasDriveToken,
  onRequestDriveAccess,
  onSaveTask,
  onDeleteTasks,
  onBackHome,
  onNotify,
}) => {
  const [activeView, setActiveView] = useState<'dashboard' | 'reports'>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Task['priority']>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | Task['status']>('all');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [viewTask, setViewTask] = useState<Task | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ mode: 'single'; task: Task } | { mode: 'all_completed' } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Word Export Progress Toast
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ pct: number; label: string } | null>(null);

  // Editable agency/unit for Word header
  const savedAgency = useMemo(() => {
    try {
      const raw = localStorage.getItem(AGENCY_KEY);
      if (raw) return JSON.parse(raw) as { agencyName: string; unitName: string };
    } catch {
      // ignore
    }
    return { agencyName: 'UBND / CƠ QUAN CHỦ QUẢN', unitName: 'VĂN PHÒNG / ĐƠN VỊ' };
  }, []);
  const [agencyName, setAgencyName] = useState(savedAgency.agencyName);
  const [unitName, setUnitName] = useState(savedAgency.unitName);
  const [showAgencyConfig, setShowAgencyConfig] = useState(false);

  const sortedTasks = useMemo(() => sortTasksByStatusAndDate(tasks), [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedTasks.filter((t) => {
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.shortDescription || '').toLowerCase().includes(q)
      );
    });
  }, [sortedTasks, searchQuery, priorityFilter, statusFilter]);

  const pendingCount = useMemo(
    () => tasks.filter((t) => t.status !== 'completed').length,
    [tasks]
  );
  const completedCount = useMemo(
    () => tasks.filter((t) => t.status === 'completed').length,
    [tasks]
  );

  // Charts Data for ReportsView
  const statusChartData = useMemo(() => {
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
    const pending = tasks.filter((t) => t.status === 'pending').length;
    const total = tasks.length || 1;
    return [
      { name: 'Hoàn thành', value: completed, pct: Math.round((completed / total) * 100), color: '#10b981' },
      { name: 'Đang làm', value: inProgress, pct: Math.round((inProgress / total) * 100), color: '#f59e0b' },
      { name: 'Chưa bắt đầu', value: pending, pct: Math.round((pending / total) * 100), color: '#64748b' },
    ];
  }, [tasks]);

  const sevenDayData = useMemo(() => {
    const { year, month, day } = getVietnamDateParts();
    const todayDate = new Date(year, month - 1, day);
    return Array.from({ length: 7 }, (_, i) => {
      const target = subDays(todayDate, 6 - i);
      const key = format(target, 'yyyy-MM-dd');
      let created = 0;
      let completed = 0;
      for (const t of tasks) {
        const cDate = parseDateFlexible(t.createdAt);
        if (cDate && format(cDate, 'yyyy-MM-dd') === key) created++;
        if (t.status === 'completed') {
          const uDate = parseDateFlexible(t.updatedAt);
          if (uDate && format(uDate, 'yyyy-MM-dd') === key) completed++;
        }
      }
      return {
        label: format(target, 'dd/MM'),
        created,
        completed,
      };
    });
  }, [tasks]);

  const handleStatusChange = async (task: Task, newStatus: Task['status']) => {
    try {
      await onSaveTask({ ...task, status: newStatus, updatedAt: Date.now() }, false);
    } catch {
      onNotify('Không thể cập nhật trạng thái công việc.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const targetList =
        deleteTarget.mode === 'all_completed'
          ? tasks.filter((t) => t.status === 'completed')
          : [deleteTarget.task];

      const ids = targetList.map((t) => t.id);
      await onDeleteTasks(ids);

      // Clean up Drive files (skip local_*)
      const driveFileIds: string[] = [];
      for (const t of targetList) {
        for (const att of t.attachments || []) {
          if (att.fileId && !att.fileId.startsWith('local_')) {
            driveFileIds.push(att.fileId);
          }
        }
      }
      if (driveFileIds.length > 0 && hasDriveToken) {
        const token = await onRequestDriveAccess(false);
        if (token) {
          for (const fid of driveFileIds) {
            try {
              await driveService.deleteFile(token, fid);
            } catch (e) {
              console.warn('Không thể xóa tệp Drive:', fid, e);
            }
          }
        }
      }

      onNotify(
        deleteTarget.mode === 'all_completed'
          ? `Đã xóa ${targetList.length} công việc đã hoàn thành.`
          : `Đã xóa công việc "${deleteTarget.task.title}".`,
        'success'
      );
      setDeleteTarget(null);
    } catch {
      onNotify('Có lỗi xảy ra khi xóa công việc.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportDocx = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportProgress({ pct: 10, label: 'Đang chuẩn bị xuất báo cáo...' });
    try {
      const { exportTasksDocx } = await import('../utils/wordExport');
      await exportTasksDocx(sortedTasks, user, agencyName, unitName, (pct, label) => {
        setExportProgress({ pct, label });
      });
      onNotify('Đã xuất báo cáo Word thành công!', 'success');
    } catch (err) {
      console.error(err);
      onNotify('Không thể xuất file báo cáo Word.', 'error');
    } finally {
      setIsExporting(false);
      setTimeout(() => setExportProgress(null), 1500);
    }
  };

  const handleSaveAgency = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      localStorage.setItem(AGENCY_KEY, JSON.stringify({ agencyName, unitName }));
    } catch {
      // ignore
    }
    setShowAgencyConfig(false);
    onNotify('Đã lưu thông tin tiêu đề cơ quan cho báo cáo Word.', 'success');
  };

  const reportUpdatedAt = useMemo(() => {
    const p = getVietnamDateParts();
    return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}/${p.year} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  }, []);

  return (
    <div className="flex flex-col lg:flex-row bg-white border border-slate-200 rounded-2xl overflow-hidden min-h-[720px]">
      {/* Left Sidebar (w-64 on desktop) */}
      <aside className="lg:w-64 shrink-0 bg-slate-50/90 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between p-4">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <img
              src="./logo.png"
              alt="Logo MY WORK"
              className="w-9 h-9 rounded-xl object-contain bg-white p-0.5 shadow-sm border border-slate-200/80 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-base font-bold text-slate-900 leading-tight truncate">Task Pro</div>
              <div className="text-[11px] text-slate-500 truncate">Quản lý công việc</div>
            </div>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveView('dashboard')}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                activeView === 'dashboard'
                  ? 'bg-[#C1272D] text-white'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              Bảng điều khiển
            </button>
            <button
              type="button"
              onClick={() => setActiveView('reports')}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                activeView === 'reports'
                  ? 'bg-[#C1272D] text-white'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              Báo cáo tiến độ
            </button>
          </nav>
        </div>

        <div className="pt-4 mt-4 border-t border-slate-200 hidden lg:block space-y-2">
          <button
            type="button"
            onClick={() => setShowAgencyConfig(true)}
            className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition-colors"
          >
            Cấu hình tiêu đề báo cáo Word
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-700 hover:bg-white hover:text-[#C1272D] border border-transparent hover:border-slate-200 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            Quay lại Tiến độ công việc
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 p-4 sm:p-6 overflow-y-auto">
        {activeView === 'dashboard' ? (
          <div className="space-y-5">
            {/* Dynamic Greeting Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                  {getDynamicGreeting()}, {user.name || 'bạn'}
                </h1>
                <p className="text-sm text-slate-500 mt-0.5 tabular-nums">
                  Hiện có <strong className="text-[#C1272D]">{pendingCount}</strong> công việc chưa hoàn thành
                  {tasks.length > 0 && ` trên tổng số ${tasks.length} công việc`}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Tạo mới
              </button>
            </div>

            {/* Toolbar */}
            <div className="flex flex-col xl:flex-row gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm kiếm theo tên hoặc nội dung công việc..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:bg-white transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Xóa tìm kiếm"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Lọc mức độ ưu tiên"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as 'all' | Task['priority'])}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700"
                >
                  <option value="all">Ưu tiên: Tất cả</option>
                  <option value="high">Cao</option>
                  <option value="medium">Trung bình</option>
                  <option value="low">Thấp</option>
                </select>

                <select
                  aria-label="Lọc trạng thái"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | Task['status'])}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700"
                >
                  <option value="all">Trạng thái: Tất cả</option>
                  <option value="pending">Chưa thực hiện</option>
                  <option value="in_progress">Đang thực hiện</option>
                  <option value="completed">Đã hoàn thành</option>
                </select>

                {completedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ mode: 'all_completed' })}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-[#991B1B] border border-red-200 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-4 h-4" />
                    Xóa đã xong ({completedCount})
                  </button>
                )}

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleExportDocx}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                  Xuất báo cáo công việc
                </button>
              </div>
            </div>

            {/* 7-Column Responsive Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto custom-scrollbar">
                <div className="min-w-[960px]">
                  {/* Table Header */}
                  <div className="grid grid-cols-[1.2fr_1.5fr_110px_130px_90px_110px_100px] gap-3 px-4 py-3 bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <div>Tên công việc</div>
                    <div>Nội dung công việc</div>
                    <div>Ngày kết thúc</div>
                    <div>Tiến trình</div>
                    <div>File</div>
                    <div>Thời hạn</div>
                    <div className="text-right">Thao tác</div>
                  </div>

                  {/* Table Body */}
                  {filteredTasks.length === 0 ? (
                    <div className="py-14 px-6 text-center">
                      <CheckCircle2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                      <p className="text-sm font-semibold text-slate-700">
                        {tasks.length === 0
                          ? 'Chưa có công việc nào được tạo'
                          : 'Không tìm thấy công việc phù hợp với bộ lọc'}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        {tasks.length === 0
                          ? 'Nhấn "Tạo mới" để thêm công việc đầu tiên, đính kèm tệp và đồng bộ Google Lịch.'
                          : 'Thử thay đổi từ khóa tìm kiếm hoặc chọn lại trạng thái / mức ưu tiên.'}
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {filteredTasks.map((task) => {
                        const isDone = task.status === 'completed';
                        const safeLink = ensureHttpUrl(task.linkUrl);
                        const deadline = getDeadlineInfo(task);
                        const atts = task.attachments || [];
                        const visibleAtts = atts.slice(0, 5);
                        const extraAtts = atts.length - visibleAtts.length;

                        const deadlineClass =
                          deadline.variant === 'completed'
                            ? 'text-emerald-700 font-semibold'
                            : deadline.variant === 'overdue'
                            ? 'text-[#C1272D] font-bold'
                            : deadline.variant === 'today'
                            ? 'text-amber-700 font-bold'
                            : deadline.variant === 'upcoming'
                            ? 'text-blue-700 font-medium'
                            : 'text-slate-400';

                        return (
                          <div
                            key={task.id}
                            className={`grid grid-cols-[1.2fr_1.5fr_110px_130px_90px_110px_100px] gap-3 px-4 py-3 items-center text-sm transition-colors ${
                              isDone ? 'bg-slate-50/60 opacity-75' : 'bg-white hover:bg-slate-50/80'
                            }`}
                          >
                            {/* 1. Title */}
                            <div className="min-w-0">
                              <p
                                className={`font-semibold truncate ${
                                  isDone ? 'line-through text-slate-500' : 'text-slate-900'
                                }`}
                                title={task.title}
                              >
                                {task.title}
                              </p>
                              <p className={`text-[11px] font-medium mt-0.5 ${PRIORITY_META[task.priority].textClass}`}>
                                Ưu tiên: {PRIORITY_META[task.priority].label}
                              </p>
                            </div>

                            {/* 2. Description + Link */}
                            <div className="min-w-0">
                              <p className="text-xs text-slate-600 truncate" title={task.shortDescription || ''}>
                                {task.shortDescription || '—'}
                              </p>
                              {safeLink && (
                                <a
                                  href={safeLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline mt-0.5 max-w-full truncate"
                                >
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                  <span className="truncate">{safeLink}</span>
                                </a>
                              )}
                            </div>

                            {/* 3. Due date */}
                            <div className="text-xs text-slate-700 tabular-nums">
                              {safeFormatDate(task.dueDate)}
                            </div>

                            {/* 4. Status select */}
                            <div>
                              <select
                                aria-label={`Tiến trình của ${task.title}`}
                                value={task.status}
                                onChange={(e) => handleStatusChange(task, e.target.value as Task['status'])}
                                className={`w-full text-xs font-semibold rounded-lg border px-2 py-1.5 cursor-pointer transition-colors ${STATUS_META[task.status].selectClass}`}
                              >
                                <option value="pending">Chưa làm</option>
                                <option value="in_progress">Đang làm</option>
                                <option value="completed">Hoàn thành</option>
                              </select>
                            </div>

                            {/* 5. Files */}
                            <div className="flex items-center gap-1 flex-wrap">
                              {atts.length === 0 ? (
                                <span className="text-xs text-slate-300">—</span>
                              ) : (
                                <>
                                  {visibleAtts.map((att, idx) => {
                                    const driveUrl = getTaskAttachmentDriveUrl(att);
                                    const isDataUrl = Boolean(att.webViewLink?.startsWith('data:'));
                                    if (driveUrl) {
                                      return (
                                        <a
                                          key={`${att.fileId}-${idx}`}
                                          href={driveUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          onClick={(e) => {
                                            if (window.electronAPI?.window?.openExternal) {
                                              e.preventDefault();
                                              void window.electronAPI.window.openExternal(driveUrl);
                                            }
                                          }}
                                          title={`Xem trên Google Drive: ${att.name}`}
                                          className="p-1 rounded hover:bg-blue-50 transition-colors"
                                        >
                                          <FileIcon name={att.name} mimeType={att.mimeType} iconLink={att.iconLink} />
                                        </a>
                                      );
                                    }
                                    return isDataUrl ? (
                                      <button
                                        key={`${att.fileId}-${idx}`}
                                        type="button"
                                        onClick={() => setViewTask(task)}
                                        title={`${att.name} (Lưu cục bộ — bấm để xem hoặc tải lên Drive)`}
                                        className="p-1 rounded hover:bg-slate-200/70 transition-colors"
                                      >
                                        <FileIcon name={att.name} mimeType={att.mimeType} iconLink={att.iconLink} />
                                      </button>
                                    ) : (
                                      <button
                                        key={`${att.fileId}-${idx}`}
                                        type="button"
                                        onClick={() => setViewTask(task)}
                                        title={att.name}
                                        className="p-1 rounded hover:bg-slate-200/70 transition-colors"
                                      >
                                        <FileIcon name={att.name} mimeType={att.mimeType} iconLink={att.iconLink} />
                                      </button>
                                    );
                                  })}
                                  {extraAtts > 0 && (
                                    <span className="text-[11px] font-semibold text-slate-500">
                                      +{extraAtts}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>

                            {/* 6. Deadline */}
                            <div className={`text-xs tabular-nums ${deadlineClass}`}>
                              {deadline.label}
                            </div>

                            {/* 7. Actions */}
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewTask(task)}
                                title="Xem chi tiết"
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={!isDone}
                                onClick={() => isDone && setDeleteTarget({ mode: 'single', task })}
                                title={
                                  isDone
                                    ? 'Xóa công việc này'
                                    : 'Chỉ được phép xóa công việc sau khi chuyển sang trạng thái Hoàn thành'
                                }
                                className={`p-1.5 rounded-lg transition-colors ${
                                  isDone
                                    ? 'text-[#C1272D] hover:bg-red-50 cursor-pointer'
                                    : 'text-slate-300 cursor-not-allowed'
                                }`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* REPORTS VIEW */
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Báo cáo &amp; Thống kê tiến độ</h1>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Cập nhật lần cuối: {reportUpdatedAt} (UTC+7)
                </p>
              </div>
              <button
                type="button"
                disabled={isExporting}
                onClick={handleExportDocx}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                Xuất báo cáo Word
              </button>
            </div>

            {/* 4 KPI Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-xs font-semibold text-slate-500">Tổng công việc</p>
                <p className="text-3xl font-extrabold text-slate-900 tabular-nums mt-1">{tasks.length}</p>
              </div>
              <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <p className="text-xs font-semibold text-emerald-700">Đã hoàn thành</p>
                <p className="text-3xl font-extrabold text-emerald-800 tabular-nums mt-1">{completedCount}</p>
              </div>
              <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200">
                <p className="text-xs font-semibold text-amber-700">Đang thực hiện</p>
                <p className="text-3xl font-extrabold text-amber-800 tabular-nums mt-1">
                  {tasks.filter((t) => t.status === 'in_progress').length}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-rose-50/70 border border-rose-200">
                <p className="text-xs font-semibold text-rose-700">Chưa bắt đầu</p>
                <p className="text-3xl font-extrabold text-[#991B1B] tabular-nums mt-1">
                  {tasks.filter((t) => t.status === 'pending').length}
                </p>
              </div>
            </div>

            {/* Two side-by-side charts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Donut Chart */}
              <div className="border border-slate-200 rounded-2xl p-5 bg-white">
                <h2 className="text-sm font-bold text-slate-900 mb-4">Tỷ lệ trạng thái công việc</h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={statusChartData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={92}
                        paddingAngle={3}
                      >
                        {statusChartData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: unknown) => [`${String(value)} việc`, 'Số lượng']} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100">
                  {statusChartData.map((item) => (
                    <div key={item.name} className="text-center">
                      <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                        {item.name}
                      </div>
                      <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                        {item.value} ({item.pct}%)
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 7-day Grouped Bar Chart */}
              <div className="border border-slate-200 rounded-2xl p-5 bg-white">
                <h2 className="text-sm font-bold text-slate-900 mb-4">Tiến độ 7 ngày gần nhất</h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sevenDayData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="created" name="Tạo mới" fill="#cbd5e1" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="completed" name="Đã xong" fill="#C1272D" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex items-center justify-center gap-6 pt-3 border-t border-slate-100 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#cbd5e1]" />
                    Tạo mới
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#C1272D]" />
                    Đã xong
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Create Task Modal */}
      <AnimatePresence>
        {showCreateModal && (
          <CreateTaskModal
            user={user}
            isAuthenticated={isAuthenticated}
            hasDriveToken={hasDriveToken}
            onRequestDriveAccess={onRequestDriveAccess}
            onSave={async (newTask) => {
              await onSaveTask(newTask, true);
              setShowCreateModal(false);
              onNotify(`Đã tạo công việc "${newTask.title}".`, 'success');
            }}
            onClose={() => setShowCreateModal(false)}
            onNotify={onNotify}
          />
        )}
      </AnimatePresence>

      {/* View Task Modal */}
      <AnimatePresence>
        {viewTask && (
          <ViewTaskModal
            task={viewTask}
            isAuthenticated={isAuthenticated}
            onRequestDriveAccess={onRequestDriveAccess}
            onUpdateTask={async (updated) => {
              const saved = await onSaveTask(updated, false);
              setViewTask(saved);
              return saved;
            }}
            onNotify={onNotify}
            onClose={() => setViewTask(null)}
          />
        )}
      </AnimatePresence>

      {/* Delete Confirm Modal */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-white rounded-2xl max-w-md w-full p-6 border border-slate-200 shadow-xl"
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="p-2.5 rounded-xl bg-red-50 text-[#C1272D] shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {deleteTarget.mode === 'all_completed'
                      ? `Xóa ${completedCount} công việc đã hoàn thành?`
                      : 'Xác nhận xóa công việc'}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {deleteTarget.mode === 'all_completed'
                      ? 'Toàn bộ công việc đã hoàn thành và các tệp đính kèm trên Google Drive liên quan sẽ bị xóa vĩnh viễn.'
                      : `Công việc "${deleteTarget.task.title}" và toàn bộ tệp đính kèm trên Google Drive (nếu có) sẽ bị xóa vĩnh viễn.`}
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleConfirmDelete}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Xác nhận xóa
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Agency Header Config Modal */}
      <AnimatePresence>
        {showAgencyConfig && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          >
            <motion.form
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onSubmit={handleSaveAgency}
              className="bg-white rounded-2xl max-w-md w-full p-6 border border-slate-200 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">Tiêu đề cơ quan xuất báo cáo Word</h3>
                <button type="button" onClick={() => setShowAgencyConfig(false)} className="text-slate-400 hover:text-slate-600">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Cơ quan chủ quản</label>
                <input
                  type="text"
                  value={agencyName}
                  onChange={(e) => setAgencyName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Đơn vị trực thuộc</label>
                <input
                  type="text"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAgencyConfig(false)} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg">
                  Đóng
                </button>
                <button type="submit" className="px-4 py-2 bg-[#C1272D] text-white text-sm font-semibold rounded-lg hover:bg-[#A02025]">
                  Lưu cấu hình
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Export Progress Toast */}
      <AnimatePresence>
        {exportProgress && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="fixed bottom-5 right-5 z-50 w-80 bg-white border border-slate-200 shadow-lg rounded-2xl p-4"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800 mb-2">
              <span className="truncate">{exportProgress.label}</span>
              <span className="tabular-nums text-[#C1272D]">{exportProgress.pct}%</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#C1272D] transition-all duration-200 rounded-full"
                style={{ width: `${exportProgress.pct}%` }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// ==================== CREATE TASK MODAL ====================

interface CreateTaskModalProps {
  user: User;
  isAuthenticated: boolean;
  hasDriveToken: boolean;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onSave: (task: Task) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
  user,
  isAuthenticated,
  hasDriveToken,
  onRequestDriveAccess,
  onSave,
  onClose,
  onNotify,
}) => {
  const todayISO = getVietnamTodayISO();
  const [title, setTitle] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [startDate, setStartDate] = useState(todayISO);
  const [dueDate, setDueDate] = useState(todayISO);
  const [priority, setPriority] = useState<Task['priority']>('medium');
  const [detailedNotes, setDetailedNotes] = useState('');
  const [syncToCalendar, setSyncToCalendar] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setSelectedFiles((prev) => {
      const merged = [...prev, ...files].slice(0, 10);
      if (prev.length + files.length > 10) {
        onNotify('Mỗi công việc chỉ đính kèm tối đa 10 tệp.', 'info');
      }
      return merged;
    });
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      onNotify('Vui lòng nhập tiêu đề công việc.', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const attachments: TaskAttachment[] = [];

      if (selectedFiles.length > 0) {
        let token = await onRequestDriveAccess(false);
        let folderId: string | undefined;

        if (token) {
          try {
            setStatusMsg('Đang kiểm tra thư mục "QUẢN LÝ CÔNG VIỆC" trên Google Drive...');
            folderId = await driveService.createFolderIfMissing(token, 'QUẢN LÝ CÔNG VIỆC');
          } catch (err) {
            console.warn('Không thể tạo thư mục Drive, sẽ lưu cục bộ:', err);
            token = null;
          }
        }

        for (let i = 0; i < selectedFiles.length; i++) {
          const f = selectedFiles[i];
          setStatusMsg(`Đang xử lý tệp đính kèm (${i + 1}/${selectedFiles.length}): ${f.name}`);
          if (token && folderId) {
            try {
              const uploaded = await driveService.uploadFile(token, f, folderId);
              attachments.push({
                name: uploaded.name,
                fileId: uploaded.id,
                webViewLink: uploaded.webViewLink,
                mimeType: uploaded.mimeType,
                iconLink: uploaded.iconLink,
                size: f.size,
              });
              continue;
            } catch (uploadErr) {
              console.warn('Upload Drive thất bại, chuyển fallback DataURL:', uploadErr);
            }
          }
          // Safe fallback so no user attachment is ever lost
          const dataUrl = await fileToDataUrl(f);
          attachments.push({
            name: f.name,
            fileId: generateId('local'),
            webViewLink: dataUrl,
            mimeType: f.type,
            size: f.size,
          });
        }
      }

      const taskObj: Task = {
        id: generateId('task'),
        userId: user.id,
        title: title.trim(),
        shortDescription: shortDescription.trim() || undefined,
        linkUrl: linkUrl.trim() || undefined,
        status: 'pending',
        priority,
        startDate,
        dueDate,
        detailedNotes: detailedNotes.trim() || undefined,
        attachments,
        syncToCalendar,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      setStatusMsg('Đang lưu công việc...');
      await onSave(taskObj);

      if (syncToCalendar) {
        setStatusMsg('Đang mở trang thêm sự kiện Google Lịch...');
        calendarService.openInGoogleCalendar(taskObj);
        onNotify(
          'Đã lưu công việc và mở sẵn trang Google Lịch (không cần cấp quyền OAuth).',
          'success'
        );
      }
    } catch (err) {
      console.error(err);
      onNotify('Có lỗi xảy ra khi lưu công việc.', 'error');
    } finally {
      setIsSubmitting(false);
      setStatusMsg(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.96, opacity: 0 }}
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-slate-200 shadow-xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <h2 className="text-lg font-bold text-slate-900">Tạo công việc mới</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 custom-scrollbar">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tiêu đề công việc <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Tổng hợp báo cáo chuyên môn tháng 12"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:bg-white bg-slate-50"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nội dung công việc (Mô tả ngắn)</label>
            <textarea
              rows={2}
              value={shortDescription}
              onChange={(e) => setShortDescription(e.target.value)}
              placeholder="Tóm tắt yêu cầu chính..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:bg-white resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Đường link liên kết (URL)</label>
              <input
                type="text"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mức độ ưu tiên</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Task['priority'])}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-white"
              >
                <option value="low">Thấp</option>
                <option value="medium">Trung bình</option>
                <option value="high">Cao</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ngày bắt đầu</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm tabular-nums bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ngày kết thúc</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm tabular-nums bg-slate-50"
              />
            </div>
          </div>

          {/* Attachments */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                File đính kèm ({selectedFiles.length}/10)
              </label>
              <span className="text-[11px] text-slate-500">
                {isAuthenticated && hasDriveToken
                  ? 'Lưu tự động lên Google Drive (QUẢN LÝ CÔNG VIỆC)'
                  : isAuthenticated
                  ? 'Tài khoản chưa cấp quyền Drive — tự động lưu cục bộ an toàn'
                  : 'Đăng nhập Google ở góc trên để tự động lưu Drive (hiện lưu cục bộ)'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-slate-300 hover:border-[#C1272D] hover:bg-red-50/40 text-xs font-semibold text-slate-700 transition-colors"
              >
                <Upload className="w-4 h-4 text-[#C1272D]" />
                Chọn tệp đính kèm
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={handleFilePick}
                className="hidden"
              />
            </div>
            {selectedFiles.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2.5">
                {selectedFiles.map((f, idx) => (
                  <span
                    key={`${f.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700 max-w-full"
                  >
                    <FileIcon name={f.name} mimeType={f.type} className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[180px]">{f.name}</span>
                    <button
                      type="button"
                      onClick={() => setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-[#C1272D]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ghi chú chi tiết (hỗ trợ Markdown)</label>
            <textarea
              rows={4}
              value={detailedNotes}
              onChange={(e) => setDetailedNotes(e.target.value)}
              placeholder="Ghi rõ các đầu việc nhỏ, người phối hợp hoặc lưu ý quan trọng..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:bg-white resize-y"
            />
          </div>

          <label className="flex items-center gap-2.5 p-3 rounded-xl bg-blue-50/70 border border-blue-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={syncToCalendar}
              onChange={(e) => setSyncToCalendar(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <CalendarIcon className="w-4 h-4 text-blue-700 shrink-0" />
            <span className="text-xs font-semibold text-blue-900">
              Mở thêm vào Google Lịch sau khi lưu (không cần cấp quyền OAuth)
            </span>
          </label>

          {statusMsg && (
            <div className="flex items-center gap-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold disabled:opacity-60"
            >
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Lưu công việc
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
};

// ==================== ATTACHMENT DRIVE HELPERS ====================

function getTaskAttachmentDriveUrl(att: TaskAttachment): string | null {
  if (att.webViewLink && /^https?:\/\//i.test(att.webViewLink)) {
    return att.webViewLink;
  }
  if (att.fileId && !att.fileId.startsWith('local_')) {
    return `https://drive.google.com/file/d/${encodeURIComponent(att.fileId)}/view`;
  }
  return null;
}

function getTaskAttachmentDrivePreviewUrl(att: TaskAttachment): string | null {
  if (att.fileId && !att.fileId.startsWith('local_')) {
    return `https://drive.google.com/file/d/${encodeURIComponent(att.fileId)}/preview`;
  }
  if (att.webViewLink) {
    const match = att.webViewLink.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
    if (match?.[1]) {
      return `https://drive.google.com/file/d/${encodeURIComponent(match[1])}/preview`;
    }
  }
  return null;
}

async function dataUrlToFileObject(
  dataUrl: string,
  fileName: string,
  mimeType?: string
): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName, {
    type: mimeType || blob.type || 'application/octet-stream',
  });
}

// ==================== VIEW TASK MODAL ====================

interface ViewTaskModalProps {
  task: Task;
  isAuthenticated: boolean;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onUpdateTask: (task: Task) => Promise<Task>;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

const ViewTaskModal: React.FC<ViewTaskModalProps> = ({
  task,
  isAuthenticated,
  onRequestDriveAccess,
  onUpdateTask,
  onNotify,
  onClose,
}) => {
  const safeLink = ensureHttpUrl(task.linkUrl);
  const deadline = getDeadlineInfo(task);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);

  const handleOpenExternalDrive = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (window.electronAPI?.window?.openExternal) {
      e.preventDefault();
      void window.electronAPI.window.openExternal(url);
    }
  };

  const handleUploadLocalToDrive = async (att: TaskAttachment, idx: number) => {
    if (!att.webViewLink?.startsWith('data:')) return;
    setUploadingIdx(idx);
    try {
      let token = await onRequestDriveAccess(false);
      if (!token) token = await onRequestDriveAccess(true);
      if (!token) {
        onNotify(
          isAuthenticated
            ? 'Cần cấp quyền Google Drive để tải tệp lên và xem trực tiếp.'
            : 'Vui lòng đăng nhập Google trước khi tải tệp lên Google Drive.',
          'info'
        );
        return;
      }

      const folderId = await driveService.createFolderIfMissing(token, 'QUẢN LÝ CÔNG VIỆC');
      const fileObj = await dataUrlToFileObject(att.webViewLink, att.name, att.mimeType);
      const uploaded = await driveService.uploadFile(token, fileObj, folderId);

      const nextDriveUrl =
        uploaded.webViewLink ||
        `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`;

      const updatedAttachments = (task.attachments || []).map((item, i) =>
        i === idx
          ? {
              ...item,
              name: uploaded.name || item.name,
              fileId: uploaded.id,
              webViewLink: nextDriveUrl,
              mimeType: uploaded.mimeType || item.mimeType,
              iconLink: uploaded.iconLink || item.iconLink,
            }
          : item
      );

      await onUpdateTask({
        ...task,
        attachments: updatedAttachments,
        updatedAt: Date.now(),
      });

      onNotify(`Đã tải "${att.name}" lên Google Drive thành công!`, 'success');
      if (window.electronAPI?.window?.openExternal) {
        void window.electronAPI.window.openExternal(nextDriveUrl);
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể tải tệp lên Google Drive.',
        'error'
      );
    } finally {
      setUploadingIdx(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.96, opacity: 0 }}
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-slate-200 shadow-xl overflow-hidden"
      >
        <div className="px-6 py-4 bg-slate-900 text-white flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-300 mb-1">
              <span>{STATUS_META[task.status].label}</span>
              <span>·</span>
              <span>Ưu tiên {PRIORITY_META[task.priority].label}</span>
              <span>·</span>
              <span className="tabular-nums">{deadline.label}</span>
            </div>
            <h2 className="text-lg font-bold leading-snug break-words">{task.title}</h2>
          </div>
          <button type="button" onClick={onClose} className="text-slate-300 hover:text-white p-1 shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 custom-scrollbar text-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-center gap-2 text-slate-700">
                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                <span>
                  Bắt đầu: <strong className="tabular-nums">{safeFormatDate(task.startDate)}</strong>
                </span>
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <CalendarIcon className="w-4 h-4 text-[#C1272D] shrink-0" />
                <span>
                  Kết thúc: <strong className="tabular-nums">{safeFormatDate(task.dueDate)}</strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  calendarService.openInGoogleCalendar(task);
                  onNotify('Đã mở sẵn sự kiện trên Google Lịch — nhấn Lưu để hoàn tất.', 'info');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 text-xs font-semibold transition-colors"
              >
                <CalendarIcon className="w-3.5 h-3.5 shrink-0" />
                Thêm vào Google Lịch
              </button>
              <button
                type="button"
                onClick={() => {
                  const fileName = calendarService.downloadTaskIcsFile(task);
                  onNotify(`Đã xuất tệp lịch ${fileName} (nhắc trước 1 giờ & 1 ngày).`, 'success');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold transition-colors"
              >
                <FileDown className="w-3.5 h-3.5 shrink-0" />
                Xuất lịch (.ics)
              </button>
            </div>
          </div>

          {task.shortDescription && (
            <div>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Nội dung công việc</h3>
              <p className="text-slate-800 leading-relaxed">{task.shortDescription}</p>
            </div>
          )}

          {safeLink && (
            <div>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Đường link liên kết</h3>
              <a
                href={safeLink}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => handleOpenExternalDrive(e, safeLink)}
                className="inline-flex items-center gap-1.5 text-blue-700 hover:underline break-all font-medium"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                {safeLink}
              </a>
            </div>
          )}

          {task.detailedNotes && (
            <div>
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Ghi chú chi tiết</h3>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 whitespace-pre-wrap leading-relaxed text-sm">
                {task.detailedNotes}
              </div>
            </div>
          )}

          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <Paperclip className="w-3.5 h-3.5" />
              Tệp đính kèm ({task.attachments?.length || 0})
            </h3>
            {!task.attachments || task.attachments.length === 0 ? (
              <p className="text-xs text-slate-400">Không có tệp đính kèm.</p>
            ) : (
              <div className="space-y-2.5">
                {task.attachments.map((att, idx) => {
                  const rowKey = `${att.fileId}-${idx}`;
                  const driveUrl = getTaskAttachmentDriveUrl(att);
                  const previewUrl = getTaskAttachmentDrivePreviewUrl(att);
                  const isDataUrl = Boolean(att.webViewLink?.startsWith('data:'));
                  const isLocalOnly = att.fileId.startsWith('local_') && !driveUrl;
                  const isPreviewOpen = previewKey === rowKey;
                  const isUploadingThis = uploadingIdx === idx;
                  const isImageDataUrl =
                    isDataUrl && Boolean(att.webViewLink?.startsWith('data:image/'));
                  const isPdfDataUrl =
                    isDataUrl && Boolean(att.webViewLink?.startsWith('data:application/pdf'));

                  return (
                    <div
                      key={rowKey}
                      className="rounded-xl bg-slate-50 border border-slate-200 overflow-hidden"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileIcon
                            name={att.name}
                            mimeType={att.mimeType}
                            iconLink={att.iconLink}
                            className="w-5 h-5"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">{att.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {isLocalOnly ? 'Lưu cục bộ trên thiết bị' : 'Google Drive'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {(previewUrl || isImageDataUrl || isPdfDataUrl) && (
                            <button
                              type="button"
                              onClick={() => setPreviewKey(isPreviewOpen ? null : rowKey)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                                isPreviewOpen
                                  ? 'bg-slate-800 border-slate-800 text-white'
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {isPreviewOpen ? 'Ẩn xem nhanh' : 'Xem nhanh'}
                            </button>
                          )}

                          {driveUrl && (
                            <a
                              href={driveUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => handleOpenExternalDrive(e, driveUrl)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Xem trên Drive
                            </a>
                          )}

                          {isLocalOnly && isDataUrl && (
                            <>
                              <button
                                type="button"
                                disabled={isUploadingThis}
                                onClick={() => void handleUploadLocalToDrive(att, idx)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                              >
                                {isUploadingThis ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <HardDrive className="w-3.5 h-3.5" />
                                )}
                                {isUploadingThis ? 'Đang tải lên Drive...' : 'Tải lên Drive & Xem'}
                              </button>
                              <a
                                href={att.webViewLink}
                                download={att.name}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-800"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Tải file
                              </a>
                            </>
                          )}
                        </div>
                      </div>

                      {isPreviewOpen && (
                        <div className="border-t border-slate-200 bg-white p-2">
                          {previewUrl ? (
                            <iframe
                              src={previewUrl}
                              title={`Xem trước ${att.name}`}
                              className="w-full h-[380px] rounded-lg border border-slate-200 bg-slate-50"
                              sandbox="allow-scripts allow-same-origin allow-popups"
                            />
                          ) : isImageDataUrl && att.webViewLink ? (
                            <img
                              src={att.webViewLink}
                              alt={att.name}
                              className="max-h-[380px] mx-auto rounded-lg object-contain"
                            />
                          ) : isPdfDataUrl && att.webViewLink ? (
                            <iframe
                              src={att.webViewLink}
                              title={`Xem trước ${att.name}`}
                              className="w-full h-[380px] rounded-lg border border-slate-200 bg-slate-50"
                            />
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
