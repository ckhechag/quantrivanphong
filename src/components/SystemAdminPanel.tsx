import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ShieldCheck,
  UserPlus,
  Pencil,
  Lock,
  Unlock,
  Trash2,
  AlertTriangle,
  Building2,
  Phone,
  Mail,
  Loader2,
  CheckCircle2,
  X,
  Search,
  Copy,
  Check,
  RefreshCw,
} from 'lucide-react';
import { User } from '../types';
import { KpiAccount, KpiAssignment, RevokedAccountRecord } from '../types/kpi';
import {
  PRIMARY_SYSTEM_ADMIN_EMAIL,
  buildAdminInviteMessage,
} from '../config/systemAdmin';
import {
  createOrUpdateAdminBySystemAdmin,
  deletePrincipalBySystemAdmin,
  isAccountActive,
  isSystemAdminEmail,
  isValidGmailAddress,
  normalizeEmail,
  selfHealAdminAccounts,
  toAdminManagedAccount,
  togglePrincipalActiveBySystemAdmin,
} from '../services/kpiService';
import { FirestoreRulesActions } from './kpi/FirestoreRulesActions';

interface SystemAdminPanelProps {
  systemAdminUser: User;
  allAccounts: KpiAccount[];
  allAssignments?: KpiAssignment[];
  revokedAdmins?: RevokedAccountRecord[];
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface PrincipalFormModalProps {
  sysAdminUser: User;
  editingAdmin: KpiAccount | null;
  onClose: () => void;
  onSaved: (
    msg: string,
    createdInfo?: { email: string; fullName: string; schoolName: string; isNew: boolean }
  ) => void;
}

const PrincipalFormModal: React.FC<PrincipalFormModalProps> = ({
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
  const [active, setActive] = useState<boolean>(editingAdmin ? isAccountActive(editingAdmin) : true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = normalizeEmail(email);
    if (!isValidGmailAddress(clean)) {
      setError('Vui lòng nhập đúng địa chỉ Gmail của Hiệu trưởng (ví dụ: hieutruong@gmail.com).');
      return;
    }
    if (isSystemAdminEmail(clean)) {
      setError(`Không thể thêm tài khoản Admin hệ thống (${clean}) vào danh sách Hiệu trưởng.`);
      return;
    }
    if (!fullName.trim()) {
      setError('Vui lòng nhập Họ và tên Hiệu trưởng (Admin).');
      return;
    }
    if (!schoolName.trim()) {
      setError('Vui lòng nhập Tên nhà trường / Đơn vị công tác.');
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
          active,
        },
        !editingAdmin
      );
      onSaved(
        editingAdmin
          ? `Đã cập nhật tài khoản Hiệu trưởng ${fullName.trim()}.`
          : `Đã cấp tài khoản Hiệu trưởng cho ${clean}.`,
        {
          email: clean,
          fullName: fullName.trim(),
          schoolName: schoolName.trim(),
          isNew: !editingAdmin,
        }
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu tài khoản Hiệu trưởng lên Firestore.');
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
              {editingAdmin ? 'Chỉnh sửa tài khoản Hiệu trưởng' : 'Cấp tài khoản Hiệu trưởng (Admin)'}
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
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-800 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {(error.includes('permission-denied') || error.includes('Rules')) && (
                <FirestoreRulesActions compact />
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Gmail của Hiệu trưởng <span className="text-[#C1272D]">*</span>
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={Boolean(editingAdmin)}
              placeholder="hieutruong.truong@gmail.com"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
            />
          </div>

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
              placeholder="Ví dụ: Trường Tiểu học Ô Lâm"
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

          <label className="flex items-center gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="w-4 h-4 accent-[#C1272D]"
            />
            <span className="text-sm font-semibold text-slate-800">
              Kích hoạt quyền Hiệu trưởng (cho phép đăng nhập và quản lý đơn vị riêng)
            </span>
          </label>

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
              <span>{editingAdmin ? 'Lưu thay đổi' : 'Cấp quyền Hiệu trưởng'}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};

export const SystemAdminPanel: React.FC<SystemAdminPanelProps> = ({
  systemAdminUser,
  allAccounts,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<KpiAccount | null>(null);
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [isHealing, setIsHealing] = useState(false);
  const [recentInvite, setRecentInvite] = useState<{
    email: string;
    fullName: string;
    schoolName: string;
  } | null>(null);

  const principals = useMemo(
    () =>
      allAccounts
        .filter((a) => !isSystemAdminEmail(a.email))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi')),
    [allAccounts]
  );

  const activeCount = useMemo(
    () => principals.filter((a) => isAccountActive(a)).length,
    [principals]
  );
  const lockedCount = principals.length - activeCount;

  const filteredPrincipals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return principals;
    return principals.filter((a) => {
      const m = toAdminManagedAccount(a);
      return `${m.fullName} ${m.email} ${m.schoolName} ${m.phone || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [principals, searchQuery]);

  const handleCopyInvite = async (info: {
    email: string;
    fullName: string;
    schoolName: string;
  }) => {
    const message = buildAdminInviteMessage(info);
    try {
      await navigator.clipboard.writeText(message);
      setCopiedEmail(info.email);
      onNotify(`Đã sao chép hướng dẫn đăng nhập cho ${info.email}.`, 'success');
    } catch {
      onNotify('Không thể sao chép tự động. Vui lòng thử lại.', 'error');
    }
    window.setTimeout(() => setCopiedEmail(null), 2500);
  };

  const handleToggleActive = async (acc: KpiAccount) => {
    const nextActive = !isAccountActive(acc);
    setBusyEmail(acc.email);
    try {
      await togglePrincipalActiveBySystemAdmin(systemAdminUser, acc, nextActive);
      onNotify(
        nextActive
          ? `Đã mở lại quyền Hiệu trưởng cho ${acc.fullName} (${acc.email}).`
          : `Đã khóa quyền Hiệu trưởng của ${acc.fullName} (${acc.email}).`,
        'info'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể cập nhật trạng thái Hiệu trưởng.',
        'error'
      );
    } finally {
      setBusyEmail(null);
    }
  };

  const handleSelfHeal = async () => {
    setIsHealing(true);
    try {
      const res = await selfHealAdminAccounts(systemAdminUser);
      if (res.healedCount > 0) {
        onNotify(
          `Đã chuẩn hóa thành công ${res.healedCount} tài khoản Hiệu trưởng (${res.healedEmails.join(', ')}).`,
          'success'
        );
      } else {
        onNotify('Tất cả tài khoản Hiệu trưởng đều đã đủ trường chuẩn (role, isActive, status, tenantAdminEmail).', 'info');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể chuẩn hóa dữ liệu tài khoản.',
        'error'
      );
    } finally {
      setIsHealing(false);
    }
  };

  const handleDelete = async (acc: KpiAccount) => {
    const ok = window.confirm(
      `Xóa tài khoản Hiệu trưởng ${acc.fullName} (${acc.email}) khỏi danh sách kpi_accounts?`
    );
    if (!ok) return;
    setBusyEmail(acc.email);
    try {
      await deletePrincipalBySystemAdmin(systemAdminUser, acc.email);
      onNotify(`Đã xóa tài khoản Hiệu trưởng ${acc.email}.`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể xóa tài khoản Hiệu trưởng.',
        'error'
      );
    } finally {
      setBusyEmail(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Strict Isolation Notice + SysAdmin-ONLY Rules Copy Actions */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#C1272D]" />
            <span>Quản trị hệ thống MY WORK ({PRIMARY_SYSTEM_ADMIN_EMAIL})</span>
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
            Cấp, chỉnh sửa, tạm khóa hoặc xóa tài khoản Hiệu trưởng (Admin) trong <code className="font-mono text-slate-800">kpi_accounts</code>. Dữ liệu nhân sự, công việc giao và thông báo của từng trường được cô lập theo <code className="font-mono text-slate-800">tenantAdminEmail</code>.
          </p>
        </div>
        <div className="shrink-0">
          <FirestoreRulesActions onNotify={onNotify} />
        </div>
      </div>

      {/* 3 Simple Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-semibold text-slate-500">Tổng tài khoản Hiệu trưởng</p>
          <p className="text-3xl font-extrabold font-mono tabular-nums text-slate-900 mt-1">
            {principals.length}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-emerald-200 p-4 sm:p-5">
          <p className="text-xs font-semibold text-emerald-700">Đang hoạt động</p>
          <p className="text-3xl font-extrabold font-mono tabular-nums text-emerald-700 mt-1">
            {activeCount}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-amber-200 p-4 sm:p-5">
          <p className="text-xs font-semibold text-amber-700">Đang bị khóa</p>
          <p className="text-3xl font-extrabold font-mono tabular-nums text-amber-700 mt-1">
            {lockedCount}
          </p>
        </div>
      </div>

      {/* Recent Invite Banner */}
      {recentInvite && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-emerald-950">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Đã lưu tài khoản Hiệu trưởng <strong className="font-mono">{recentInvite.email}</strong> ({recentInvite.fullName} — {recentInvite.schoolName}).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyInvite(recentInvite)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-xs font-bold text-white whitespace-nowrap"
            >
              {copiedEmail === recentInvite.email ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedEmail === recentInvite.email ? 'Đã sao chép!' : 'Sao chép hướng dẫn'}</span>
            </button>
            <button
              type="button"
              onClick={() => setRecentInvite(null)}
              className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Principal CRUD Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Danh sách tài khoản Hiệu trưởng (Admin đơn vị)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Chỉ các tài khoản ở trạng thái &ldquo;Đang hoạt động&rdquo; mới được vào quyền Hiệu trưởng.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm Gmail, họ tên, tên trường..."
                className="pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 w-60"
              />
            </div>
            <button
              type="button"
              disabled={isHealing}
              onClick={() => void handleSelfHeal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-bold text-slate-800 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isHealing ? 'animate-spin' : ''}`} />
              <span>{isHealing ? 'Đang chuẩn hóa...' : 'Chuẩn hóa dữ liệu tài khoản'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingAdmin(null);
                setShowModal(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-xs font-bold text-white transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              <span>Cấp tài khoản Hiệu trưởng</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-12 text-center">STT</th>
                <th className="py-3 px-4">Họ tên &amp; Đơn vị</th>
                <th className="py-3 px-4">Gmail đăng nhập</th>
                <th className="py-3 px-4 text-center">Trạng thái</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredPrincipals.map((acc, index) => {
                const managed = toAdminManagedAccount(acc);
                const active = isAccountActive(acc);
                const isBusy = busyEmail === acc.email;
                return (
                  <tr key={acc.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4 text-center font-mono tabular-nums text-slate-500">
                      {index + 1}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-bold text-slate-900 text-sm">{managed.fullName}</p>
                      <p className="text-slate-500 mt-0.5 flex items-center gap-1">
                        <Building2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                        <span>{managed.schoolName}</span>
                      </p>
                      {managed.phone && (
                        <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1 tabular-nums">
                          <Phone className="w-3 h-3" />
                          <span>{managed.phone}</span>
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-700">
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        {managed.email}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`font-bold ${active ? 'text-emerald-700' : 'text-amber-700'}`}
                      >
                        {active ? 'Đang hoạt động' : 'Đã khóa'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyInvite({
                              email: managed.email,
                              fullName: managed.fullName,
                              schoolName: managed.schoolName,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap"
                        >
                          {copiedEmail === managed.email ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>Sao chép</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAdmin(acc);
                            setShowModal(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleActive(acc)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-bold whitespace-nowrap disabled:opacity-50 ${
                            active
                              ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                              : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {active ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          <span>{active ? 'Khóa' : 'Mở khóa'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(acc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-[#C1272D] font-bold whitespace-nowrap disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Xóa</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredPrincipals.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    Chưa có tài khoản Hiệu trưởng nào. Nhấn <strong>Cấp tài khoản Hiệu trưởng</strong> để bắt đầu.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <AnimatePresence>
        {showModal && (
          <PrincipalFormModal
            sysAdminUser={systemAdminUser}
            editingAdmin={editingAdmin}
            onClose={() => {
              setShowModal(false);
              setEditingAdmin(null);
            }}
            onSaved={(msg, info) => {
              onNotify(msg, 'success');
              if (info?.isNew) {
                setRecentInvite({
                  email: info.email,
                  fullName: info.fullName,
                  schoolName: info.schoolName,
                });
              }
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
