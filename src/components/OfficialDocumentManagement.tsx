import React, { useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileDown,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { OfficialDocument, OfficialDocumentAttachment, User } from '../types';
import {
  fileToDataUrl,
  formatDocDateVi,
  formatFileSize,
  generateId,
  getFileCategory,
  getVietnamDateParts,
  getVietnamTodayISO,
  sortOfficialDocuments,
} from '../utils/dateUtils';
import { driveService } from '../services/driveService';
import { FileIcon } from './FileIcon';

interface OfficialDocumentManagementProps {
  user: User;
  documents: OfficialDocument[];
  isAuthenticated: boolean;
  hasDriveToken: boolean;
  isSigningIn?: boolean;
  onSignIn: () => void;
  onRequestDriveAccess: (interactive: boolean) => Promise<string | null>;
  onSaveDocument: (docItem: OfficialDocument) => Promise<OfficialDocument>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onBackHome: () => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const OfficialDocumentManagement: React.FC<OfficialDocumentManagementProps> = ({
  user,
  documents,
  isAuthenticated,
  hasDriveToken,
  isSigningIn = false,
  onSignIn,
  onRequestDriveAccess,
  onSaveDocument,
  onDeleteDocument,
  onBackHome,
  onNotify,
}) => {
  const currentYear = useMemo(() => getVietnamDateParts().year, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'đến' | 'đi'>('all');
  const [selectedYear, setSelectedYear] = useState<string>(String(currentYear));
  const [pageSize, setPageSize] = useState<number>(20); // 0 = all
  const [page, setPage] = useState(1);

  const [showAddModal, setShowAddModal] = useState(false);
  const [viewDoc, setViewDoc] = useState<OfficialDocument | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OfficialDocument | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExportingWord, setIsExportingWord] = useState(false);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);

  // Build available years list (current, 2 prior, plus all years in docs, desc)
  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);
    for (const d of documents) {
      if (d.year && Number.isFinite(d.year)) set.add(d.year);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [documents, currentYear]);

  const sortedDocs = useMemo(() => sortOfficialDocuments(documents), [documents]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedDocs.filter((d) => {
      if (typeFilter !== 'all' && d.documentType !== typeFilter) return false;
      if (selectedYear !== 'all' && String(d.year) !== selectedYear) return false;
      if (!q) return true;
      const inAtts = (d.attachments || []).some((att) => att.name.toLowerCase().includes(q));
      return (
        (d.docNumber || '').toLowerCase().includes(q) ||
        (d.summary || '').toLowerCase().includes(q) ||
        (d.source || '').toLowerCase().includes(q) ||
        inAtts
      );
    });
  }, [sortedDocs, searchQuery, typeFilter, selectedYear]);

  // Reset to page 1 when filters change
  const updateFilter = <T,>(setter: (val: T) => void, value: T) => {
    setter(value);
    setPage(1);
  };

  const totalItems = filteredDocuments.length;
  const effectivePageSize = pageSize === 0 ? Math.max(totalItems, 1) : pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * effectivePageSize;
  const endIdx = Math.min(startIdx + effectivePageSize, totalItems);
  const paginatedDocs = filteredDocuments.slice(startIdx, endIdx);

  // Quick KPI stats based on filtered list
  const stats = useMemo(() => {
    let incoming = 0;
    let outgoing = 0;
    let fileCount = 0;
    for (const d of filteredDocuments) {
      if (d.documentType === 'đến') incoming++;
      else outgoing++;
      fileCount += d.attachments?.length || 0;
    }
    return { total: filteredDocuments.length, incoming, outgoing, fileCount };
  }, [filteredDocuments]);

  const handleConnectDrive = async () => {
    setIsConnectingDrive(true);
    try {
      let token = await onRequestDriveAccess(false);
      if (!token) token = await onRequestDriveAccess(true);
      if (token) {
        const yearToEnsure = selectedYear === 'all' ? currentYear : Number(selectedYear);
        await driveService.getOrCreateYearFolder(token, 'Quản lý văn bản', yearToEnsure);
        onNotify(`Đã kết nối Google Drive và sẵn sàng thư mục "Quản lý văn bản/${yearToEnsure}".`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể kết nối Google Drive.', 'error');
    } finally {
      setIsConnectingDrive(false);
    }
  };

  const handleExportWord = async () => {
    if (filteredDocuments.length === 0 || isExportingWord) return;
    setIsExportingWord(true);
    try {
      const { exportOfficialDocsDocx } = await import('../utils/wordExport');
      await exportOfficialDocsDocx(filteredDocuments, selectedYear);
      onNotify('Đã xuất bảng thống kê Word (.docx) thành công!', 'success');
    } catch (err) {
      console.error(err);
      onNotify('Không thể xuất file Word thống kê.', 'error');
    } finally {
      setIsExportingWord(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await onDeleteDocument(deleteTarget.id);

      const driveIds = (deleteTarget.attachments || [])
        .map((att) => att.driveFileId || att.id)
        .filter((id): id is string => Boolean(id && !id.startsWith('local_')));

      if (driveIds.length > 0 && hasDriveToken) {
        const token = await onRequestDriveAccess(false);
        if (token) {
          for (const fid of driveIds) {
            try {
              await driveService.deleteFile(token, fid);
            } catch (err) {
              console.warn('Không thể xóa file Drive của văn bản:', fid, err);
            }
          }
        }
      }

      onNotify(`Đã xóa văn bản số "${deleteTarget.docNumber}".`, 'success');
      setDeleteTarget(null);
    } catch {
      onNotify('Có lỗi xảy ra khi xóa văn bản.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sticky Top Header */}
      <div className="sticky top-[var(--doc-sticky-top,64px)] z-20 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-2xl px-4 sm:px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackHome}
            title="Quay lại Tiến độ công việc"
            className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 shrink-0 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 truncate">Quản Lý Văn Bản</h1>
            <p className="text-xs text-slate-500 truncate">
              Tự động phân loại thư mục theo năm trên Google Drive (Quản lý văn bản/&#123;Năm&#125;)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={filteredDocuments.length === 0 || isExportingWord}
            onClick={handleExportWord}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {isExportingWord ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            Xuất file Word thống kê
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Thêm văn bản lưu mới
          </button>
        </div>
      </div>

      {/* Google Drive Status Bar (Zero-friction auto-connected when signed in) */}
      {isAuthenticated && hasDriveToken ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 sm:px-5 py-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-semibold">
            Google Drive đã kết nối tự động theo tài khoản ({user.email || user.name})
          </span>
          <span className="text-emerald-400 hidden sm:inline">•</span>
          <span className="text-xs text-emerald-800">
            Thư mục lưu:{' '}
            <strong className="font-mono text-emerald-950">
              Quản lý văn bản/{selectedYear === 'all' ? currentYear : selectedYear}
            </strong>
          </span>
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-100 text-amber-700 shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-900">Google Drive lưu trữ văn bản</span>
                <span className="text-xs font-semibold text-amber-800">
                  {isAuthenticated
                    ? '· Chưa cấp quyền Drive (dự phòng lưu cục bộ)'
                    : '· Chưa đăng nhập Google (dự phòng lưu cục bộ)'}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Thư mục đích tự động:{' '}
                <strong className="font-mono text-slate-800">
                  Quản lý văn bản/{selectedYear === 'all' ? currentYear : selectedYear}
                </strong>
              </p>
            </div>
          </div>
          {isAuthenticated ? (
            <button
              type="button"
              disabled={isConnectingDrive}
              onClick={handleConnectDrive}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {isConnectingDrive ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
              Cấp quyền Google Drive
            </button>
          ) : (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={onSignIn}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {isSigningIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
              {isSigningIn ? 'Đang mở Google...' : 'Đăng nhập Google để kết nối Drive'}
            </button>
          )}
        </div>
      )}

      {/* 4 Quick Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Tổng văn bản lưu</span>
            <FileText className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-3xl font-extrabold text-slate-900 tabular-nums mt-2">{stats.total}</p>
        </div>

        <div className="bg-white border border-blue-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-blue-700">
            <span>Văn bản đến</span>
            <ArrowDownLeft className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-3xl font-extrabold text-[#1E40AF] tabular-nums mt-2">{stats.incoming}</p>
        </div>

        <div className="bg-white border border-red-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#991B1B]">
            <span>Văn bản đi</span>
            <ArrowUpRight className="w-4 h-4 text-[#C1272D]" />
          </div>
          <p className="text-3xl font-extrabold text-[#C1272D] tabular-nums mt-2">{stats.outgoing}</p>
        </div>

        <div className="bg-white border border-emerald-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>File đính kèm</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-3xl font-extrabold text-emerald-700 tabular-nums mt-2">{stats.fileCount}</p>
        </div>
      </div>

      {/* Advanced Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => updateFilter(setSearchQuery, e.target.value)}
            placeholder="Tìm theo số văn bản, trích yếu, cơ quan ban hành hoặc tên file đính kèm..."
            className="w-full pl-9 pr-9 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => updateFilter(setSearchQuery, '')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label="Xóa tìm kiếm"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 gap-1">
            <button
              type="button"
              onClick={() => updateFilter(setTypeFilter, 'all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                typeFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              onClick={() => updateFilter(setTypeFilter, 'đến')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                typeFilter === 'đến' ? 'bg-blue-700 text-white' : 'text-slate-600 hover:text-blue-700'
              }`}
            >
              Văn bản Đến
            </button>
            <button
              type="button"
              onClick={() => updateFilter(setTypeFilter, 'đi')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                typeFilter === 'đi' ? 'bg-[#C1272D] text-white' : 'text-slate-600 hover:text-[#C1272D]'
              }`}
            >
              Văn bản Đi
            </button>
          </div>

          <select
            aria-label="Chọn năm lưu trữ"
            value={selectedYear}
            onChange={(e) => updateFilter(setSelectedYear, e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800"
          >
            {availableYears.map((yr) => (
              <option key={yr} value={String(yr)}>
                Năm {yr}
              </option>
            ))}
            <option value="all">Tất cả các năm</option>
          </select>
        </div>
      </div>

      {/* Table Card */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-800 tabular-nums">
            Có <strong className="text-[#C1272D]">{totalItems}</strong> văn bản khớp bộ lọc
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-500">
            <Lock className="w-3.5 h-3.5" />
            File đính kèm hiển thị dạng chỉ xem (Read-only)
          </span>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full min-w-[950px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                <th className="py-3 px-4 w-14 text-center">STT</th>
                <th className="py-3 px-4 w-32">Loại văn bản</th>
                <th className="py-3 px-4 w-40">Số văn bản</th>
                <th className="py-3 px-4">Nội dung tóm tắt</th>
                <th className="py-3 px-4 w-48">Nguồn văn bản</th>
                <th className="py-3 px-4 w-52">File đính kèm</th>
                <th className="py-3 px-4 w-28 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {paginatedDocs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-6 text-center">
                    <FileText className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                    <p className="text-sm font-semibold text-slate-700">
                      {documents.length === 0
                        ? 'Chưa có văn bản đi/đến nào được lưu trữ'
                        : 'Không tìm thấy văn bản khớp bộ lọc hiện tại'}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Nhấn &quot;Thêm văn bản lưu mới&quot; để số hóa công văn và tự động phân loại theo năm.
                    </p>
                  </td>
                </tr>
              ) : (
                paginatedDocs.map((docItem, idx) => {
                  const isIncoming = docItem.documentType === 'đến';
                  return (
                    <tr key={docItem.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 text-center text-xs font-medium text-slate-500 tabular-nums">
                        {startIdx + idx + 1}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-bold whitespace-nowrap ${
                            isIncoming ? 'text-[#1E40AF]' : 'text-[#991B1B]'
                          }`}
                        >
                          {isIncoming ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          {isIncoming ? 'Văn bản Đến' : 'Văn bản Đi'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-block font-mono text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-md px-2 py-1">
                          {docItem.docNumber || '—'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <p
                          className="text-xs font-medium text-slate-900 line-clamp-2 leading-relaxed"
                          title={docItem.summary}
                        >
                          {docItem.summary}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                          {formatDocDateVi(docItem.releaseDate)} · Năm {docItem.year}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 text-xs text-slate-700" title={docItem.source}>
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{docItem.source || '—'}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {!docItem.attachments || docItem.attachments.length === 0 ? (
                          <span className="text-xs italic text-slate-400">Không có file</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {docItem.attachments.map((att) => {
                              const cat = getFileCategory(att.name, att.mimeType);
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setViewDoc(docItem)}
                                  title={`Chỉ xem: ${att.name}`}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold hover:opacity-80 transition-opacity max-w-[160px] ${cat.badgeClass}`}
                                >
                                  <span>{cat.label}</span>
                                  <span className="truncate font-normal">{att.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewDoc(docItem)}
                            title="Xem chi tiết (Read-only)"
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(docItem)}
                            title="Xóa văn bản"
                            className="p-1.5 rounded-lg text-[#C1272D] hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="tabular-nums">
              Hiển thị <strong>{totalItems === 0 ? 0 : startIdx + 1}</strong> -{' '}
              <strong>{endIdx}</strong> trên tổng số <strong>{totalItems}</strong> văn bản
            </span>
            <select
              aria-label="Số dòng mỗi trang"
              value={pageSize}
              onChange={(e) => updateFilter(setPageSize, Number(e.target.value))}
              className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
            >
              <option value={20}>20 / trang</option>
              <option value={40}>40 / trang</option>
              <option value={50}>50 / trang</option>
              <option value={0}>Tất cả</option>
            </select>
          </div>

          <div className="inline-flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 font-semibold"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Trang trước
            </button>
            <span className="tabular-nums font-semibold text-slate-800 px-1">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 font-semibold"
            >
              Trang sau
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Add Document Modal */}
      <AnimatePresence>
        {showAddModal && (
          <AddOfficialDocModal
            user={user}
            hasDriveToken={hasDriveToken}
            onRequestDriveAccess={onRequestDriveAccess}
            onSave={async (docItem) => {
              await onSaveDocument(docItem);
              setShowAddModal(false);
              setSelectedYear(String(docItem.year));
              setPage(1);
              onNotify(`Đã lưu văn bản số "${docItem.docNumber}".`, 'success');
            }}
            onClose={() => setShowAddModal(false)}
            onNotify={onNotify}
          />
        )}
      </AnimatePresence>

      {/* View Detail Modal (Read-Only) */}
      <AnimatePresence>
        {viewDoc && (
          <ViewOfficialDocModal docItem={viewDoc} onClose={() => setViewDoc(null)} />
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
                  <h3 className="text-base font-bold text-slate-900">Xác nhận xóa văn bản</h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Xóa văn bản số <strong>{deleteTarget.docNumber}</strong> sẽ đồng thời{' '}
                    <strong>xóa toàn bộ file đính kèm liên quan trên Google Drive</strong> (nếu có). Thao tác này không thể hoàn tác.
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
    </div>
  );
};

// ==================== ADD OFFICIAL DOC MODAL ====================

interface AddOfficialDocModalProps {
  user: User;
  hasDriveToken: boolean;
  onRequestDriveAccess: (interactive: boolean) => Promise<string | null>;
  onSave: (docItem: OfficialDocument) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const AddOfficialDocModal: React.FC<AddOfficialDocModalProps> = ({
  user,
  onRequestDriveAccess,
  onSave,
  onClose,
  onNotify,
}) => {
  const [documentType, setDocumentType] = useState<'đến' | 'đi'>('đến');
  const [docNumber, setDocNumber] = useState('');
  const [releaseDate, setReleaseDate] = useState(getVietnamTodayISO());
  const [source, setSource] = useState('');
  const [summary, setSummary] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatusMsg, setSaveStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const extractedYear = useMemo(() => {
    const m = /^(\d{4})/.exec(releaseDate);
    return m ? Number(m[1]) : getVietnamDateParts().year;
  }, [releaseDate]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setSelectedFiles((prev) => [...prev, ...files].slice(0, 20));
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docNumber.trim() || !source.trim() || !summary.trim()) {
      onNotify('Vui lòng nhập đầy đủ Số văn bản, Nguồn/Cơ quan và Nội dung tóm tắt.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      let driveFolderId: string | undefined;
      const attachments: OfficialDocumentAttachment[] = [];

      if (selectedFiles.length > 0) {
        let token = await onRequestDriveAccess(false);
        if (token) {
          try {
            setSaveStatusMsg(`Đang kiểm tra / tạo thư mục "Quản lý văn bản/${extractedYear}" trên Google Drive...`);
            const folders = await driveService.getOrCreateYearFolder(
              token,
              'Quản lý văn bản',
              extractedYear
            );
            driveFolderId = folders.yearFolderId;
          } catch (err) {
            console.warn('Không thể tạo thư mục năm trên Drive, chuyển lưu cục bộ:', err);
            token = null;
          }
        }

        for (let i = 0; i < selectedFiles.length; i++) {
          const f = selectedFiles[i];
          setSaveStatusMsg(`Đang tải file (${i + 1}/${selectedFiles.length}): ${f.name}`);
          if (token && driveFolderId) {
            try {
              const uploaded = await driveService.uploadFile(token, f, driveFolderId);
              attachments.push({
                id: uploaded.id,
                driveFileId: uploaded.id,
                name: uploaded.name,
                mimeType: uploaded.mimeType,
                size: f.size,
                webViewLink: uploaded.webViewLink,
                iconLink: uploaded.iconLink,
              });
              continue;
            } catch (uploadErr) {
              console.warn('Upload file văn bản thất bại, dùng DataURL dự phòng:', uploadErr);
            }
          }
          const dataUrl = await fileToDataUrl(f);
          attachments.push({
            id: generateId('local'),
            name: f.name,
            mimeType: f.type,
            size: f.size,
            dataUrl,
          });
        }
      }

      setSaveStatusMsg('Đang ghi dữ liệu văn bản...');
      const newDoc: OfficialDocument = {
        id: generateId('doc'),
        userId: user.id,
        documentType,
        docNumber: docNumber.trim(),
        summary: summary.trim(),
        source: source.trim(),
        releaseDate,
        year: extractedYear,
        attachments,
        driveFolderId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await onSave(newDoc);
    } catch (err) {
      console.error(err);
      onNotify('Không thể lưu văn bản mới.', 'error');
    } finally {
      setIsSaving(false);
      setSaveStatusMsg(null);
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
          <h2 className="text-lg font-bold text-slate-900">Thêm văn bản lưu mới</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 custom-scrollbar">
          {/* 2-col Document Type Toggle */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setDocumentType('đến')}
              className={`py-3 px-4 rounded-xl border-2 text-sm font-bold flex items-center justify-center gap-2 transition-all ${
                documentType === 'đến'
                  ? 'border-blue-700 bg-blue-50 text-[#1E40AF]'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              VĂN BẢN ĐẾN
            </button>
            <button
              type="button"
              onClick={() => setDocumentType('đi')}
              className={`py-3 px-4 rounded-xl border-2 text-sm font-bold flex items-center justify-center gap-2 transition-all ${
                documentType === 'đi'
                  ? 'border-[#C1272D] bg-red-50 text-[#991B1B]'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              VĂN BẢN ĐI
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Số văn bản <span className="text-[#C1272D]">*</span>
              </label>
              <input
                type="text"
                required
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                placeholder="VD: 12/QĐ-UBND, 05/TB-VP"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono bg-slate-50 focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {documentType === 'đến' ? 'Ngày nhận' : 'Ngày ban hành'} <span className="text-[#C1272D]">*</span>
              </label>
              <input
                type="date"
                required
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm tabular-nums bg-slate-50 focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {documentType === 'đến' ? 'Cơ quan phát hành / Nguồn gửi' : 'Nơi nhận / Cơ quan ban hành'}{' '}
              <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="text"
              required
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={
                documentType === 'đến'
                  ? 'VD: Sở Giáo dục & Đào tạo / UBND Huyện...'
                  : 'VD: Ban Giám hiệu / Các phòng ban trực thuộc...'
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nội dung tóm tắt / Trích yếu <span className="text-[#C1272D]">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Nhập trích yếu nội dung chính của văn bản..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:bg-white resize-y"
            />
          </div>

          {/* Target Drive Folder Info */}
          <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center gap-2.5 text-xs text-blue-900">
            <FolderOpen className="w-4 h-4 text-blue-700 shrink-0" />
            <span>
              Thư mục đích tự động trên Google Drive:{' '}
              <strong className="font-mono">Quản lý văn bản/{extractedYear}</strong>
            </span>
          </div>

          {/* File Picker */}
          <div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-4 px-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-[#C1272D] hover:bg-red-50/30 transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
            >
              <Upload className="w-5 h-5 text-[#C1272D]" />
              <span className="text-xs font-semibold text-slate-800">
                Chọn nhiều tệp văn bản đính kèm (.pdf, .doc, .docx, .xls, .xlsx, ảnh, .zip, .rar)
              </span>
              <span className="text-[11px] text-slate-500">
                Tự động dự phòng lưu cục bộ an toàn nếu chưa kết nối Google Drive
              </span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.zip,.rar"
              onChange={handleFileChange}
              className="hidden"
            />

            {selectedFiles.length > 0 && (
              <div className="space-y-2 mt-3">
                {selectedFiles.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileIcon name={f.name} mimeType={f.type} />
                      <span className="truncate font-medium text-slate-800">{f.name}</span>
                      <span className="text-slate-400 tabular-nums shrink-0">{formatFileSize(f.size)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-[#C1272D]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {saveStatusMsg && (
            <div className="flex items-center gap-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{saveStatusMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold disabled:opacity-60"
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              Lưu văn bản
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
};

// ==================== VIEW OFFICIAL DOC MODAL (READ-ONLY) ====================

const ViewOfficialDocModal: React.FC<{ docItem: OfficialDocument; onClose: () => void }> = ({
  docItem,
  onClose,
}) => {
  const isIncoming = docItem.documentType === 'đến';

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
        {/* Dark Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs mb-1">
              <span
                className={`font-bold ${
                  isIncoming ? 'text-blue-300' : 'text-red-300'
                }`}
              >
                {isIncoming ? 'VĂN BẢN ĐẾN' : 'VĂN BẢN ĐI'}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-200">{docItem.docNumber}</span>
            </div>
            <h2 className="text-base sm:text-lg font-bold leading-snug">Chi tiết hồ sơ văn bản (Chỉ đọc)</h2>
          </div>
          <button type="button" onClick={onClose} className="text-slate-300 hover:text-white p-1 shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 custom-scrollbar text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-4 border-b border-slate-100">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <p className="text-[11px] text-slate-500">Ngày văn bản</p>
              <p className="font-bold text-slate-900 tabular-nums mt-0.5">{formatDocDateVi(docItem.releaseDate)}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <p className="text-[11px] text-slate-500">Năm lưu trữ</p>
              <p className="font-bold text-slate-900 tabular-nums mt-0.5">Năm {docItem.year}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <p className="text-[11px] text-slate-500">Nguồn / Cơ quan</p>
              <p className="font-bold text-slate-900 truncate mt-0.5" title={docItem.source}>
                {docItem.source}
              </p>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Nội dung tóm tắt / Trích yếu</h3>
            <p className="text-slate-800 leading-relaxed whitespace-pre-wrap">{docItem.summary}</p>
          </div>

          {/* Read-only Security Notice */}
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2.5 text-xs text-amber-900">
            <Lock className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Chế độ bảo mật: File đính kèm chỉ cho phép <strong>xem/đọc</strong>, không chỉnh sửa trực tiếp trên hệ thống.
            </span>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
              Danh sách tệp đính kèm ({docItem.attachments?.length || 0})
            </h3>
            {!docItem.attachments || docItem.attachments.length === 0 ? (
              <p className="text-xs text-slate-400 italic">Không có file đính kèm.</p>
            ) : (
              <div className="space-y-2">
                {docItem.attachments.map((att) => {
                  const cat = getFileCategory(att.name, att.mimeType);
                  return (
                    <div
                      key={att.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileIcon name={att.name} mimeType={att.mimeType} iconLink={att.iconLink} className="w-5 h-5" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{att.name}</p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {cat.label} · {formatFileSize(att.size)} ·{' '}
                            {att.id.startsWith('local_') ? 'Lưu cục bộ' : 'Google Drive'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {att.webViewLink && (
                          <a
                            href={att.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Xem trên Drive
                          </a>
                        )}
                        {att.dataUrl && (
                          <a
                            href={att.dataUrl}
                            download={att.name}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-semibold"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Tải file
                          </a>
                        )}
                      </div>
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
