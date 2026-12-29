export type AppModule = 'kpi' | 'calendar_khmer' | 'tasks' | 'documents';

export interface User {
  id: string;
  name: string;
  email: string;
  picture: string;
  accessToken?: string;
}

export interface VietnameseLunarDate {
  solarDay: number;
  solarMonth: number;
  solarYear: number;
  lunarDay: number;
  lunarMonth: number;
  lunarYear: number;
  isLeapMonth: boolean;
  canChiDay: string;
  canChiMonth: string;
  canChiYear: string;
  holidayName?: string;
}

export interface KhmerLunarDate {
  solarDay: number;
  solarMonth: number;
  solarYear: number;
  khmerDayNumber: number; // 1..15
  moonPhase: 'កើត' | 'រោច';
  moonPhaseVi: 'Thượng tuần (Kaeut)' | 'Hạ tuần (Roch)';
  khmerMonthKh: string;
  khmerMonthVi: string;
  buddhistYear: number;
  animalYearKh: string;
  animalYearVi: string;
  isThngaiSil: boolean;
  holidayNameKh?: string;
  holidayNameVi?: string;
}

export interface TaskAttachment {
  name: string;
  fileId: string; // Google Drive fileId or 'local_*'
  webViewLink?: string;
  mimeType?: string;
  iconLink?: string;
  size?: number;
}

export interface Task {
  id: string;
  userId: string;
  userEmail?: string;
  title: string;
  shortDescription?: string;
  linkUrl?: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority: 'low' | 'medium' | 'high';
  startDate?: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  detailedNotes?: string;
  attachments?: TaskAttachment[];
  syncToCalendar?: boolean;
  createdAt: string | number;
  updatedAt: string | number;
}

export interface OfficialDocumentAttachment {
  id: string;
  name: string;
  mimeType?: string;
  size?: number;
  driveFileId?: string;
  webViewLink?: string;
  iconLink?: string;
  dataUrl?: string;
}

export interface OfficialDocument {
  id: string;
  userId: string;
  userEmail?: string;
  documentType: 'đi' | 'đến';
  docNumber: string;
  summary: string;
  source: string;
  releaseDate: string; // YYYY-MM-DD
  year: number;
  attachments: OfficialDocumentAttachment[];
  driveFolderId?: string;
  createdAt: string | number;
  updatedAt: string | number;
}

export interface UserActivity {
  id: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  action: string;
  module: 'kpi' | 'calendar_vn' | 'calendar_khmer' | 'task' | 'document' | 'official_document' | 'system' | 'auth';
  details?: string;
  createdAt: string; // UTC+7: YYYY-MM-DD HH:mm:ss
  timestamp?: number;
}
