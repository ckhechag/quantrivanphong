import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { getFirebaseProjectId } from '../services/firebaseService';

interface DesktopFirebaseSyncModalProps {
  audienceClientId: string;
  firebaseProjectNumber?: string | null;
  errorMessage?: string | null;
  isRetrying: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export const DesktopFirebaseSyncModal: React.FC<DesktopFirebaseSyncModalProps> = ({
  audienceClientId,
  firebaseProjectNumber,
  errorMessage,
  isRetrying,
  onRetry,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const projectId = getFirebaseProjectId() || 'quantrivanphong-2d3d5';
  const firebaseProvidersUrl = `https://console.firebase.google.com/project/${projectId}/authentication/providers`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(audienceClientId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      const input = document.createElement('textarea');
      input.value = audienceClientId;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  const handleOpenConsole = () => {
    if (window.electronAPI?.window?.openExternal) {
      void window.electronAPI.window.openExternal(firebaseProvidersUrl);
    } else {
      window.open(firebaseProvidersUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.96, opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="h-1.5 bg-[#C1272D]" />

        <div className="p-5 sm:p-6 space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-100 text-[#C1272D] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 leading-snug">
                  Cần cấp phép Desktop Client ID vào Firebase Safelist (Chỉ làm 1 lần)
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Bạn đã đăng nhập Google thành công trên MY WORK Desktop, nhưng Firebase Project{' '}
                  <strong className="font-mono text-slate-800">{projectId}</strong>
                  {firebaseProjectNumber ? ` (#${firebaseProjectNumber})` : ''} chưa cho phép mã{' '}
                  <strong>OAuth Desktop Client ID</strong> dưới đây đồng bộ dữ liệu KPI.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng hộp thoại"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Client ID Copy Box */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                Desktop OAuth Client ID cần thêm vào Safelist
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100/70 border border-amber-300 text-xs font-semibold text-amber-900 transition-colors shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Đã sao chép
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Sao chép Client ID
                  </>
                )}
              </button>
            </div>
            <div className="font-mono text-xs text-slate-900 bg-white border border-amber-200 rounded-lg px-3 py-2 break-all select-all">
              {audienceClientId}
            </div>
          </div>

          {/* Open Firebase Console Button */}
          <button
            type="button"
            onClick={handleOpenConsole}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-bold shadow-sm transition-colors"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            Mở Firebase → Sign-in method → Google ↗
          </button>

          {/* 3-Step Guide */}
          <ol className="space-y-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-4 leading-relaxed list-decimal list-inside">
            <li>
              Bấm <strong>Sao chép Client ID</strong> ở khung màu vàng phía trên.
            </li>
            <li>
              Bấm nút đỏ để mở Firebase Console, chọn dòng <strong>Google</strong> → mở mục{' '}
              <strong className="font-mono text-[11px]">
                Safelist client IDs from external projects
              </strong>{' '}
              → dán Client ID → bấm <strong>Add</strong> và <strong>Save</strong>.
            </li>
            <li>
              Quay lại MY WORK và bấm <strong>Thử đồng bộ lại ngay</strong> (không cần đăng nhập lại).
            </li>
          </ol>

          {errorMessage && (
            <p className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 break-words">
              Chi tiết lỗi: {errorMessage}
            </p>
          )}

          {/* Footer Actions */}
          <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isRetrying}
              className="w-full sm:w-auto px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
            >
              Để sau
            </button>
            <button
              type="button"
              onClick={onRetry}
              disabled={isRetrying}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-bold transition-colors"
            >
              {isRetrying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang đồng bộ lại...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Thử đồng bộ lại ngay
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
