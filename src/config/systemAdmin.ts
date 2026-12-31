export const PRIMARY_SYSTEM_ADMIN_EMAIL = 'ckhechag@gmail.com';

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  const clean = normalizeEmail(email);
  return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(clean);
}

/**
 * Only the single locked System Admin email (ckhechag@gmail.com) is recognized
 * by the strict Firestore Security Rules.
 */
export function getSystemAdminEmails(): string[] {
  return [PRIMARY_SYSTEM_ADMIN_EMAIL];
}

export function isSystemAdminEmail(email?: string | null): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return normalized === PRIMARY_SYSTEM_ADMIN_EMAIL;
}

/**
 * Deprecated hardcoded seed principal bypass helpers kept as strict false/empty
 * so all Principal accounts MUST come from kpi_principals/{email} with active === true.
 */
export function getSeedPrincipalEmails(): string[] {
  return [];
}

export function isSeedPrincipalEmail(_email?: string | null): boolean {
  return false;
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
    `- Sau khi đăng nhập, thầy/cô có thể quản lý danh sách nhân sự riêng của đơn vị, giao việc, duyệt báo cáo và chấm KPI.`,
    `Nếu cần hỗ trợ, vui lòng liên hệ Admin hệ thống (${PRIMARY_SYSTEM_ADMIN_EMAIL}).`,
  ].join('\n');
}
