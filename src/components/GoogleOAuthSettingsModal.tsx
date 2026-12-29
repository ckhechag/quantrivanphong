import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  FileJson,
  Eye,
  EyeOff,
  Save,
  RotateCcw,
  ExternalLink,
  ShieldCheck,
  LogIn,
  Loader2,
  Settings,
} from 'lucide-react';
import { OAuthConfigStatus } from '../electron';

interface GoogleOAuthSettingsModalProps {
  isElectron: boolean;
  onClose: () => void;
  onSignInNow: () => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const CONSOLE_CREDENTIALS_URL = 'https://console.cloud.google.com/apis/credentials';

const SOURCE_LABELS: Record<OAuthConfigStatus['source'], string> = {
  user_saved: 'Người dùng tự nhập (mã hóa safeStorage)',
  embedded: 'Nhúng sẵn trong phần mềm',
  env: 'Biến môi trường / tệp .env cục bộ',
  none: 'Chưa thiết lập',
};

export const GoogleOAuthSettingsModal: React.FC<GoogleOAuthSettingsModalProps> = ({
  isElectron,
  onClose,
  onSignInNow,
  onNotify,
}) => {
  const [status, setStatus] = useState<OAuthConfigStatus>({
    isConfigured: false,
    source: 'none',
    hasClientSecret: false,
    hasUserOverride: false,
    secureStorageAvailable: false,
  });
  const [loadingStatus, setLoadingStatus] = useState(isElectron);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!isElectron || !window.electronAPI?.auth) return;
    setLoadingStatus(true);
    try {
      const next = await window.electronAPI.auth.getOAuthConfigStatus();
      setStatus(next);
    } catch {
      // ignore
    } finally {
      setLoadingStatus(false);
    }
  }, [isElectron]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleOpenConsole = () => {
    if (isElectron && window.electronAPI?.window) {
      void window.electronAPI.window.openExternal(CONSOLE_CREDENTIALS_URL);
      return;
    }
  };

  const handleImportJson = async () => {
    if (!isElectron || !window.electronAPI?.auth) return;
    setFormError(null);
    setJustSaved(false);
    setIsImporting(true);
    try {
      const res = await window.electronAPI.auth.importOAuthJsonFile();
      setStatus(res.status);
      if (res.cancelled) return;
      if (!res.ok) {
        setFormError(res.error || 'Không thể nhập tệp JSON OAuth.');
        return;
      }
      setClientId('');
      setClientSecret('');
      setJustSaved(true);
      onNotify('Đã nạp & mã hóa tệp cấu hình Google OAuth thành công!', 'success');
    } catch {
      setFormError('Có lỗi khi đọc tệp JSON từ máy tính.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isElectron || !window.electronAPI?.auth) return;
    setFormError(null);
    setJustSaved(false);

    const cleanedId = clientId.replace(/[\r\n]+/g, '').trim();
    const cleanedSecret = clientSecret.replace(/[\r\n]+/g, '').trim();
    if (!cleanedId) {
      setFormError('Vui lòng nhập GOOGLE_DESKTOP_CLIENT_ID.');
      return;
    }
    if (!cleanedId.endsWith('.apps.googleusercontent.com')) {
      setFormError('Client ID phải kết thúc bằng .apps.googleusercontent.com.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await window.electronAPI.auth.saveOAuthConfig({
        clientId: cleanedId,
        clientSecret: cleanedSecret,
      });
      setStatus(res.status);
      if (!res.ok) {
        setFormError(res.error || 'Không thể lưu cấu hình Google OAuth.');
        return;
      }
      setClientId('');
      setClientSecret('');
      setJustSaved(true);
      onNotify('Đã lưu mã hóa cấu hình Google OAuth thành công!', 'success');
    } catch {
      setFormError('Có lỗi xảy ra khi lưu cấu hình.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    if (!isElectron || !window.electronAPI?.auth) return;
    setFormError(null);
    setJustSaved(false);
    try {
      const res = await window.electronAPI.auth.resetOAuthConfig();
      setStatus(res.status);
      if (res.ok) {
        onNotify('Đã xóa cấu hình tự nhập và quay về mặc định.', 'info');
      } else {
        setFormError(res.error || 'Không thể khôi phục mặc định.');
      }
    } catch {
      setFormError('Không thể khôi phục cấu hình mặc định.');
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
        transition={{ duration: 0.16 }}
        className="bg-white rounded-2xl max-w-xl w-full border border-slate-200 shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-[#C1272D] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5" />
            <div>
              <h2 className="text-base font-bold leading-tight">Cài đặt kết nối Google</h2>
              <p className="text-[11px] text-red-100 mt-0.5">
                Cấu hình OAuth 2.0 Desktop Client (Mã hóa an toàn bằng Windows DPAPI)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt kết nối Google"
            className="p-1.5 rounded-lg text-red-100 hover:text-white hover:bg-white/15 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto custom-scrollbar text-sm">
          {!isElectron ? (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-2">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Bản Web đã sẵn sàng đăng nhập Google</p>
                  <p className="text-xs text-emerald-800 mt-1 leading-relaxed">
                    Trên trình duyệt web, MY WORK sử dụng trực tiếp Firebase Authentication nên bạn không cần nhập tệp JSON hay Client ID Desktop thủ công. Mục nạp cấu hình này chỉ dùng cho bản cài đặt Windows (<strong>.exe</strong>).
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Current Status Card */}
              <div
                className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  status.isConfigured
                    ? 'bg-emerald-50/80 border-emerald-200'
                    : 'bg-amber-50/80 border-amber-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {loadingStatus ? (
                    <Loader2 className="w-5 h-5 text-slate-500 animate-spin shrink-0 mt-0.5" />
                  ) : status.isConfigured ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-bold ${
                        status.isConfigured ? 'text-emerald-900' : 'text-amber-900'
                      }`}
                    >
                      {status.isConfigured
                        ? 'Đã sẵn sàng đăng nhập Google'
                        : 'Chưa cấu hình OAuth Desktop'}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Nguồn: <strong>{SOURCE_LABELS[status.source]}</strong>
                    </p>
                    {status.maskedClientId && (
                      <p className="text-[11px] font-mono text-slate-700 mt-1 truncate">
                        {status.maskedClientId}{' '}
                        {status.hasClientSecret ? '· Đã lưu Secret (mã hóa)' : ''}
                      </p>
                    )}
                  </div>
                </div>

                {status.hasUserOverride && (
                  <button
                    type="button"
                    onClick={() => void handleReset()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Khôi phục mặc định
                  </button>
                )}
              </div>

              {/* Success CTA right after saving */}
              {justSaved && status.isConfigured && (
                <div className="p-3.5 rounded-xl bg-emerald-600 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Cấu hình đã được mã hóa an toàn! Bạn có thể đăng nhập ngay bây giờ.</span>
                  </div>
                  <button
                    type="button"
                    onClick={onSignInNow}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#C1272D] hover:bg-red-50 text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Đăng nhập bằng Google ngay
                  </button>
                </div>
              )}

              {/* Error banner */}
              {formError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#C1272D]" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Method 1: One-click JSON import */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Cách 1 · Nhập nhanh 1 chạm (Khuyên dùng)
                  </h3>
                  <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                    Không lo gõ sai
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Chọn trực tiếp tệp <code className="font-mono">client_secret_*.json</code> bạn đã tải về từ Google Cloud Console. Ứng dụng sẽ tự trích xuất Client ID &amp; Secret và mã hóa ngay trên máy Windows.
                </p>
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => void handleImportJson()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                >
                  {isImporting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileJson className="w-4 h-4" />
                  )}
                  Chọn tệp JSON từ Google Cloud Console
                </button>
              </div>

              {/* Method 2: Manual entry */}
              <form
                onSubmit={(e) => void handleSaveManual(e)}
                className="p-4 rounded-xl bg-white border border-slate-200 space-y-3"
              >
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Cách 2 · Nhập thủ công
                </h3>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GOOGLE_DESKTOP_CLIENT_ID <span className="text-[#C1272D]">*</span>
                  </label>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="1234567890-xxxx.apps.googleusercontent.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono focus:bg-white focus:border-[#C1272D]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GOOGLE_DESKTOP_CLIENT_SECRET
                  </label>
                  <div className="relative">
                    <input
                      type={showSecret ? 'text' : 'password'}
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      placeholder="GOCSPX-..."
                      className="w-full pl-3 pr-10 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono focus:bg-white focus:border-[#C1272D]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={showSecret ? 'Ẩn Client Secret' : 'Hiện Client Secret'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Lưu cấu hình
                  </button>
                </div>
              </form>

              {/* Quick 4-step guide */}
              <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2 text-xs text-blue-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-blue-900">
                    Hướng dẫn rút gọn 4 bước lấy tệp JSON
                  </h3>
                  <button
                    type="button"
                    onClick={handleOpenConsole}
                    className="inline-flex items-center gap-1 font-semibold text-[#C1272D] hover:underline"
                  >
                    Mở Google Cloud Console
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-blue-900/90 leading-relaxed">
                  <li>Mở <strong>Google Cloud Console → APIs &amp; Services → Credentials</strong> và chọn đúng project MY WORK.</li>
                  <li>Bấm <strong>+ Create Credentials → OAuth client ID</strong>.</li>
                  <li>Tại mục <em>Application type</em>, chọn bắt buộc là <strong>Desktop app</strong> → bấm <strong>Create</strong>.</li>
                  <li>Bấm biểu tượng tải xuống (<strong>Download JSON</strong>) rồi quay lại đây chọn tệp ở Cách 1.</li>
                </ol>
              </div>
            </>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            {isElectron && status.isConfigured && !justSaved && (
              <button
                type="button"
                onClick={onSignInNow}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-xs sm:text-sm font-semibold"
              >
                <LogIn className="w-4 h-4" />
                Đăng nhập bằng Google
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs sm:text-sm font-semibold"
            >
              Đóng
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
