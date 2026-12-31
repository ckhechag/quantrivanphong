import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  X,
  Upload,
  Trash2,
  ExternalLink,
  Download,
  Eye,
  CheckCircle2,
  XCircle,
  Send,
  Calendar,
  Flag,
  Link2,
  AlertCircle,
  Clock,
  Loader2,
  UserPlus,
} from 'lucide-react';
import {
  KpiAccount,
  KpiAssignment,
  KpiAttachment,
  KpiPriority,
  KpiRole,
} from '../../types/kpi';
import { User } from '../../types';
import {
  BatchAssignmentProgress,
  PRIORITY_LABELS,
  STATUS_LABELS,
  computeLateDays,
  downloadKpiAttachment,
  isValidGmailAddress,
  normalizeEmail,
  openSafeExternalLink,
  previewKpiAttachment,
  suggestKpiScore,
} from '../../services/kpiService';
import { driveService } from '../../services/driveService';
import { DRIVE_FILE_SCOPE } from '../../services/authService';
import {
  fileToDataUrl,
  formatFileSize,
  generateId,
  getVietnamTodayISO,
  safeFormatDate,
} from '../../utils/dateUtils';
import { FileIcon } from '../FileIcon';
import { FirestoreRulesActions } from './FirestoreRulesActions';

const MAX_LOCAL_DATAURL_BYTES = 450 * 1024; // 450 KB raw file -> synced inline on Firestore (< 900 KB doc total)

async function uploadSelectedFiles(params: {
  files: File[];
  uploaderEmail: string;
  targetEmail?: string;
  targetEmails?: string[];
  hasDriveToken: boolean;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}): Promise<KpiAttachment[]> {
  const {
    files,
    uploaderEmail,
    targetEmail,
    targetEmails,
    hasDriveToken,
    onRequestDriveAccess,
    onNotify,
  } = params;
  const results: KpiAttachment[] = [];
  const allTargets = Array.from(
    new Set([...(targetEmails || []), ...(targetEmail ? [targetEmail] : [])].map((e) => normalizeEmail(e)).filter(Boolean))
  );

  let token: string | null = null;
  if (hasDriveToken) {
    token = await onRequestDriveAccess(false, DRIVE_FILE_SCOPE);
  }
  if (!token) {
    token = await onRequestDriveAccess(true, DRIVE_FILE_SCOPE);
  }

  for (const file of files) {
    if (token) {
      try {
        const uploaded =
          allTargets.length > 1
            ? await driveService.uploadOnceAndShareKpiFile(
                token,
                file,
                allTargets,
                new Date().getFullYear()
              )
            : await driveService.uploadAndShareKpiFile(
                token,
                file,
                allTargets[0] || '',
                new Date().getFullYear()
              );
        results.push({
          id: uploaded.id,
          name: uploaded.name,
          mimeType: uploaded.mimeType,
          size: uploaded.size ?? file.size,
          driveFileId: uploaded.id,
          webViewLink: uploaded.webViewLink,
          webContentLink: uploaded.webContentLink,
          uploadedByEmail: normalizeEmail(uploaderEmail),
          uploadedAt: Date.now(),
        });
        continue;
      } catch (err) {
        console.warn('Tải file lên Drive thất bại, chuyển sang lưu cục bộ:', err);
        onNotify(`Không thể tải "${file.name}" lên Google Drive, sẽ lưu tạm trên máy.`, 'info');
      }
    }

    let dataUrl: string | undefined;
    if (file.size < MAX_LOCAL_DATAURL_BYTES) {
      try {
        dataUrl = await fileToDataUrl(file);
        if (!token) {
          onNotify(
            `Tệp "${file.name}" (${formatFileSize(file.size)}) sẽ được đồng bộ trực tiếp qua Firestore để người nhận tải về ngay.`,
            'info'
          );
        }
      } catch {
        dataUrl = undefined;
      }
    } else {
      onNotify(
        `Tệp "${file.name}" (${formatFileSize(file.size)}) lớn hơn 450 KB, vui lòng kết nối Google Drive (drive.file) để chia sẻ sang tài khoản khác.`,
        'error'
      );
    }

    results.push({
      id: generateId('local'),
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      dataUrl,
      uploadedByEmail: normalizeEmail(uploaderEmail),
      uploadedAt: Date.now(),
    });
  }

  return results;
}

