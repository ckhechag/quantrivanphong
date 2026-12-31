import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ShieldAlert,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  X,
  Info,
} from 'lucide-react';
import { getFirebaseProjectId } from '../services/firebaseService';

interface UnauthorizedDomainModalProps {
  domain?: string;
  isRetrying?: boolean;
  onClose: () => void;
  onRetrySignIn: () => void;
}

function detectIsIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export const UnauthorizedDomainModal: React.FC<UnauthorizedDomainModalProps> = ({
  domain,
  isRetrying = false,
  onClose,
  onRetrySignIn,
}) => {
  const [copied, setCopied] = useState(false);

  const currentDomain = useMemo(() => {
    if (domain) return domain;
    if (typeof window === 'undefined') return 'localhost';
    return window.location.hostname || 'localhost';
  }, [domain]);

  const currentUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return window.location.href;
  }, []);

  const isInIframe = useMemo(() => detectIsIframe(), []);

  const firebaseAuthSettingsUrl = useMemo(() => {
    const projectId = getFirebaseProjectId();
    if (projectId) {
      return `https://console.firebase.google.com/project/${encodeURIComponent(
        projectId
      )}/authentication/settings`;
    }
    return 'https://console.firebase.google.com/';
  }, []);

  const handleCopyDomain = async () => {
    try {
      await navigator.clipboard.writeText(currentDomain);
      setCopied(true);
    } catch {
      // Fallback for restricted clipboard contexts / iframes
      try {
        const textarea = document.createElement('textarea');
        textarea.value = currentDomain;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    }
    window.setTimeout(() => setCopied(false), 2600);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.96, opacity: 0, y: 8 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.96, opacity: 0, y: 8 }}
        transition={{ duration: 0.16 }}
        className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="h-1.5 bg-[#C1272D]" />

        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 text-[#C1272D] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 leading-snug">
                Tên miền chưa được cấp phép đăng nhập Google
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Cần thêm tên miền hiện tại vào Firebase Authorized Domains (chỉ làm 1 lần)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hướng dẫn"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-sm">
          {/* Domain Box + 1-tap Copy */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
              Tên miền đang bị Firebase chặn
            </label>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-900 break-all select-all">
                {currentDomain}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyDomain()}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors shrink-0 ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 text-white'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Đã sao chép!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Sao chép tên miền
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Direct Firebase Link */}
          <a
            href={firebaseAuthSettingsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-xs sm:text-sm font-bold transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Mở Firebase Authorized Domains ↗</span>
          </a>

          {/* 3-Step Guide */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-xs text-slate-700 leading-relaxed">
            <p className="font-bold text-slate-900">Hướng dẫn mở khóa nhanh trong 10 giây:</p>
            <ol className="space-y-1.5 list-decimal list-inside">
              <li>
                Bấm nút <strong>Sao chép tên miền</strong> ở trên.
              </li>
              <li>
                Bấm <strong>Mở Firebase Authorized Domains</strong> → chọn mục{' '}
                <strong>Authorized domains</strong> → bấm <strong>Add domain</strong> → dán tên miền vừa sao chép → bấm <strong>Add</strong>.
              </li>
              <li>
                Quay lại đây và bấm <strong>Thử đăng nhập lại ngay</strong>.
              </li>
            </ol>
          </div>

          {/* Smart Iframe Warning */}
          {isInIframe && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-2.5 text-xs text-amber-900 leading-relaxed">
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Bạn đang xem trên khung Preview web. Nếu muốn đăng nhập Google không cần thêm từng tên miền tạm, hãy tải và sử dụng trực tiếp bản cài đặt Windows (.exe) từ GitHub.
                </span>
              </div>
              {currentUrl && (
                <a
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100/70 text-amber-900 text-xs font-semibold transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Mở ứng dụng ra tab mới
                </a>
              )}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs sm:text-sm font-semibold transition-colors"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={isRetrying}
              onClick={onRetrySignIn}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-bold transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
              Thử đăng nhập lại ngay
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
