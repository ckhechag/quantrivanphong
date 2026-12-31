export type KpiRole = 'admin' | 'user';
export type SystemRole = 'system_admin' | 'admin' | 'user';

export interface AdminManagedAccount {
  id: string;                   // email.toLowerCase()
  email: string;                // Gmail của Hiệu trưởng (Admin)
  fullName: string;             // Họ tên Hiệu trưởng
  schoolName: string;           // Tên nhà trường / đơn vị
  phone?: string;
  position?: string;
  department?: string;
  role: 'admin';
  status: 'active' | 'inactive';
  active: boolean;
  userUid?: string;
  createdBySystemAdmin: string;
  createdAt: number;
  updatedAt: number;
  lastLoginAt?: number;
}

export interface RevokedAccountRecord {
  id: string;
  email: string;
  fullName?: string;
  schoolName?: string;
  action: 'locked' | 'deleted';
  revokedBySystemAdmin: string;
  reason?: string;
  revokedAt: number;
  purgedSummary: {
    deletedUsers: number;
    deletedAssignments: number;
    deletedNotifications: number;
    deletedPersonalTasks: number;
    deletedOfficialDocs: number;
    deletedActivities: number;
  };
}

export interface KpiAccount {
  id: string;                 // Chuẩn hóa từ email viết thường
  email: string;              // Tài khoản Google (Gmail) chuẩn chữ thường
  fullName: string;           // Họ và tên cán bộ / giáo viên / hiệu trưởng
  position?: string;          // Chức vụ
  department?: string;        // Tổ chuyên môn / Bộ phận
  schoolName?: string;        // Tên trường / đơn vị
  phone?: string;             // Số điện thoại liên hệ
  role: KpiRole;              // 'admin' (Hiệu trưởng) | 'user' (Cán bộ/GV)
  isActive: boolean;
  status?: 'active' | 'inactive';
  adminEmail?: string;        // Gmail Hiệu trưởng quản lý (cô lập tuyệt đối)
  adminName?: string;         // Tên Hiệu trưởng quản lý
  tenantAdminEmail?: string;  // Alias tương thích ngược cho adminEmail
  userUid?: string;           // Firebase Auth UID
  displayName?: string;
  photoURL?: string;
  createdByEmail: string;
  activatedAt?: number;
  lastLoginAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface KpiAttachment {
  id: string;
  name: string;
  mimeType?: string;
  size?: number;
  driveFileId?: string;
  webViewLink?: string;
  webContentLink?: string;
  dataUrl?: string;
  uploadedByEmail: string;
  uploadedAt: number;
}

export type KpiAssignmentStatus =
  | 'assigned'     // Chờ tiếp nhận (Firestore: 'pending' hoặc 'assigned')
  | 'accepted'     // Đang thực hiện (Firestore: 'in_progress' hoặc 'accepted')
  | 'submitted'    // Đã nộp báo cáo — Chờ duyệt
  | 'rejected'     // Bị từ chối — Yêu cầu làm lại
  | 'approved';    // Đã chấp nhận kết quả

export type KpiPriority = 'low' | 'medium' | 'high';

export interface KpiProgressReport {
  reportTitle?: string;
  progressPercent: number;
  reportContent: string;
  reportNote?: string;
  actualStartDate?: string;
  reportDate: string;
  reportLinkUrl?: string;
  attachments: KpiAttachment[];
  submittedAt: number;
}

export interface KpiReviewDecision {
  decision: 'approved' | 'rejected';
  rejectionReason?: string;
  adminNote?: string;
  kpiScore?: number;
  reviewedByEmail: string;
  reviewedByName: string;
  reviewedAt: number;
}

export interface KpiHistoryLog {
  id: string;
  action: 'assigned' | 'accepted' | 'submitted' | 'rejected' | 'approved' | 'updated';
  actorEmail: string;
  actorName: string;
  message: string;
  timestamp: number;
}

export interface KpiAssignment {
  id: string;
  batchId?: string;
  batchTotal?: number;
  tenantAdminEmail?: string;

  title: string;
  description: string;
  priority: KpiPriority;
  startDate: string;
  dueDate: string;
  linkUrl?: string;
  attachments: KpiAttachment[];

  adminEmail: string;
  adminName: string;
  assigneeEmail: string;
  assigneeName: string;
  assigneeDepartment?: string;

  status: KpiAssignmentStatus;
  acceptedAt?: number;
  latestReport?: KpiProgressReport;
  latestReview?: KpiReviewDecision;
  reportContent?: string;
  reportNote?: string;
  reportAttachments?: KpiAttachment[];
  reportSubmittedAt?: number;
  reports?: KpiProgressReport[];
  rejectedReason?: string;
  rejectedAt?: number;
  rejectedBy?: string;
  approvedAt?: number;
  kpiScore?: number;
  rejectionCount: number;
  history: KpiHistoryLog[];

  periodMonth: number;
  periodQuarter: 1 | 2 | 3 | 4;
  periodYear: number;
  createdAt: number;
  updatedAt: number;
}

export type KpiNotificationType =
  | 'TASK_ASSIGNED'
  | 'REPORT_SUBMITTED'
  | 'TASK_APPROVED'
  | 'TASK_REJECTED'
  | 'new_assignment'
  | 'user_accepted'
  | 'user_submitted'
  | 'admin_rejected'
  | 'admin_approved';

export interface KpiNotification {
  id: string;
  type: KpiNotificationType;
  adminEmail: string;
  userEmail: string;
  senderEmail: string;
  senderName: string;
  recipientEmail: string;
  taskId: string;
  taskTitle: string;
  reason?: string;
  assignmentId: string;
  assignmentTitle: string;
  tenantAdminEmail?: string;
  batchId?: string;
  message: string;
  priority?: KpiPriority;
  dueDate?: string;
  attachmentCount?: number;
  rejectionReason?: string;
  kpiScore?: number;
  isRead: boolean;
  popupDismissed?: boolean;
  readAt?: unknown;
  createdAt: number;
}

export type KpiPeriodMode = 'month' | 'quarter';

export interface KpiClassification {
  code: 'excellent' | 'good' | 'pass' | 'fail';
  label: string;
  shortLabel: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
  hexColor: string;
}

export interface KpiPeriodStats {
  total: number;
  assigned: number;
  accepted: number;
  submitted: number;
  rejected: number;
  approved: number;
  onTime: number;
  late: number;
  totalRejections: number;
  averageScore: number;
  classification: KpiClassification;
}

export interface KpiUserRankingRow {
  account: KpiAccount;
  stats: KpiPeriodStats;
}
