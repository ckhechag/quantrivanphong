import React from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Download, Sparkles, X, Zap, RotateCcw } from 'lucide-react';
import { JustUpdatedInfo, UpdaterStatusPayload } from '../electron';

interface UpdateToastProps {
  status: UpdaterStatusPayload;
  isApplying: boolean;
  autoApplyCountdown: number | null;
  justUpdatedInfo?: JustUpdatedInfo | null;
  onDismiss: () => void;
  onDeferAutoApply: () => void;
  onApplyOta: () => void;
  onOpenModal: () => void;
  onInstallExe: () => void;
  onDismissJustUpdated?: () => void;
}

export const UpdateToast: React.FC<UpdateToastProps> = ({
  status,
  isApplying,
  autoApplyCountdown,
  justUpdatedInfo,
  onDismiss,
  onDeferAutoApply,
  onApplyOta,
  onOpenModal,
  onInstallExe,
  onDismissJustUpdated,
}) => {
  // Post-update emerald congratulatory toast
  if (justUpdatedInfo) {
    const firstFeature = justUpdatedInfo.headline || justUpdatedInfo.features?.[0]?.title || '';
    const extraCount = Math.max(0, (justUpdatedInfo.features?.length || 0) - 1);
    return (
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 16, scale: 0.96 }}
        transition={{ duration: 0.18 }}
        className="fixed bottom-5 right-5 z-50 w-[356px] max-w-[calc(100vw-2.5rem)] bg-emerald-50 rounded-2xl shadow-xl p-4 border border-emerald-300 ring-1 ring-emerald-200/70"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <CheckCircle2 className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-950 leading-snug">
                MY WORK đã tự động cập nhật lên {justUpdatedInfo.webVersion}!
              </p>
              {firstFeature ? (
                <p className="text-[11px] text-emerald-900/85 mt-1 leading-snug line-clamp-2">
                  {firstFeature}
                  {extraCount > 0 ? ` (+${extraCount} cải tiến khác)` : ''}
                </p>
              ) : (
                <p className="text-[11px] text-emerald-900/80 mt-1 leading-snug">
                  Mọi dữ liệu và tài khoản Google của bạn vẫn được giữ nguyên.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissJustUpdated || onDismiss}
            aria-label="Đóng thông báo cập nhật thành công"
            className="p-1 rounded-md text-emerald-700/70 hover:text-emerald-950 hover:bg-emerald-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 mt-3.5">
          <button
            type="button"
            onClick={onDismissJustUpdated || onDismiss}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={() => {
              onDismissJustUpdated?.();
              onOpenModal();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Xem tính năng mới
          </button>
        </div>
      </motion.div>
    );
  }

  const isOtaReady = status.state === 'ota-ready-auto-apply';
  const isExeDownloaded = status.state === 'downloaded';
  const isOtaAvailable = status.state === 'ota-available';
  const hasCountdown = isOtaReady && autoApplyCountdown !== null && autoApplyCountdown > 0;
  const totalCountdownSeconds = Math.max(1, status.autoApplySeconds || 4);
  const progressPct = hasCountdown
    ? Math.max(0, Math.min(100, (autoApplyCountdown / totalCountdownSeconds) * 100))
    : 0;

  const versionTag =
    status.commitCount && status.commitSha
      ? `Rev #${status.commitCount} (${status.commitSha})`
      : status.webVersion || (status.version ? `v${status.version}` : '');

  const summary =
    status.headline ||
    status.features?.[0]?.title ||
    (status.releaseNotes || '')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(0, 2)
      .join(' · ');

  return (
    <motion.div
      initial={{ opacity: 0, y: 20, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 16, scale: 0.96 }}
      transition={{ duration: 0.18 }}
      className={`fixed bottom-5 right-5 z-50 w-[356px] max-w-[calc(100vw-2.5rem)] bg-white rounded-2xl shadow-xl p-4 border ${
        isOtaReady ? 'border-emerald-300 ring-1 ring-emerald-100' : 'border-red-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isOtaReady ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-[#C1272D]'
            }`}
          >
            {isOtaReady ? (
              <Sparkles className="w-4 h-4" />
            ) : isExeDownloaded ? (
              <RotateCcw className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="text-xs font-bold text-slate-900">
                {isOtaReady
                  ? hasCountdown
                    ? 'Đã tải xong tính năng mới!'
                    : 'Tính năng mới đã sẵn sàng!'
                  : isOtaAvailable
                  ? 'Có tính năng mới từ MY WORK!'
                  : isExeDownloaded
                  ? `Bản lõi v${status.version} đã sẵn sàng`
                  : `Đã có phiên bản mới v${status.version}`}
              </p>
              {versionTag && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono font-semibold text-slate-700 tabular-nums">
                  {versionTag}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 mt-1 leading-snug line-clamp-2">
              {hasCountdown
                ? `Tự động áp dụng sau ${autoApplyCountdown} giây...`
                : summary ||
                  (isOtaReady
                    ? 'Đã kiểm tra SHA-256 an toàn. Áp dụng ngay không cần cài lại .exe.'
                    : isExeDownloaded
                    ? 'Cập nhật im lặng tại chỗ và tự động mở lại ứng dụng.'
                    : 'Nhấn Xem & Cập nhật để xem danh sách tính năng mới.')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={hasCountdown ? onDeferAutoApply : onDismiss}
          aria-label="Ẩn thông báo cập nhật"
          className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Live 4s -> 0s countdown progress bar */}
      {hasCountdown && (
        <div className="mt-3">
          <div className="h-1.5 w-full rounded-full bg-emerald-100 overflow-hidden">
            <div
              className="h-full bg-emerald-600 rounded-full transition-all duration-1000 ease-linear"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {summary && (
            <p className="text-[10px] text-slate-500 mt-1.5 truncate">{summary}</p>
          )}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 mt-3.5">
        <button
          type="button"
          disabled={isApplying}
          onClick={hasCountdown ? onDeferAutoApply : onDismiss}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
        >
          Để sau
        </button>

        {isOtaReady ? (
          <button
            type="button"
            disabled={isApplying}
            onClick={onApplyOta}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-white text-xs font-semibold shadow-sm"
          >
            <Zap className="w-3.5 h-3.5" />
            {isApplying ? 'Đang áp dụng...' : 'Áp dụng ngay'}
          </button>
        ) : isExeDownloaded ? (
          <button
            type="button"
            onClick={onInstallExe}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Cập nhật &amp; Mở lại
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-xs font-semibold shadow-sm"
          >
            Xem &amp; Cập nhật
          </button>
        )}
      </div>
    </motion.div>
  );
};
