import React from 'react';
import { motion } from 'motion/react';
import {
  ClipboardList,
  CheckCircle2,
  XCircle,
  Send,
  Paperclip,
  Calendar,
  Flag,
  ArrowRight,
  Clock,
  X,
} from 'lucide-react';
import { KpiNotification } from '../types/kpi';
import { PRIORITY_LABELS } from '../services/kpiService';
import { safeFormatDate } from '../utils/dateUtils';

interface KpiPopupNotificationProps {
  notification: KpiNotification;
  pendingCount: number;
  onViewNow: (notification: KpiNotification) => void;
  onDismiss: (notification: KpiNotification) => void;
}

export const KpiPopupNotification: React.FC<KpiPopupNotificationProps> = ({
  notification,
  pendingCount,
  onViewNow,
  onDismiss,
}) => {
  const t = notification.type;
  const isRejected = t === 'TASK_REJECTED' || t === 'admin_rejected';
  const isApproved = t === 'TASK_APPROVED' || t === 'admin_approved';
  const isSubmitted = t === 'REPORT_SUBMITTED' || t === 'user_submitted';
  const isNewAssignment = t === 'TASK_ASSIGNED' || t === 'new_assignment';

  const headerConfig = isRejected
    ? {
        eyebrow: 'BÁO CÁO CÔNG VIỆC BỊ TỪ CHỐI',
        accentBg: 'bg-red-700',
        surfaceBorder: 'border-red-300',
        icon: XCircle,
        ctaLabel: 'Xem công việc & Nộp lại báo cáo',
        dismissLabel: 'Đã hiểu',
      }
    : isNewAssignment
    ? {
        eyebrow: 'CÔNG VIỆC MỚI TỪ HIỆU TRƯỞNG',
        accentBg: 'bg-[#C1272D]',
        surfaceBorder: 'border-red-200',
        icon: ClipboardList,
        ctaLabel: 'Xem chi tiết & Tiếp nhận ngay',
        dismissLabel: 'Đã hiểu (Xem sau)',
      }
    : isApproved
    ? {
        eyebrow: 'KẾT QUẢ ĐÃ ĐƯỢC PHÊ DUYỆT',
        accentBg: 'bg-emerald-700',
        surfaceBorder: 'border-emerald-200',
        icon: CheckCircle2,
        ctaLabel: 'Xem điểm KPI & Nhận xét',
        dismissLabel: 'Đã hiểu',
      }
    : isSubmitted
    ? {
        eyebrow: 'BÁO CÁO TIẾN ĐỘ MỚI CẦN DUYỆT',
        accentBg: 'bg-indigo-700',
        surfaceBorder: 'border-indigo-200',
        icon: Send,
        ctaLabel: 'Mở kiểm tra & Phê duyệt',
        dismissLabel: 'Xem sau',
      }
    : {
        eyebrow: 'CẬP NHẬT TIẾN ĐỘ CÔNG VIỆC',
        accentBg: 'bg-slate-800',
        surfaceBorder: 'border-slate-200',
        icon: CheckCircle2,
        ctaLabel: 'Xem chi tiết công việc',
        dismissLabel: 'Đã hiểu',
      };

  const Icon = headerConfig.icon;
  const priorityLabel = notification.priority ? PRIORITY_LABELS[notification.priority] : undefined;
  const title = notification.taskTitle || notification.assignmentTitle;
  const reasonText = notification.reason || notification.rejectionReason || '';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kpi-popup-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className={`w-full max-w-lg bg-white rounded-2xl border ${headerConfig.surfaceBorder} shadow-2xl overflow-hidden`}
      >
        {/* Header Strip */}
        <div className={`${headerConfig.accentBg} px-6 py-4 text-white flex items-start justify-between gap-3`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Icon className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold tracking-wide text-white">
                {headerConfig.eyebrow}
              </p>
              <p className="text-xs text-white/85 truncate mt-0.5">
                {notification.senderName} ({notification.senderEmail})
                {pendingCount > 1 ? ` · Còn ${pendingCount} thông báo` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(notification)}
            aria-label="Đóng thông báo"
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          <div>
            <h2
              id="kpi-popup-title"
              className="text-lg font-bold text-slate-900 leading-snug"
            >
              {title}
            </h2>
            {!isRejected && (
              <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                {notification.message}
              </p>
            )}
            <p className="inline-flex items-center gap-1.5 text-xs text-slate-500 mt-2 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              Thời điểm: {new Date(notification.createdAt).toLocaleString('vi-VN')}
            </p>
          </div>

          {/* Metadata Row */}
          {!isRejected && (priorityLabel || notification.dueDate || (notification.attachmentCount ?? 0) > 0) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 border-y border-slate-100 text-xs text-slate-600">
              {priorityLabel && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                  <Flag className="w-3.5 h-3.5 text-[#C1272D]" />
                  Ưu tiên: {priorityLabel}
                </span>
              )}
              {notification.dueDate && (
                <span className="inline-flex items-center gap-1.5 tabular-nums font-medium">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  Hạn: {safeFormatDate(notification.dueDate)}
                </span>
              )}
              {(notification.attachmentCount ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1.5 tabular-nums font-medium">
                  <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                  {notification.attachmentCount} tệp đính kèm
                </span>
              )}
            </div>
          )}

          {/* Rejection Reason Callout */}
          {isRejected && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-1.5">
              <p className="text-xs font-bold text-red-900">
                Lý do từ chối từ Hiệu trưởng:
              </p>
              <p className="text-sm font-medium text-red-900 leading-relaxed whitespace-pre-wrap">
                {reasonText || 'Vui lòng kiểm tra lại nội dung và nộp lại báo cáo.'}
              </p>
            </div>
          )}

          {/* Approved KPI Score Highlight */}
          {isApproved && typeof notification.kpiScore === 'number' && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-emerald-900">
                Điểm đánh giá KPI đầu việc
              </span>
              <span className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums">
                {notification.kpiScore}/100
              </span>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onDismiss(notification)}
              className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition-colors whitespace-nowrap"
            >
              {headerConfig.dismissLabel}
            </button>
            <button
              type="button"
              onClick={() => onViewNow(notification)}
              className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold text-white transition-colors whitespace-nowrap ${
                isApproved
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : isSubmitted
                  ? 'bg-indigo-700 hover:bg-indigo-800'
                  : 'bg-[#C1272D] hover:bg-[#A02025]'
              }`}
            >
              <span>{headerConfig.ctaLabel}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
