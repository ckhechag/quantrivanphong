import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Pencil,
  Lock,
  Trash2,
  AlertTriangle,
  Building2,
  Phone,
  Mail,
  Loader2,
  CheckCircle2,
  X,
  Search,
  History,
} from 'lucide-react';
import { User } from '../types';
import {
  KpiAccount,
  KpiAssignment,
  RevokedAccountRecord,
} from '../types/kpi';
import {
  checkIfEmailRevoked,
  createOrUpdateAdminBySystemAdmin,
  isSystemAdminEmail,
  isValidGmailAddress,
  normalizeEmail,
  purgeAndRevokeAdminAccount,
  toAdminManagedAccount,
} from '../services/kpiService';

interface SystemAdminPanelProps {
  systemAdminUser: User;
  allAccounts: KpiAccount[];
  allAssignments: KpiAssignment[];
  revokedAdmins: RevokedAccountRecord[];
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface AdminFormModalProps {
  sysAdminUser: User;
  editingAdmin: KpiAccount | null;
  onClose: () => void;
  onSaved: (msg: string) => void;
}

const AdminFormModal: React.FC<AdminFormModalProps> = ({
  sysAdminUser,
  editingAdmin,
  onClose,
  onSaved,
}) => {
  const [email, setEmail] = useState(editingAdmin?.email || '');
  const [fullName, setFullName] = useState(editingAdmin?.fullName || '');
  const [schoolName, setSchoolName] = useState(
    editingAdmin?.schoolName || editingAdmin?.department || ''
  );
  const [phone, setPhone] = useState(editingAdmin?.phone || '');
  const [revokedWarning, setRevokedWarning] = useState<RevokedAccountRecord | null>(null);
  const [checkingRevoked, setCheckingRevoked] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleEmailBlur = async () => {
    if (editingAdmin) return;
    const clean = normalizeEmail(email);
    if (!isValidGmailAddress(clean)) {
      setRevokedWarning(null);
      return;
    }
    setCheckingRevoked(true);
    try {
      const rec = await checkIfEmailRevoked(sysAdminUser, clean);
      setRevokedWarning(rec);
    } finally {
      setCheckingRevoked(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = normalizeEmail(email);
    if (!isValidGmailAddress(clean)) {
      setError('Vui lòng nhập đúng địa chỉ Gmail của Hiệu trưởng (ví dụ: hieutruong@gmail.com).');
      return;
    }
    if (!fullName.trim()) {
      setError('Vui lòng nhập Họ tên Hiệu trưởng.');
      return;
    }
    if (!schoolName.trim()) {
      setError('Vui lòng nhập Tên nhà trường / đơn vị.');
      return;
    }
    setIsSaving(true);
    try {
      await createOrUpdateAdminBySystemAdmin(
        sysAdminUser,
        {
          email: clean,
          fullName: fullName.trim(),
          schoolName: schoolName.trim(),
          phone: phone.trim() || undefined,
          position: 'Hiệu trưởng',
          department: schoolName.trim(),
        },
        !editingAdmin
      );
      onSaved(
        editingAdmin
          ? `Đã cập nhật thông tin Hiệu trưởng ${fullName.trim()}.`
          : revokedWarning
          ? `Đã cấp lại quyền Admin cho ${clean} (đã gỡ khỏi danh sách thu hồi).`
          : `Đã cấp quyền Admin (Hiệu trưởng) cho ${clean}.`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu tài khoản Admin.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#C1272D]" />
            <h2 className="text-base font-bold text-slate-900">
              {editingAdmin ? 'Chỉnh sửa tài khoản Hiệu trưởng' : 'Cấp tài khoản Admin (Hiệu trưởng)'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Gmail của Hiệu trưởng (Admin) <span className="text-[#C1272D]">*</span>
            </label>
            <div className="relative">
              <input
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (revokedWarning) setRevokedWarning(null);
                }}
                onBlur={() => void handleEmailBlur()}
                disabled={Boolean(editingAdmin)}
                placeholder="hieutruong.truong@gmail.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
              />
              {checkingRevoked && (
                <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>
          </div>

          {revokedWarning && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1">
              <p className="font-bold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                Cảnh báo: Gmail này từng bị {revokedWarning.action === 'locked' ? 'KHÓA VĨNH VIỄN' : 'XÓA VĨNH VIỄN'}
              </p>
              <p className="text-amber-800 leading-relaxed">
                Thời điểm: {new Date(revokedWarning.revokedAt).toLocaleString('vi-VN')}. Dữ liệu cũ đã bị xóa sạch và không thể khôi phục. Nếu tiếp tục lưu, hệ thống sẽ gỡ Gmail khỏi danh sách thu hồi và cấp mới tài khoản trắng.
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Họ và tên Hiệu trưởng <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              maxLength={200}
              placeholder="Ví dụ: Trần Văn Minh"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Tên nhà trường / Đơn vị <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="text"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              maxLength={200}
              placeholder="Ví dụ: Trường Tiểu học Châu Khếch"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Số điện thoại liên hệ
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={32}
              placeholder="VD: 0912 345 678"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
            />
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
              <span>{editingAdmin ? 'Lưu thay đổi' : 'Cấp tài khoản Admin'}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};

interface DangerPurgeConfirmModalProps {
  sysAdminUser: User;
  targetAdmin: KpiAccount;
  action: 'locked' | 'deleted';
  managedUserCount: number;
  assignmentCount: number;
  onClose: () => void;
  onCompleted: (record: RevokedAccountRecord) => void;
}

const DangerPurgeConfirmModal: React.FC<DangerPurgeConfirmModalProps> = ({
  sysAdminUser,
  targetAdmin,
  action,
  managedUserCount,
  assignmentCount,
  onClose,
  onCompleted,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reason, setReason] = useState('');
  const [typedEmail, setTypedEmail] = useState('');
  const [isPurging, setIsPurging] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [error, setError] = useState('');
  const [resultRecord, setResultRecord] = useState<RevokedAccountRecord | null>(null);

  const isLock = action === 'locked';
  const expectedEmail = normalizeEmail(targetAdmin.email);
  const emailMatches = normalizeEmail(typedEmail) === expectedEmail;

  const handleConfirmPurge = async () => {
    if (!emailMatches || isPurging) return;
    setError('');
    setIsPurging(true);
    try {
      const record = await purgeAndRevokeAdminAccount(
        sysAdminUser,
        expectedEmail,
        action,
        reason.trim() || undefined,
        (msg) => setProgressMsg(msg)
      );
      setResultRecord(record);
      setStep(3);
      onCompleted(record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quá trình khóa/xóa sạch dữ liệu gặp lỗi.');
    } finally {
      setIsPurging(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div
          className={`px-6 py-4 border-b flex items-center justify-between gap-3 ${
            step === 3
              ? 'bg-emerald-50 border-emerald-200'
              : isLock
              ? 'bg-amber-50 border-amber-200'
              : 'bg-red-50 border-red-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {step === 3 ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            ) : (
              <ShieldAlert
                className={`w-5 h-5 shrink-0 ${isLock ? 'text-amber-700' : 'text-[#C1272D]'}`}
              />
            )}
            <h2 className="text-base font-bold text-slate-900 truncate">
              {step === 3
                ? 'Đã hoàn tất thu hồi & xóa sạch dữ liệu'
                : isLock
                ? 'Cảnh báo: Khóa vĩnh viễn & Xóa sạch dữ liệu'
                : 'Cảnh báo: Xóa vĩnh viễn tài khoản & Toàn bộ dữ liệu'}
            </h2>
          </div>
          {!isPurging && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-black/5 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 1 && (
            <>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-xs">
                <p className="font-bold text-sm text-slate-900">{targetAdmin.fullName}</p>
                <p className="font-mono text-slate-600">{expectedEmail}</p>
                <p className="text-slate-500">{targetAdmin.schoolName || targetAdmin.department || '—'}</p>
              </div>

              <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-950 space-y-2">
                <p className="font-bold text-sm text-[#C1272D]">
                  Hành động KHÔNG THỂ KHÔI PHỤC — Xóa sạch ngay lập tức:
                </p>
                <ul className="list-disc pl-5 space-y-1 text-red-900 leading-relaxed">
                  <li>Chặn đăng nhập vĩnh viễn cho <strong className="font-mono">{expectedEmail}</strong> trên mọi thiết bị đang mở (tự xóa bộ nhớ cục bộ và đăng xuất ngay).</li>
                  <li>Xóa sạch tài khoản Hiệu trưởng cùng <strong className="tabular-nums">{managedUserCount}</strong> tài khoản User (giáo viên/nhân viên) thuộc quyền.</li>
                  <li>Xóa sạch <strong className="tabular-nums">{assignmentCount}</strong> đầu việc KPI, toàn bộ báo cáo, lịch sử duyệt và thông báo pop-up liên quan.</li>
                  <li>Xóa sạch toàn bộ công việc cá nhân, văn bản đi/đến và nhật ký hoạt động của tài khoản này trên Firestore.</li>
                </ul>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Lý do {isLock ? 'khóa' : 'xóa'} tài khoản (lưu vào nhật ký kiểm toán)
                </label>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder="Ví dụ: Hết thời hạn sử dụng hoặc thu hồi theo yêu cầu đơn vị..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700"
                >
                  Hủy bỏ
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className={`px-5 py-2 rounded-xl text-sm font-bold text-white ${
                    isLock
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-[#C1272D] hover:bg-[#A02025]'
                  }`}
                >
                  Tiếp tục bước xác nhận (1/2)
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="space-y-2 text-sm text-slate-700 leading-relaxed">
                <p>
                  Để xác nhận chắc chắn bạn muốn{' '}
                  <strong className={isLock ? 'text-amber-700' : 'text-[#C1272D]'}>
                    {isLock ? 'KHÓA VĨNH VIỄN' : 'XÓA VĨNH VIỄN'}
                  </strong>{' '}
                  và xóa sạch toàn bộ dữ liệu không thể khôi phục, vui lòng gõ chính xác Gmail sau:
                </p>
                <p className="font-mono text-sm font-bold px-3.5 py-2 rounded-lg bg-slate-100 text-slate-900 select-all">
                  {expectedEmail}
                </p>
              </div>

              <div>
                <input
                  type="text"
                  value={typedEmail}
                  onChange={(e) => setTypedEmail(e.target.value)}
                  disabled={isPurging}
                  placeholder="Nhập chính xác địa chỉ Gmail ở trên..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 focus:border-[#C1272D] focus:outline-none"
                />
              </div>

              {isPurging && (
                <div className="p-3.5 rounded-xl bg-slate-900 text-white text-xs flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-amber-400" />
                  <span>{progressMsg || 'Đang thu hồi và xóa sạch dữ liệu...'}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isPurging}
                  onClick={() => setStep(1)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 disabled:opacity-50"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  disabled={!emailMatches || isPurging}
                  onClick={() => void handleConfirmPurge()}
                  className={`inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-bold text-white disabled:opacity-45 transition-colors ${
                    isLock
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-[#C1272D] hover:bg-[#A02025]'
                  }`}
                >
                  {isPurging ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isLock ? (
                    <Lock className="w-4 h-4" />
                  ) : (
                    <Trash2 className="w-4 h-4" />
                  )}
                  <span>
                    {isPurging
                      ? 'Đang xóa sạch...'
                      : isLock
                      ? 'Xác nhận KHÓA & XÓA SẠCH'
                      : 'Xác nhận XÓA VĨNH VIỄN'}
                  </span>
                </button>
              </div>
            </>
          )}

          {step === 3 && resultRecord && (
            <>
              <p className="text-sm text-slate-700 leading-relaxed">
                Tài khoản <strong className="font-mono">{resultRecord.email}</strong> đã bị{' '}
                <strong>{resultRecord.action === 'locked' ? 'khóa vĩnh viễn' : 'xóa vĩnh viễn'}</strong>{' '}
                và không còn khả năng đăng nhập. Thống kê bản ghi đã xóa sạch:
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-center">
                {[
                  { label: 'User thuộc quyền', value: resultRecord.purgedSummary?.deletedUsers ?? 0 },
                  { label: 'Đầu việc KPI', value: resultRecord.purgedSummary?.deletedAssignments ?? 0 },
                  { label: 'Thông báo KPI', value: resultRecord.purgedSummary?.deletedNotifications ?? 0 },
                  { label: 'Công việc cá nhân', value: resultRecord.purgedSummary?.deletedPersonalTasks ?? 0 },
                  { label: 'Văn bản đi/đến', value: resultRecord.purgedSummary?.deletedOfficialDocs ?? 0 },
                  { label: 'Nhật ký hoạt động', value: resultRecord.purgedSummary?.deletedActivities ?? 0 },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200"
                  >
                    <p className="text-xl font-extrabold font-mono tabular-nums text-slate-900">
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{stat.label}</p>
                  </div>
                ))}
              </div>
              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-sm font-bold text-white"
                >
                  Đóng
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};

export const SystemAdminPanel: React.FC<SystemAdminPanelProps> = ({
  systemAdminUser,
  allAccounts,
  allAssignments,
  revokedAdmins,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<KpiAccount | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<{
    admin: KpiAccount;
    action: 'locked' | 'deleted';
  } | null>(null);

  const adminAccounts = useMemo(
    () =>
      allAccounts
        .filter((a) => a.role === 'admin')
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi')),
    [allAccounts]
  );

  const managedUsersCount = useMemo(
    () => allAccounts.filter((a) => a.role === 'user').length,
    [allAccounts]
  );

  const getTenantStats = (adminEmail: string) => {
    const clean = normalizeEmail(adminEmail);
    const userCount = allAccounts.filter(
      (a) =>
        a.role === 'user' &&
        (normalizeEmail(a.tenantAdminEmail) === clean ||
          normalizeEmail(a.createdByEmail) === clean)
    ).length;
    const assignCount = allAssignments.filter(
      (x) =>
        normalizeEmail(x.adminEmail) === clean ||
        normalizeEmail(x.tenantAdminEmail) === clean
    ).length;
    return { userCount, assignCount };
  };

  const filteredAdmins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return adminAccounts;
    return adminAccounts.filter((a) => {
      const m = toAdminManagedAccount(a);
      return `${m.fullName} ${m.email} ${m.schoolName} ${m.phone || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [adminAccounts, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Stats Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Admin (Hiệu trưởng) hoạt động</p>
          <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 mt-1">
            {adminAccounts.length}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Tổng User các trường</p>
          <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-blue-700 mt-1">
            {managedUsersCount}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Đầu việc KPI toàn hệ thống</p>
          <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-700 mt-1">
            {allAssignments.length}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Tài khoản đã khóa / xóa</p>
          <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#C1272D] mt-1">
            {revokedAdmins.length}
          </p>
        </div>
      </div>

      {/* Active Admin Accounts Section */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Quản lý tài khoản Admin (Hiệu trưởng)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Khóa hoặc Xóa tài khoản sẽ chặn đăng nhập vĩnh viễn và xóa sạch toàn bộ dữ liệu liên quan không thể khôi phục.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên, Gmail, trường..."
                className="pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 w-56"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingAdmin(null);
                setShowAdminModal(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              <span>Cấp tài khoản Admin (Hiệu trưởng)</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Hiệu trưởng / Đơn vị</th>
                <th className="py-3 px-4">Gmail đăng nhập</th>
                <th className="py-3 px-4">Liên hệ</th>
                <th className="py-3 px-4 text-center">Nhân sự / Việc</th>
                <th className="py-3 px-4 text-right">Thao tác quản trị</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredAdmins.map((acc) => {
                const managed = toAdminManagedAccount(acc);
                const stats = getTenantStats(acc.email);
                const isOwnerSelf = isSystemAdminEmail(acc.email);
                return (
                  <tr key={acc.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4">
                      <p className="font-bold text-slate-900 text-sm">
                        {managed.fullName}
                        {isOwnerSelf && (
                          <span className="ml-2 text-[11px] font-semibold text-[#C1272D]">
                            · Chủ sở hữu
                          </span>
                        )}
                      </p>
                      <p className="text-slate-500 mt-0.5 flex items-center gap-1">
                        <Building2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                        <span>{managed.schoolName}</span>
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-700">
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        {managed.email}
                      </span>
                      <p className="text-[11px] font-sans text-slate-400 mt-0.5 tabular-nums">
                        {managed.lastLoginAt
                          ? `Đăng nhập gần nhất: ${new Date(managed.lastLoginAt).toLocaleDateString('vi-VN')}`
                          : 'Chưa đăng nhập'}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 tabular-nums">
                      {managed.phone ? (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          {managed.phone}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono tabular-nums">
                      <span className="font-bold text-slate-900">{stats.userCount}</span>
                      <span className="text-slate-400 mx-1">/</span>
                      <span className="font-bold text-[#C1272D]">{stats.assignCount}</span>
                      <p className="text-[10px] font-sans text-slate-400">User / Việc KPI</p>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAdmin(acc);
                            setShowAdminModal(true);
                          }}
                          title="Chỉnh sửa thông tin"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Sửa</span>
                        </button>
                        {!isOwnerSelf && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPurgeTarget({ admin: acc, action: 'locked' })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold whitespace-nowrap"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>Khóa tài khoản</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPurgeTarget({ admin: acc, action: 'deleted' })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-[#C1272D] font-bold whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa tài khoản</span>
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredAdmins.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    Chưa có tài khoản Hiệu trưởng nào phù hợp. Nhấn{' '}
                    <strong>Cấp tài khoản Admin (Hiệu trưởng)</strong> để bắt đầu.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Revoked Accounts Audit Log */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-500" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Nhật ký tài khoản đã khóa / xóa vĩnh viễn ({revokedAdmins.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Chỉ lưu lại thông tin kiểm toán và số lượng bản ghi đã xóa sạch. Không lưu trữ lại nội dung dữ liệu cũ.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Gmail đã thu hồi</th>
                <th className="py-3 px-4">Đơn vị / Lý do</th>
                <th className="py-3 px-4 text-center">Hành động</th>
                <th className="py-3 px-4 text-center">Thời điểm</th>
                <th className="py-3 px-4 text-right">Đã xóa sạch (bản ghi)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {revokedAdmins.map((rec) => {
                const s = rec.purgedSummary;
                const totalPurged =
                  (s?.deletedUsers ?? 0) +
                  (s?.deletedAssignments ?? 0) +
                  (s?.deletedNotifications ?? 0) +
                  (s?.deletedPersonalTasks ?? 0) +
                  (s?.deletedOfficialDocs ?? 0) +
                  (s?.deletedActivities ?? 0);
                return (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{rec.fullName}</p>
                      <p className="font-mono text-slate-500">{rec.email}</p>
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      <p>{rec.schoolName || '—'}</p>
                      {rec.reason && <p className="text-[11px] text-slate-400 mt-0.5">{rec.reason}</p>}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`font-bold ${
                          rec.action === 'locked' ? 'text-amber-700' : 'text-[#C1272D]'
                        }`}
                      >
                        {rec.action === 'locked' ? 'Đã khóa vĩnh viễn' : 'Đã xóa vĩnh viễn'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center text-slate-600 tabular-nums">
                      {new Date(rec.revokedAt).toLocaleString('vi-VN')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      <p className="font-bold text-slate-900">{totalPurged} bản ghi</p>
                      <p className="text-[10px] font-sans text-slate-400">
                        User: {s?.deletedUsers ?? 0} · Việc: {s?.deletedAssignments ?? 0} · VB: {s?.deletedOfficialDocs ?? 0} · Task: {s?.deletedPersonalTasks ?? 0}
                      </p>
                    </td>
                  </tr>
                );
              })}
              {revokedAdmins.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                    Chưa có tài khoản Admin nào bị khóa hoặc xóa vĩnh viễn.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modals */}
      <AnimatePresence>
        {showAdminModal && (
          <AdminFormModal
            sysAdminUser={systemAdminUser}
            editingAdmin={editingAdmin}
            onClose={() => {
              setShowAdminModal(false);
              setEditingAdmin(null);
            }}
            onSaved={(msg) => onNotify(msg, 'success')}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {purgeTarget && (
          <DangerPurgeConfirmModal
            sysAdminUser={systemAdminUser}
            targetAdmin={purgeTarget.admin}
            action={purgeTarget.action}
            managedUserCount={getTenantStats(purgeTarget.admin.email).userCount}
            assignmentCount={getTenantStats(purgeTarget.admin.email).assignCount}
            onClose={() => setPurgeTarget(null)}
            onCompleted={(rec) =>
              onNotify(
                `Đã ${rec.action === 'locked' ? 'khóa' : 'xóa'} vĩnh viễn ${rec.email} và xóa sạch toàn bộ dữ liệu liên quan.`,
                'info'
              )
            }
          />
        )}
      </AnimatePresence>
    </div>
  );
};
