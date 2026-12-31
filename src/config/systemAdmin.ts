export const PRIMARY_SYSTEM_ADMIN_EMAIL = 'ckhechag@gmail.com';
export const DEFAULT_PRINCIPAL_ADMIN_EMAILS = ['giaitri849@gmail.com'] as const;

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  const clean = normalizeEmail(email);
  return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(clean);
}

export function getSystemAdminEmails(): string[] {
  const raw = String(import.meta.env.VITE_SYSTEM_ADMIN_EMAILS || '');
  const fromEnv = raw
    .split(/[,;\s]+/)
    .map((e: string) => normalizeEmail(e))
    .filter((e: string) => isValidEmailFormat(e));

  return Array.from(new Set([PRIMARY_SYSTEM_ADMIN_EMAIL, ...fromEnv]));
}

export function isSystemAdminEmail(email?: string | null): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return getSystemAdminEmails().includes(normalized);
}

export function getSeedPrincipalEmails(): string[] {
  const raw = String(import.meta.env.VITE_PRINCIPAL_ADMIN_EMAILS || '');
  const fromEnv = raw
    .split(/[,;\s]+/)
    .map((e: string) => normalizeEmail(e))
    .filter((e: string) => isValidEmailFormat(e));
  return Array.from(new Set([...DEFAULT_PRINCIPAL_ADMIN_EMAILS, ...fromEnv]));
}

export function isSeedPrincipalEmail(email?: string | null): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return getSeedPrincipalEmails().includes(normalized);
}

export function buildAdminInviteMessage(params: {
  email: string;
  fullName: string;
  schoolName: string;
}): string {
  const cleanEmail = normalizeEmail(params.email);
  return [
    `Xin chào ${params.fullName} (${params.schoolName}),`,
    `Tài khoản Google của thầy/cô đã được cấp quyền Admin (Hiệu trưởng) trên phần mềm MY WORK:`,
    `- Tài khoản đăng nhập: ${cleanEmail}`,
    `- Cách vào: Mở phần mềm MY WORK → bấm "Đăng nhập bằng Google" → chọn đúng Gmail ${cleanEmail}.`,
    `- Sau khi đăng nhập, thầy/cô có thể quản lý danh sách User, giao việc hàng loạt, duyệt báo cáo và chấm KPI nhà trường.`,
    `Nếu cần hỗ trợ, vui lòng liên hệ Admin hệ thống (${PRIMARY_SYSTEM_ADMIN_EMAIL}).`,
  ].join('\n');
}
