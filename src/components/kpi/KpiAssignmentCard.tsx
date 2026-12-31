import React from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Flag,
  Link2,
  Paperclip,
  Pencil,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import { KpiAssignment, KpiAssignmentStatus } from '../../types/kpi';
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  openSafeExternalLink,
} from '../../services/kpiService';
import { safeFormatDate } from '../../utils/dateUtils';
import { KpiAttachmentList } from './KpiModals';

const STATUS_STYLE_MAP: Record<KpiAssignmentStatus, string> = {
  assigned: 'text-slate-700',
  accepted: 'text-blue-700',
  submitted: 'text-amber-700',
  rejected: 'text-[#C1272D]',
  approved: 'text-emerald-700',
};

interface KpiAssignmentCardProps {
  assignment: KpiAssignment;
  isAdmin: boolean;
  isUser: boolean;
  onEdit: (assignment: KpiAssignment) => void;
  onDelete: (assignment: KpiAssignment) => void;
  onReview: (assignment: KpiAssignment) => void;
  onAccept: (assignment: KpiAssignment) => void;
  onReport: (assignment: KpiAssignment) => void;
}

export const KpiAssignmentCard = React.memo<KpiAssignmentCardProps>(
  ({ assignment, isAdmin, isUser, onEdit, onDelete, onReview, onAccept, onReport }) => {
    const isRejected = assignment.status === 'rejected';
    const isApproved = assignment.status === 'approved';
    const isSubmitted = assignment.status === 'submitted';

    return (
      <article
        id={`kpi-card-${assignment.id}`}
        className={`bg-white rounded-2xl border p-5 space-y-4 transition-shadow hover:shadow-sm ${
          isRejected ? 'border-red-300' : 'border-slate-200'
        }`}
      >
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

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className={`font-bold ${STATUS_STYLE_MAP[assignment.status]}`}>
                {STATUS_LABELS[assignment.status]}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                <Flag
                  className={`w-3.5 h-3.5 ${
                    assignment.priority === 'high'
                      ? 'text-[#C1272D]'
                      : assignment.priority === 'medium'
                      ? 'text-amber-600'
                      : 'text-slate-400'
                  }`}
                />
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

          {isApproved && typeof assignment.latestReview?.kpiScore === 'number' && (
            <div className="shrink-0 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-center min-w-[100px]">
              <p className="text-[11px] font-semibold text-emerald-800">Điểm KPI</p>
              <p className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums">
                {assignment.latestReview.kpiScore}
              </p>
            </div>
          )}
        </div>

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
                  onClick={() => onEdit(assignment)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Sửa</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(assignment)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-[#C1272D]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa</span>
                </button>
                <button
                  type="button"
                  onClick={() => onReview(assignment)}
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
                    onClick={() => onAccept(assignment)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Tiếp nhận công việc</span>
                  </button>
                )}
                {(assignment.status === 'accepted' || assignment.status === 'rejected') && (
                  <button
                    type="button"
                    onClick={() => onReport(assignment)}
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
                    onClick={() => onReport(assignment)}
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
  }
);
KpiAssignmentCard.displayName = 'KpiAssignmentCard';
