import { format, parseISO, isValid } from 'date-fns';
import { vi } from 'date-fns/locale';
import { Task, OfficialDocument } from '../types';

/**
 * Get current Date object shifted to Vietnam Timezone (UTC+7) components.
 */
export function getVietnamDateParts(date: Date = new Date()): {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year || date.getFullYear(),
    month: map.month || date.getMonth() + 1,
    day: map.day || date.getDate(),
    hour: map.hour === 24 ? 0 : map.hour || 0,
    minute: map.minute || 0,
    second: map.second || 0,
  };
}

export function getVietnamTodayISO(): string {
  const { year, month, day } = getVietnamDateParts();
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getVietnamTimestampString(date: Date = new Date()): string {
  const { year, month, day, hour, minute, second } = getVietnamDateParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
}

export function getDynamicGreeting(): string {
  const { hour } = getVietnamDateParts();
  if (hour >= 4 && hour < 11) return 'Chào buổi sáng';
  if (hour >= 11 && hour < 13) return 'Chào buổi trưa';
  if (hour >= 13 && hour < 18) return 'Chào buổi chiều';
  if (hour >= 18 && hour < 23) return 'Chào buổi tối';
  return 'Chúc ngủ ngon buổi đêm';
}

/**
 * Safely parse dates from ISO string, Date, number timestamp, or Firestore Timestamp ({ seconds } / .toDate()).
 */
export function parseDateFlexible(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    if (raw instanceof Date) {
      return isValid(raw) ? raw : null;
    }
    if (typeof raw === 'number') {
      const d = new Date(raw);
      return isValid(d) ? d : null;
    }
    if (typeof raw === 'object') {
      const obj = raw as { toDate?: () => Date; seconds?: number; _seconds?: number };
      if (typeof obj.toDate === 'function') {
        const d = obj.toDate();
        return isValid(d) ? d : null;
      }
      if (typeof obj.seconds === 'number') {
        const d = new Date(obj.seconds * 1000);
        return isValid(d) ? d : null;
      }
      if (typeof obj._seconds === 'number') {
        const d = new Date(obj._seconds * 1000);
        return isValid(d) ? d : null;
      }
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return null;
      // Handle YYYY-MM-DD directly as local date to avoid UTC offset shift
      const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
      if (ymdMatch) {
        const d = new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
        return isValid(d) ? d : null;
      }
      const iso = parseISO(trimmed);
      if (isValid(iso)) return iso;
      const fallback = new Date(trimmed);
      return isValid(fallback) ? fallback : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function safeFormatDate(raw: unknown, fmt = 'dd/MM/yyyy'): string {
  const d = parseDateFlexible(raw);
  if (!d) return '—';
  try {
    return format(d, fmt, { locale: vi });
  } catch {
    return '—';
  }
}

export function formatDocDateVi(raw: unknown): string {
  const d = parseDateFlexible(raw);
  if (!d) return '—';
  try {
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return '—';
  }
}

export function getDocumentDateValue(raw: unknown): number {
  const d = parseDateFlexible(raw);
  return d ? d.getTime() : 0;
}

export interface DeadlineInfo {
  label: string;
  variant: 'completed' | 'none' | 'overdue' | 'today' | 'upcoming';
  diffDays: number | null;
}

export function getDeadlineInfo(task: Pick<Task, 'status' | 'dueDate'>): DeadlineInfo {
  if (task.status === 'completed') {
    return { label: 'Đã xong', variant: 'completed', diffDays: null };
  }
  const due = parseDateFlexible(task.dueDate);
  if (!due) {
    return { label: 'K/H', variant: 'none', diffDays: null };
  }
  const { year, month, day } = getVietnamDateParts();
  const todayMidnight = new Date(year, month - 1, day).getTime();
  const dueMidnight = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  const diffDays = Math.round((dueMidnight - todayMidnight) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return { label: `Trễ ${Math.abs(diffDays)} ngày`, variant: 'overdue', diffDays };
  }
  if (diffDays === 0) {
    return { label: 'Hôm nay', variant: 'today', diffDays: 0 };
  }
  return { label: `Còn ${diffDays} ngày`, variant: 'upcoming', diffDays };
}

/**
 * Sort tasks by status weight (pending: 1 -> in_progress: 2 -> completed: 3),
 * then ascending by dueDate -> startDate -> createdAt (missing dates last).
 */
export function sortTasksByStatusAndDate(tasks: Task[]): Task[] {
  const weight: Record<Task['status'], number> = {
    pending: 1,
    in_progress: 2,
    completed: 3,
  };
  return [...tasks].sort((a, b) => {
    const wa = weight[a.status] ?? 9;
    const wb = weight[b.status] ?? 9;
    if (wa !== wb) return wa - wb;

    const da = parseDateFlexible(a.dueDate || a.startDate || a.createdAt)?.getTime() ?? Infinity;
    const db = parseDateFlexible(b.dueDate || b.startDate || b.createdAt)?.getTime() ?? Infinity;
    if (da !== db) return da - db;
    return a.title.localeCompare(b.title, 'vi');
  });
}

/**
 * Sort official documents newest to oldest by releaseDate -> createdAt -> id.
 */
export function sortOfficialDocuments(docs: OfficialDocument[]): OfficialDocument[] {
  return [...docs].sort((a, b) => {
    const da = getDocumentDateValue(a.releaseDate);
    const db = getDocumentDateValue(b.releaseDate);
    if (db !== da) return db - da;

    const ca = getDocumentDateValue(a.createdAt);
    const cb = getDocumentDateValue(b.createdAt);
    if (cb !== ca) return cb - ca;

    return String(b.id).localeCompare(String(a.id));
  });
}

export function ensureHttpUrl(url?: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;
  return `https://${trimmed}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type FileBadgeCategory = 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'video' | 'audio' | 'archive' | 'code' | 'other';

export function getFileCategory(name = '', mimeType = ''): {
  category: FileBadgeCategory;
  label: string;
  ext: string;
  badgeClass: string;
} {
  const lowerName = name.toLowerCase();
  const extMatch = /\.([a-z0-9]+)$/.exec(lowerName);
  const ext = extMatch ? extMatch[1].toUpperCase() : 'FILE';
  const m = mimeType.toLowerCase();

  if (ext === 'PDF' || m.includes('pdf')) {
    return {
      category: 'pdf',
      label: 'PDF',
      ext,
      badgeClass: 'bg-red-50 text-red-700 border-red-200',
    };
  }
  if (['DOC', 'DOCX', 'RTF', 'ODT'].includes(ext) || m.includes('word') || m.includes('document')) {
    return {
      category: 'word',
      label: 'WORD',
      ext,
      badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    };
  }
  if (['XLS', 'XLSX', 'CSV', 'ODS'].includes(ext) || m.includes('sheet') || m.includes('excel')) {
    return {
      category: 'excel',
      label: 'EXCEL',
      ext,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (['PPT', 'PPTX', 'ODP'].includes(ext) || m.includes('presentation') || m.includes('powerpoint')) {
    return {
      category: 'ppt',
      label: 'PPT',
      ext,
      badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
    };
  }
  if (['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'SVG'].includes(ext) || m.startsWith('image/')) {
    return {
      category: 'image',
      label: 'ẢNH',
      ext,
      badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
    };
  }
  if (['MP4', 'MOV', 'AVI', 'WEBM', 'MKV'].includes(ext) || m.startsWith('video/')) {
    return {
      category: 'video',
      label: 'VIDEO',
      ext,
      badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    };
  }
  if (['MP3', 'WAV', 'OGG', 'M4A'].includes(ext) || m.startsWith('audio/')) {
    return {
      category: 'audio',
      label: 'AUDIO',
      ext,
      badgeClass: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    };
  }
  if (['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(ext) || m.includes('zip') || m.includes('compressed') || m.includes('rar')) {
    return {
      category: 'archive',
      label: 'NÉN',
      ext,
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (['JS', 'TS', 'TSX', 'JSX', 'JSON', 'HTML', 'CSS', 'XML', 'PY'].includes(ext)) {
    return {
      category: 'code',
      label: 'CODE',
      ext,
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    };
  }
  return {
    category: 'other',
    label: 'FILE',
    ext,
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp đính kèm.'));
    reader.readAsDataURL(file);
  });
}
