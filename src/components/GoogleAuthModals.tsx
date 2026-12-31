import React from 'react';
import { motion } from 'motion/react';
import {
  ExternalLink,
  X,
  Loader2,
  ShieldCheck,
  CheckCircle2,
  HardDrive,
  Calendar,
  User as UserIcon,
  LogOut,
  Lock,
} from 'lucide-react';
import { User } from '../types';
import { DRIVE_FILE_SCOPE } from '../services/authService';

interface GoogleAuthWaitingModalProps {
  title?: string;
  message?: string;
  showActions?: boolean;
  onReopen: () => void;
  onCancel: () => void;
}

export const GoogleAuthWaitingModal: React.FC<GoogleAuthWaitingModalProps> = ({
  title,
  message,
  showActions = true,
  onReopen,
  onCancel,
}) => (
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
      className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-xl overflow-hidden"
    >
      <div className="h-1.5 bg-[#C1272D]" />
      <div className="p-6 space-y-5 text-center">
        <div className="w-14 h-14 mx-auto rounded-full bg-red-50 border border-red-100 flex items-center justify-center">
          <Loader2 className="w-7 h-7 text-[#C1272D] animate-spin" />
        </div>

        <div className="space-y-2">
          <h2 className="text-base font-bold text-slate-900">
            {title || 'Đang chờ xác nhận trong cửa sổ đăng nhập Google...'}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {message ||
              'Để tuân thủ chính sách bảo mật Google (RFC 8252 & PKCE), MY WORK mở pop-up trình duyệt gọn nhẹ (Edge / Chrome) nằm ngay giữa ứng dụng. Xác nhận xong, pop-up sẽ tự đóng và phần mềm tự ghi nhớ phiên đăng nhập.'}
          </p>
        </div>

        {showActions && (
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={onReopen}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-[#dadce0] bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold transition-colors"
          >
            <ExternalLink className="w-4 h-4 text-[#4285F4]" />
            Mở lại trang đăng nhập
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-semibold transition-colors"
          >
            <X className="w-4 h-4" />
            Hủy đăng nhập
          </button>
          </div>
        )}
      </div>
    </motion.div>
  </motion.div>
);

interface GooglePrivacyModalProps {
  user: User;
  grantedScopes: string[];
  isElectron: boolean;
  isBusy: boolean;
  firebaseSynced?: boolean;
  firebaseSyncWarning?: string | null;
  onClose: () => void;
  onRequestScope: (scope: string) => void;
  onSignOut: () => void;
}

export const GooglePrivacyModal: React.FC<GooglePrivacyModalProps> = ({
  user,
  grantedScopes,
  isElectron,
  isBusy,
  firebaseSynced = true,
  firebaseSyncWarning,
  onClose,
  onRequestScope,
  onSignOut,
}) => {
  const hasDrive = grantedScopes.includes(DRIVE_FILE_SCOPE);

  const scopeRows = [
    {
      id: 'base',
      label: 'Hồ sơ cơ bản (openid, email, profile)',
      description: 'Đọc họ tên, địa chỉ email và ảnh đại diện để định danh tài khoản. Không hiển thị cảnh báo ứng dụng chưa xác minh.',
      icon: UserIcon,
      granted: true,
      actionLabel: '',
      statusLabel: 'Đã cấp',
      scope: '',
    },
    {
      id: 'drive',
      label: 'Lưu trữ tệp MY WORK trên Drive (phi nhạy cảm)',
      description: 'Chỉ truy cập thư mục và tệp do chính MY WORK tạo ra (drive.file). Chỉ yêu cầu đúng 1 lần khi bạn tải tệp.',
      icon: HardDrive,
      granted: hasDrive,
      actionLabel: 'Kết nối Google Drive',
      statusLabel: 'Đã cấp',
      scope: DRIVE_FILE_SCOPE,
    },
    {
      id: 'calendar',
      label: 'Thêm sự kiện Google Lịch (Không cần quyền OAuth)',
      description: 'Dùng liên kết mẫu Google Calendar và xuất tệp .ics tiêu chuẩn RFC 5545 — hoàn toàn không xin quyền nhạy cảm.',
      icon: Calendar,
      granted: true,
      actionLabel: '',
      statusLabel: 'Sẵn sàng',
      scope: '',
    },
  ];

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
        className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-bold leading-tight">
                Quyền riêng tư &amp; Kết nối Google
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Nguyên tắc quyền tối thiểu · Cấp quyền từng bước
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ tài khoản"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm">
          {/* Active Google Account */}
          <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            {user.picture ? (
              <img
                src={user.picture}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-full border border-slate-200 object-cover shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-slate-800 text-white flex items-center justify-center text-base font-bold shrink-0">
                {(user.name || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">{user.name}</p>
              <p className="text-xs text-slate-600 truncate">{user.email}</p>
              {isElectron && !firebaseSynced && (
                <p className="text-[11px] font-medium text-amber-700 mt-1 leading-relaxed">
                  {firebaseSyncWarning ||
                    'Đã đăng nhập Google thành công. Để đồng bộ KPI nhiều người dùng, quản trị viên cần bật Authentication (Google) trên Firebase Console.'}
                </p>
              )}
            </div>
          </div>

          {/* Granted Scopes */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Danh sách quyền đã cấp cho MY WORK
            </h3>
            {scopeRows.map((row) => {
              const Icon = row.icon;
              return (
                <div
                  key={row.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`p-2 rounded-lg shrink-0 ${
                        row.granted
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">{row.label}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        {row.description}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {row.granted ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 whitespace-nowrap">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {row.statusLabel}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRequestScope(row.scope)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                      >
                        {row.actionLabel}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Security Note */}
          {isElectron && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px] leading-relaxed">
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-blue-700" />
              <span>
                Phiên làm việc trên Windows được bảo vệ bằng <strong>OAuth 2.0 PKCE qua trình duyệt hệ thống</strong> và mã hóa cấp hệ điều hành (Windows DPAPI / <code className="font-mono">safeStorage</code>). Ứng dụng không lưu mật khẩu hay khóa bí mật dạng văn bản thô.
              </span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onSignOut}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#C1272D] text-xs sm:text-sm font-semibold transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Ngắt kết nối &amp; Đăng xuất an toàn
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs sm:text-sm font-semibold transition-colors"
            >
              Đóng
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
