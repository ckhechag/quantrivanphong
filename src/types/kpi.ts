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
  status: 'active';             // Khi bị Khóa hoặc Xóa sẽ bị purge sạch khỏi kpi_accounts và ghi vào revoked_admins
  userUid?: string;             // Firebase UID (nếu đã từng đăng nhập)
  createdBySystemAdmin: string; // Gmail Chủ sở hữu
  createdAt: number;
  updatedAt: number;
  lastLoginAt?: number;
}

export interface RevokedAccountRecord {
  id: string;                   // email.toLowerCase()
  email: string;                // Gmail đã bị khóa / xóa vĩnh viễn
  fullName?: string;
  schoolName?: string;
  action: 'locked' | 'deleted'; // Đều thực hiện xóa sạch dữ liệu & chặn đăng nhập vĩnh viễn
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
  id: string;                 // Chuẩn hóa từ email viết thường (VD: email.toLowerCase())
  email: string;              // Tài khoản Google (Gmail) chuẩn chữ thường
  fullName: string;           // Họ và tên cán bộ / giáo viên
  position?: string;          // Chức vụ (VD: Hiệu trưởng, Tổ trưởng CM, Giáo viên, Nhân viên)
  department?: string;        // Tổ chuyên môn / Bộ phận
  schoolName?: string;        // Tên trường / đơn vị (dành cho Admin Hiệu trưởng)
  phone?: string;             // Số điện thoại liên hệ
  role: KpiRole;              // 'admin' (Hiệu trưởng) | 'user' (Người dùng)
  isActive: boolean;
  status?: 'active' | 'inactive'; // Đồng bộ chuẩn trạng thái với Firestore Rules
  tenantAdminEmail?: string;  // Gmail Hiệu trưởng quản lý (cô lập dữ liệu giữa các trường)
  userUid?: string;           // Firebase Auth UID (hỗ trợ purge dữ liệu cá nhân của Admin khi xóa)
  createdByEmail: string;     // Gmail người tạo (Chủ sở hữu hoặc Hiệu trưởng)
  activatedAt?: number;       // Thời điểm kích hoạt lần đầu khi User đăng nhập Google
  lastLoginAt?: number;       // Thời điểm đăng nhập gần nhất (đánh dấu đã kích hoạt)
  createdAt: number;
  updatedAt: number;
}

export interface KpiAttachment {
  id: string;
  name: string;
  mimeType?: string;
  size?: number;
  driveFileId?: string;
  webViewLink?: string;       // Link xem trực tiếp trên Google Drive
  webContentLink?: string;    // Link tải trực tiếp xuống máy để xem trước
  dataUrl?: string;           // Fallback cục bộ cho file nhỏ khi chưa có Drive
  uploadedByEmail: string;
  uploadedAt: number;
}

export type KpiAssignmentStatus =
  | 'assigned'     // Admin vừa giao — Chờ User tiếp nhận
  | 'accepted'     // User đã tiếp nhận — Đang thực hiện
  | 'submitted'    // User đã báo cáo tiến độ / nộp kết quả — Chờ Admin duyệt
  | 'rejected'     // Admin từ chối — Yêu cầu làm lại (bắt buộc có lý do)
  | 'approved';    // Admin đã chấp nhận kết quả

export type KpiPriority = 'low' | 'medium' | 'high';

export interface KpiProgressReport {
  reportTitle?: string;       // Tên công việc báo cáo (mặc định theo việc được giao)
  progressPercent: number;    // 0 -> 100
  reportContent: string;      // Nội dung báo cáo tiến độ / kết quả thực hiện
  actualStartDate?: string;   // YYYY-MM-DD
  reportDate: string;         // YYYY-MM-DD
  reportLinkUrl?: string;     // Link minh chứng / sản phẩm
  attachments: KpiAttachment[];
  submittedAt: number;
}

export interface KpiReviewDecision {
  decision: 'approved' | 'rejected';
  rejectionReason?: string;   // BẮT BUỘC nhập rõ nội dung khi từ chối
  adminNote?: string;         // Nhận xét khi chấp nhận
  kpiScore?: number;          // Điểm đánh giá đầu việc (0 - 100, tự đề xuất theo đúng hạn/trễ hạn)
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
  // Thông tin đợt giao hàng loạt (nếu giao cùng lúc nhiều người)
  batchId?: string;
  batchTotal?: number;
  tenantAdminEmail?: string;

  // Thông tin Admin giao việc (đủ 7 trường bắt buộc)
  title: string;                      // 1. Tên công việc
  description: string;                // 2. Nội dung công việc
  priority: KpiPriority;              // 3. Mức độ ưu tiên
  startDate: string;                  // 4. Ngày bắt đầu (YYYY-MM-DD)
  dueDate: string;                    // 5. Ngày kết thúc (YYYY-MM-DD)
  linkUrl?: string;                   // 6. Link đính kèm
  attachments: KpiAttachment[];       // 7. File đính kèm của Admin

  // Định danh người giao & người nhận
  adminEmail: string;
  adminName: string;
  assigneeEmail: string;              // Gmail User được giao (chỉ User này + Admin được thấy)
  assigneeName: string;
  assigneeDepartment?: string;

  // Trạng thái, báo cáo của User & kết quả duyệt của Admin
  status: KpiAssignmentStatus;
  acceptedAt?: number;
  latestReport?: KpiProgressReport;   // Báo cáo tiến độ mới nhất của User
  latestReview?: KpiReviewDecision;   // Phản hồi Chấp nhận / Từ chối mới nhất của Admin
  rejectionCount: number;             // Số lần bị từ chối (dùng tính trừ điểm KPI)
  history: KpiHistoryLog[];           // Lịch sử trao đổi & nộp lại nhiều vòng

  // Mốc thời gian phục vụ thống kê KPI theo tháng / quý
  periodMonth: number;                // 1..12 (trích từ dueDate)
  periodQuarter: 1 | 2 | 3 | 4;       // 1..4 (trích từ dueDate)
  periodYear: number;                 // VD: 2026
  createdAt: number;
  updatedAt: number;
}

export type KpiNotificationType =
  | 'new_assignment'
  | 'user_accepted'
  | 'user_submitted'
  | 'admin_rejected'
  | 'admin_approved';

export interface KpiNotification {
  id: string;
  recipientEmail: string;             // CHỈ tài khoản có Gmail khớp 100% mới nhận & thấy pop-up
  senderEmail: string;
  senderName: string;
  tenantAdminEmail?: string;
  assignmentId: string;
  assignmentTitle: string;
  batchId?: string;
  type: KpiNotificationType;
  message: string;
  priority?: KpiPriority;
  dueDate?: string;
  attachmentCount?: number;
  rejectionReason?: string;
  kpiScore?: number;
  isRead: boolean;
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
  averageScore: number;               // Điểm KPI trung bình có trọng số (0..100)
  classification: KpiClassification;
}

export interface KpiUserRankingRow {
  account: KpiAccount;
  stats: KpiPeriodStats;
}