// ==================== ATTACHMENT LIST ====================

export const KpiAttachmentList: React.FC<{
  attachments: KpiAttachment[];
  onRemove?: (id: string) => void;
  compact?: boolean;
}> = ({ attachments, onRemove, compact = false }) => {
  if (!attachments || attachments.length === 0) {
    return <p className="text-xs text-slate-400 italic">Không có tệp đính kèm.</p>;
  }
  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {attachments.map((att) => {
        const canPreview = Boolean(att.webViewLink || att.dataUrl);
        const canDownload = Boolean(att.webContentLink || att.driveFileId || att.webViewLink || att.dataUrl);
        return (
          <div
            key={att.id}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-50 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <FileIcon name={att.name} mimeType={att.mimeType} className="w-4 h-4" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 truncate">{att.name}</p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {formatFileSize(att.size)}
                  {att.driveFileId ? ' · Google Drive' : ' · Lưu cục bộ'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {canPreview && (
                <button
                  type="button"
                  onClick={() => previewKpiAttachment(att)}
                  title="Xem trước tệp"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 transition-colors whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Xem trước</span>
                </button>
              )}
              {canDownload && (
                <button
                  type="button"
                  onClick={() => downloadKpiAttachment(att)}
                  title="Tải về máy"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[11px] font-semibold text-blue-800 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Tải về máy</span>
                </button>
              )}
              {onRemove && (
                <button
                  type="button"
                  onClick={() => onRemove(att.id)}
                  title="Gỡ tệp"
                  className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ==================== ADMIN: CREATE / EDIT ASSIGNMENT MODAL ====================

interface AssignmentFormModalProps {
  adminUser: User;
  userAccounts: KpiAccount[];
  editingAssignment?: KpiAssignment | null;
  hasDriveToken: boolean;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onSave: (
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
  ) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const AssignmentFormModal: React.FC<AssignmentFormModalProps> = ({
  adminUser,
  userAccounts,
  editingAssignment,
  hasDriveToken,
  onRequestDriveAccess,
  onSave,
  onClose,
  onNotify,
}) => {
  const activeUsers = userAccounts.filter((u) => u.role === 'user' && u.isActive);
  const today = getVietnamTodayISO();

  const [selectedEmails, setSelectedEmails] = useState<string[]>(() => {
    if (editingAssignment) return [editingAssignment.assigneeEmail];
    return activeUsers.length > 0 ? [activeUsers[0].email] : [];
  });
  const [assigneeSearch, setAssigneeSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [title, setTitle] = useState(editingAssignment?.title || '');
  const [description, setDescription] = useState(editingAssignment?.description || '');
  const [priority, setPriority] = useState<KpiPriority>(editingAssignment?.priority || 'medium');
  const [startDate, setStartDate] = useState(editingAssignment?.startDate || today);
  const [dueDate, setDueDate] = useState(editingAssignment?.dueDate || today);
  const [linkUrl, setLinkUrl] = useState(editingAssignment?.linkUrl || '');
  const [attachments, setAttachments] = useState<KpiAttachment[]>(editingAssignment?.attachments || []);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchAssignmentProgress | null>(null);
  const [error, setError] = useState('');

  const departments = Array.from(
    new Set(activeUsers.map((u) => (u.department || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'vi'));

  const filteredUsers = activeUsers.filter((u) => {
    if (deptFilter !== 'all' && (u.department || '').trim() !== deptFilter) return false;
    const q = assigneeSearch.trim().toLowerCase();
    if (!q) return true;
    return `${u.fullName} ${u.email} ${u.department || ''} ${u.position || ''}`
      .toLowerCase()
      .includes(q);
  });

  const toggleAssignee = (email: string) => {
    if (editingAssignment) return;
    setSelectedEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]
    );
  };

  const handleSelectAllFiltered = () => {
    const emails = filteredUsers.map((u) => u.email);
    setSelectedEmails((prev) => Array.from(new Set([...prev, ...emails])));
  };

  const handleClearSelection = () => {
    setSelectedEmails([]);
  };

  const handleSelectDepartment = (dept: string) => {
    setDeptFilter(dept);
    if (dept === 'all') return;
    const deptEmails = activeUsers
      .filter((u) => (u.department || '').trim() === dept)
      .map((u) => u.email);
    setSelectedEmails((prev) => Array.from(new Set([...prev, ...deptEmails])));
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    setIsUploading(true);
    try {
      const uploaded = await uploadSelectedFiles({
        files: fileList,
        uploaderEmail: adminUser.email,
        targetEmails: selectedEmails,
        hasDriveToken,
        onRequestDriveAccess,
        onNotify,
      });
      setAttachments((prev) => [...prev, ...uploaded].slice(0, 20));
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!editingAssignment && selectedEmails.length === 0) {
      setError('Vui lòng chọn ít nhất 01 cán bộ / giáo viên thực hiện.');
      return;
    }
    if (!title.trim()) {
      setError('Vui lòng nhập Tên công việc.');
      return;
    }
    if (!description.trim()) {
      setError('Vui lòng nhập Nội dung công việc.');
      return;
    }
    if (!startDate || !dueDate) {
      setError('Vui lòng chọn đầy đủ Ngày bắt đầu và Ngày kết thúc.');
      return;
    }
    if (dueDate < startDate) {
      setError('Ngày kết thúc không được nhỏ hơn Ngày bắt đầu.');
      return;
    }

    const assignees = editingAssignment
      ? activeUsers.filter((u) => u.email === editingAssignment.assigneeEmail).length > 0
        ? activeUsers.filter((u) => u.email === editingAssignment.assigneeEmail)
        : [
            {
              id: editingAssignment.assigneeEmail,
              email: editingAssignment.assigneeEmail,
              fullName: editingAssignment.assigneeName,
              department: editingAssignment.assigneeDepartment,
              role: 'user' as const,
              isActive: true,
              createdByEmail: adminUser.email,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          ]
      : activeUsers.filter((u) => selectedEmails.includes(u.email));

    setIsSubmitting(true);
    setBatchProgress(null);
    try {
      await onSave(
        {
          title: title.trim(),
          description: description.trim(),
          priority,
          startDate,
          dueDate,
          linkUrl: linkUrl.trim() || undefined,
          attachments,
          assignees,
        },
        (p) => setBatchProgress(p)
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu công việc.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-2xl max-h-[92vh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/60">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {editingAssignment ? 'Chỉnh sửa công việc đã giao' : 'Giao công việc mới'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Điền đầy đủ 7 thông tin bắt buộc. Hệ thống tự gửi pop-up đích danh tới người được giao.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 0. Assignees (Batch multi-select with search, select all, department chips) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-700">
                Người thực hiện <span className="text-[#C1272D]">*</span>
                {!editingAssignment && (
                  <span className="ml-2 font-mono font-bold text-[#C1272D] tabular-nums">
                    Đã chọn {selectedEmails.length}/{activeUsers.length}
                  </span>
                )}
              </label>
              {!editingAssignment && activeUsers.length > 0 && (
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-semibold text-slate-700 whitespace-nowrap"
                  >
                    Chọn tất cả ({filteredUsers.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-500 whitespace-nowrap"
                  >
                    Bỏ chọn tất cả
                  </button>
                </div>
              )}
            </div>

            {editingAssignment ? (
              <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-800 font-semibold">
                {editingAssignment.assigneeName}{' '}
                <span className="font-normal text-slate-500">({editingAssignment.assigneeEmail})</span>
              </div>
            ) : activeUsers.length === 0 ? (
              <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
                Chưa có tài khoản User nào đang hoạt động. Vui lòng chuyển sang tab <strong>Quản lý nhân sự</strong> để thêm Gmail giáo viên/nhân viên trước khi giao việc.
              </div>
            ) : (
              <div className="space-y-2">
                {/* Search + Department filter chips */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={assigneeSearch}
                    onChange={(e) => setAssigneeSearch(e.target.value)}
                    placeholder="Tìm tên, Gmail hoặc tổ chuyên môn..."
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:border-[#C1272D] focus:outline-none"
                  />
                  {departments.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setDeptFilter('all')}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                          deptFilter === 'all'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        Tất cả tổ
                      </button>
                      {departments.map((dept) => (
                        <button
                          key={dept}
                          type="button"
                          onClick={() => handleSelectDepartment(dept)}
                          title={`Lọc & chọn tất cả thành viên tổ ${dept}`}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                            deptFilter === dept
                              ? 'bg-[#C1272D] text-white border-[#C1272D]'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-red-50 hover:text-[#C1272D]'
                          }`}
                        >
                          + {dept}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Selected chips with removal */}
                {selectedEmails.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-red-50/50 border border-red-100 max-h-24 overflow-y-auto custom-scrollbar">
                    {selectedEmails.map((em) => {
                      const u = activeUsers.find((x) => x.email === em);
                      return (
                        <span
                          key={em}
                          className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-md bg-white border border-red-200 text-[11px] font-semibold text-slate-800"
                        >
                          <span className="truncate max-w-[160px]">{u?.fullName || em}</span>
                          <button
                            type="button"
                            onClick={() => toggleAssignee(em)}
                            title={`Bỏ chọn ${u?.fullName || em}`}
                            className="p-0.5 rounded hover:bg-red-100 text-slate-400 hover:text-[#C1272D]"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Checkbox List */}
                <div className="max-h-44 overflow-y-auto custom-scrollbar border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const checked = selectedEmails.includes(u.email);
                    return (
                      <label
                        key={u.id}
                        className={`flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                          checked ? 'bg-red-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAssignee(u.email)}
                          className="w-4 h-4 accent-[#C1272D] rounded shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {u.fullName}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {u.email}
                            {u.department ? ` · ${u.department}` : ''}
                            {u.position ? ` · ${u.position}` : ''}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                  {filteredUsers.length === 0 && (
                    <p className="py-5 text-center text-xs text-slate-400">
                      Không tìm thấy cán bộ/giáo viên phù hợp.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 1. Title */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              1. Tên công việc <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={512}
              placeholder="Ví dụ: Hoàn thiện báo cáo tổng kết chuyên môn học kỳ I"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:border-[#C1272D] focus:outline-none"
            />
          </div>

          {/* 2. Description */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              2. Nội dung công việc <span className="text-[#C1272D]">*</span>
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={8000}
              rows={4}
              placeholder="Mô tả rõ yêu cầu, đầu ra mong đợi và tiêu chí nghiệm thu..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:border-[#C1272D] focus:outline-none resize-y"
            />
          </div>

          {/* 3, 4, 5. Priority & Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                3. Mức độ ưu tiên
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as KpiPriority)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
              >
                <option value="high">Cao (Hệ số 1.5)</option>
                <option value="medium">Trung bình (Hệ số 1.0)</option>
                <option value="low">Thấp (Hệ số 0.8)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                4. Ngày bắt đầu <span className="text-[#C1272D]">*</span>
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                5. Ngày kết thúc <span className="text-[#C1272D]">*</span>
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 tabular-nums"
              />
            </div>
          </div>

          {/* 6. Link URL */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              6. Đường link liên kết (URL)
            </label>
            <input
              type="text"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              maxLength={2048}
              placeholder="https://docs.google.com/..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
          </div>

          {/* 7. Attachments */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-700">
                7. File đính kèm (tự chia sẻ quyền xem qua Google Drive)
              </label>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer transition-colors whitespace-nowrap">
                {isUploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{isUploading ? 'Đang tải...' : 'Chọn tệp đính kèm'}</span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFilePick(e)}
                  disabled={isUploading}
                />
              </label>
            </div>
            <KpiAttachmentList
              attachments={attachments}
              onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
              compact
            />
          </div>
        </form>

        {batchProgress && isSubmitting && (
          <div className="px-6 py-2.5 border-t border-slate-100 bg-slate-50 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-700 font-medium">
              <span className="truncate">{batchProgress.message}</span>
              <span className="font-mono tabular-nums font-bold text-[#C1272D]">
                {batchProgress.percent}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-[#C1272D] rounded-full transition-all duration-300"
                style={{ width: `${batchProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/60 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition-colors disabled:opacity-50"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
            disabled={isSubmitting || isUploading || (!editingAssignment && (activeUsers.length === 0 || selectedEmails.length === 0))}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-sm font-bold text-white transition-colors"
          >
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {editingAssignment
                ? 'Lưu thay đổi'
                : `Giao việc${selectedEmails.length > 1 ? ` (${selectedEmails.length} người)` : ''}`}
            </span>
          </button>
        </div>
      </motion.div>
    </div>
  );
};

// ==================== ADMIN: REVIEW & APPROVAL MODAL ====================

interface ReviewAssignmentModalProps {
  assignment: KpiAssignment;
  onDecision: (decision: {
    decision: 'approved' | 'rejected';
    rejectionReason?: string;
    adminNote?: string;
    kpiScore?: number;
  }) => Promise<void>;
  onClose: () => void;
}

export const ReviewAssignmentModal: React.FC<ReviewAssignmentModalProps> = ({
  assignment,
  onDecision,
  onClose,
}) => {
  const suggested = suggestKpiScore(assignment);
  const lateDays = computeLateDays(assignment);

  const [mode, setMode] = useState<'none' | 'approve' | 'reject'>('none');
  const [kpiScore, setKpiScore] = useState<number>(assignment.latestReview?.kpiScore ?? suggested);
  const [adminNote, setAdminNote] = useState(assignment.latestReview?.adminNote || '');
  const [rejectionReason, setRejectionReason] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setKpiScore(assignment.latestReview?.kpiScore ?? suggestKpiScore(assignment));
  }, [assignment]);

  const handleConfirmApprove = async () => {
    setError('');
    setIsSaving(true);
    try {
      await onDecision({
        decision: 'approved',
        kpiScore: Math.max(0, Math.min(100, Math.round(kpiScore))),
        adminNote: adminNote.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể phê duyệt.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectionReason.trim()) {
      setError('BẮT BUỘC nhập rõ Nội dung / Lý do từ chối trước khi xác nhận.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onDecision({
        decision: 'rejected',
        rejectionReason: rejectionReason.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể từ chối.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-5xl max-h-[92vh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
              <span className="font-semibold text-slate-700">{STATUS_LABELS[assignment.status]}</span>
              <span aria-hidden="true">·</span>
              <span>Thực hiện: {assignment.assigneeName} ({assignment.assigneeEmail})</span>
              {assignment.rejectionCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-red-700 tabular-nums">
                    Đã từ chối {assignment.rejectionCount} lần
                  </span>
                </>
              )}
            </div>
            <h2 className="text-lg font-bold text-slate-900 leading-snug">{assignment.title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6">
          {/* Two-column comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left: Principal Requirement */}
            <div className="space-y-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 pb-2 border-b border-slate-200">
                Yêu cầu Hiệu trưởng giao
              </h3>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                  <Flag className="w-3.5 h-3.5 text-[#C1272D]" />
                  Ưu tiên: {PRIORITY_LABELS[assignment.priority]}
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  {safeFormatDate(assignment.startDate)} – {safeFormatDate(assignment.dueDate)}
                </span>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                {assignment.description}
              </p>
              {assignment.linkUrl && (
                <div>
                  <p className="text-xs font-semibold text-slate-600 mb-1">Link tài liệu:</p>
                  <button
                    type="button"
                    onClick={() => openSafeExternalLink(assignment.linkUrl)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C1272D] hover:underline break-all text-left"
                  >
                    <Link2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{assignment.linkUrl}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </button>
                </div>
              )}
              <div>
                <p className="text-xs font-semibold text-slate-600 mb-2">
                  File đính kèm của Hiệu trưởng ({assignment.attachments.length})
                </p>
                <KpiAttachmentList attachments={assignment.attachments} compact />
              </div>
            </div>

            {/* Right: User Progress Report */}
            <div className="space-y-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 pb-2 border-b border-slate-200">
                Báo cáo tiến độ / Kết quả User nộp
              </h3>
              {!assignment.latestReport ? (
                <div className="p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-sm text-slate-500">
                  Cán bộ chưa nộp báo cáo tiến độ hoặc sản phẩm kết quả.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-600 tabular-nums">
                      Ngày báo cáo: <strong className="text-slate-900">{safeFormatDate(assignment.latestReport.reportDate)}</strong>
                      {lateDays > 0 ? (
                        <span className="ml-2 font-semibold text-amber-700">· Trễ {lateDays} ngày</span>
                      ) : (
                        <span className="ml-2 font-semibold text-emerald-700">· Đúng hạn</span>
                      )}
                    </span>
                    <span className="text-sm font-extrabold font-mono tabular-nums text-[#C1272D]">
                      {assignment.latestReport.progressPercent}% hoàn thành
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-[#C1272D] rounded-full transition-all"
                      style={{ width: `${Math.min(100, Math.max(0, assignment.latestReport.progressPercent))}%` }}
                    />
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-xs font-semibold text-slate-500 mb-1">Nội dung báo cáo:</p>
                    <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                      {assignment.latestReport.reportContent}
                    </p>
                  </div>
                  {assignment.latestReport.reportLinkUrl && (
                    <div>
                      <p className="text-xs font-semibold text-slate-600 mb-1">Link minh chứng / sản phẩm:</p>
                      <button
                        type="button"
                        onClick={() => openSafeExternalLink(assignment.latestReport?.reportLinkUrl)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline break-all text-left"
                      >
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{assignment.latestReport.reportLinkUrl}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </button>
                    </div>
                  )}
                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-2">
                      File kết quả User đính kèm ({assignment.latestReport.attachments.length})
                    </p>
                    <KpiAttachmentList attachments={assignment.latestReport.attachments} />
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Decision Area */}
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'reject' && (
            <div className="p-5 rounded-xl bg-red-50/70 border border-red-200 space-y-3">
              <h4 className="text-sm font-bold text-red-900">
                Từ chối & Yêu cầu làm lại
              </h4>
              <label className="block text-xs font-semibold text-red-800">
                Nội dung / Lý do từ chối <span className="text-[#C1272D]">* (bắt buộc)</span>
              </label>
              <textarea
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                rows={3}
                maxLength={4000}
                placeholder="Ghi rõ điểm chưa đạt, phần cần chỉnh sửa hoặc bổ sung minh chứng để cán bộ làm lại..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-red-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-red-600"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('none');
                    setError('');
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmReject()}
                  disabled={isSaving || !rejectionReason.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-50 text-xs font-bold text-white"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Xác nhận từ chối & gửi pop-up
                </button>
              </div>
            </div>
          )}

          {mode === 'approve' && (
            <div className="p-5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-emerald-900">
                  Chấp nhận kết quả & Chấm điểm KPI
                </h4>
                <span className="text-xs text-emerald-800 tabular-nums">
                  Điểm đề xuất tự động: <strong>{suggested}/100</strong>
                  {lateDays > 0 ? ` (đã trừ ${Math.min(40, lateDays * 5)}đ do trễ ${lateDays} ngày)` : ''}
                  {assignment.rejectionCount > 0 ? ` (đã trừ ${Math.min(20, assignment.rejectionCount * 5)}đ do bị từ chối ${assignment.rejectionCount} lần)` : ''}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-emerald-900 mb-1">
                    Điểm KPI (0 – 100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={kpiScore}
                    onChange={(e) => setKpiScore(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-300 bg-white text-lg font-extrabold font-mono tabular-nums text-emerald-800"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-emerald-900 mb-1">
                    Nhận xét của Hiệu trưởng
                  </label>
                  <textarea
                    value={adminNote}
                    onChange={(e) => setAdminNote(e.target.value)}
                    rows={2}
                    maxLength={4000}
                    placeholder="Ví dụ: Hoàn thành tốt, minh chứng đầy đủ và đúng tiến độ."
                    className="w-full px-3.5 py-2 rounded-xl border border-emerald-300 bg-white text-sm text-slate-900"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('none');
                    setError('');
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmApprove()}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-xs font-bold text-white"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Xác nhận chấp nhận ({kpiScore}đ)
                </button>
              </div>
            </div>
          )}

          {/* History Timeline */}
          <div className="space-y-2.5 pt-2 border-t border-slate-200">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Lịch sử trao đổi & Phê duyệt ({assignment.history.length})
            </h3>
            <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
              {[...assignment.history].reverse().map((log) => (
                <div key={log.id} className="flex items-start gap-2.5 text-xs py-1.5 border-b border-slate-100 last:border-0">
                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-slate-800">{log.actorName}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-500 tabular-nums">
                      {new Date(log.timestamp).toLocaleString('vi-VN')}
                    </span>
                    <p className="text-slate-600 mt-0.5 leading-relaxed">{log.message}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer Decision Triggers */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700"
          >
            Đóng
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMode('reject');
                setError('');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-sm font-bold text-[#C1272D] transition-colors whitespace-nowrap"
            >
              <XCircle className="w-4 h-4" />
              <span>Từ chối & Yêu cầu làm lại</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('approve');
                setError('');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-sm font-bold text-white transition-colors whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Chấp nhận kết quả</span>
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

// ==================== USER: PROGRESS REPORT MODAL ====================

interface UserReportModalProps {
  user: User;
  assignment: KpiAssignment;
  hasDriveToken: boolean;
  onRequestDriveAccess: (interactive: boolean, requiredScope?: string) => Promise<string | null>;
  onSubmit: (report: {
    reportTitle?: string;
    progressPercent: number;
    reportContent: string;
    actualStartDate?: string;
    reportDate: string;
    reportLinkUrl?: string;
    attachments: KpiAttachment[];
  }) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const UserReportModal: React.FC<UserReportModalProps> = ({
  user,
  assignment,
  hasDriveToken,
  onRequestDriveAccess,
  onSubmit,
  onClose,
  onNotify,
}) => {
  const today = getVietnamTodayISO();
  const prev = assignment.latestReport;

  const [reportTitle, setReportTitle] = useState(prev?.reportTitle || assignment.title);
  const [progressPercent, setProgressPercent] = useState<number>(prev?.progressPercent ?? 100);
  const [reportContent, setReportContent] = useState(prev?.reportContent || '');
  const [actualStartDate, setActualStartDate] = useState(prev?.actualStartDate || assignment.startDate || today);
  const [reportDate, setReportDate] = useState(today);
  const [reportLinkUrl, setReportLinkUrl] = useState(prev?.reportLinkUrl || '');
  const [attachments, setAttachments] = useState<KpiAttachment[]>(prev?.attachments || []);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    setIsUploading(true);
    try {
      const uploaded = await uploadSelectedFiles({
        files: fileList,
        uploaderEmail: user.email,
        targetEmail: assignment.adminEmail,
        hasDriveToken,
        onRequestDriveAccess,
        onNotify,
      });
      setAttachments((prevList) => [...prevList, ...uploaded].slice(0, 20));
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!reportContent.trim()) {
      setError('Vui lòng nhập Nội dung báo cáo tiến độ / kết quả thực hiện.');
      return;
    }
    setIsSubmitting(true);
    try {
      await onSubmit({
        reportTitle: reportTitle.trim() || assignment.title,
        progressPercent: Math.max(0, Math.min(100, Math.round(progressPercent))),
        reportContent: reportContent.trim(),
        actualStartDate: actualStartDate || undefined,
        reportDate: reportDate || today,
        reportLinkUrl: reportLinkUrl.trim() || undefined,
        attachments,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi báo cáo.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-2xl max-h-[92vh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900">
              {assignment.status === 'rejected'
                ? 'Báo cáo lại sau khi chỉnh sửa'
                : 'Báo cáo tiến độ / Nộp kết quả'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Gửi trực tiếp tới Hiệu trưởng: {assignment.adminName} ({assignment.adminEmail})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-5">
          {assignment.status === 'rejected' && assignment.latestReview?.rejectionReason && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
              <p className="font-bold">Nội dung Hiệu trưởng yêu cầu chỉnh sửa:</p>
              <p className="text-sm text-red-800 whitespace-pre-wrap">
                {assignment.latestReview.rejectionReason}
              </p>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Tên công việc báo cáo
            </label>
            <input
              type="text"
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
              maxLength={512}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">
                Tiến độ hoàn thành
              </label>
              <span className="text-base font-extrabold font-mono tabular-nums text-[#C1272D]">
                {progressPercent}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={progressPercent}
              onChange={(e) => setProgressPercent(Number(e.target.value))}
              className="w-full accent-[#C1272D] cursor-pointer"
            />
            <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
              <span>0%</span>
              <span>25%</span>
              <span>50%</span>
              <span>75%</span>
              <span>100%</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Nội dung báo cáo tiến độ / Kết quả thực hiện <span className="text-[#C1272D]">*</span>
            </label>
            <textarea
              value={reportContent}
              onChange={(e) => setReportContent(e.target.value)}
              rows={4}
              maxLength={8000}
              placeholder="Trình bày rõ công việc đã thực hiện, kết quả đạt được hoặc khó khăn vướng mắc..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Ngày bắt đầu thực tế
              </label>
              <input
                type="date"
                value={actualStartDate}
                onChange={(e) => setActualStartDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Ngày báo cáo
              </label>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Link minh chứng / Sản phẩm (URL)
            </label>
            <input
              type="text"
              value={reportLinkUrl}
              onChange={(e) => setReportLinkUrl(e.target.value)}
              maxLength={2048}
              placeholder="https://drive.google.com/..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-700">
                File đính kèm kết quả (tự chia sẻ cho Hiệu trưởng)
              </label>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer transition-colors whitespace-nowrap">
                {isUploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{isUploading ? 'Đang tải...' : 'Đính kèm file kết quả'}</span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFilePick(e)}
                  disabled={isUploading}
                />
              </label>
            </div>
            <KpiAttachmentList
              attachments={attachments}
              onRemove={(id) => setAttachments((prevList) => prevList.filter((a) => a.id !== id))}
              compact
            />
          </div>
        </form>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
            disabled={isSubmitting || isUploading}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-sm font-bold text-white"
          >
            {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>Gửi báo cáo lên Hiệu trưởng</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
};

// ==================== ADMIN: ADD / EDIT USER ACCOUNT MODAL ====================

interface AccountFormModalProps {
  editingAccount?: KpiAccount | null;
  onSave: (payload: {
    email: string;
    fullName: string;
    position?: string;
    department?: string;
    role: KpiRole;
    isActive: boolean;
  }, isNew: boolean) => Promise<void>;
  onClose: () => void;
}

export const AccountFormModal: React.FC<AccountFormModalProps> = ({
  editingAccount,
  onSave,
  onClose,
}) => {
  const [email, setEmail] = useState(editingAccount?.email || '');
  const [fullName, setFullName] = useState(editingAccount?.fullName || '');
  const [position, setPosition] = useState(editingAccount?.position || '');
  const [department, setDepartment] = useState(editingAccount?.department || '');
  const [role, setRole] = useState<KpiRole>(editingAccount?.role || 'user');
  const [isActive, setIsActive] = useState<boolean>(editingAccount?.isActive ?? true);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = normalizeEmail(email);
    if (!isValidGmailAddress(clean)) {
      setError('Vui lòng nhập đúng địa chỉ Email Google (ví dụ: nguyenvana@gmail.com).');
      return;
    }
    if (!fullName.trim()) {
      setError('Vui lòng nhập Họ và tên cán bộ / giáo viên.');
      return;
    }
    setIsSaving(true);
    try {
      await onSave(
        {
          email: clean,
          fullName: fullName.trim(),
          position: position.trim() || undefined,
          department: department.trim() || undefined,
          role,
          isActive,
        },
        !editingAccount
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu tài khoản.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-5 h-5 text-[#C1272D]" />
            <h2 className="text-base font-bold text-slate-900">
              {editingAccount ? 'Cập nhật thông tin nhân sự' : 'Thêm tài khoản User (Gmail)'}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {(error.includes('permission-denied') || error.includes('Firestore Rules')) && (
                <FirestoreRulesActions compact />
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Tài khoản Google (Gmail) <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={Boolean(editingAccount)}
              placeholder="giaovien@gmail.com"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Họ và tên cán bộ / giáo viên <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              maxLength={200}
              placeholder="Ví dụ: Nguyễn Văn An"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Chức vụ</label>
              <input
                type="text"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                maxLength={120}
                placeholder="VD: Giáo viên, Tổ trưởng CM"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Tổ chuyên môn / Bộ phận</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                maxLength={160}
                placeholder="VD: Tổ Toán - Tin, Văn phòng"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Vai trò</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as KpiRole)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
              >
                <option value="user">Người dùng (Cán bộ / GV)</option>
                <option value="admin">Quản trị viên (Hiệu trưởng)</option>
              </select>
            </div>
            <label className="flex items-center gap-2.5 pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 accent-[#C1272D]"
              />
              <span className="text-sm font-semibold text-slate-800">Cho phép truy cập KPI</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-sm font-bold text-white"
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{editingAccount ? 'Lưu cập nhật' : 'Thêm tài khoản'}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};
