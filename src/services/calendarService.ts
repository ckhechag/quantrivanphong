import { Task } from '../types';
import { ensureHttpUrl, getVietnamTodayISO, parseDateFlexible } from '../utils/dateUtils';
import { format, addDays } from 'date-fns';

const PRIORITY_LABELS: Record<Task['priority'], string> = {
  high: 'Cao',
  medium: 'Trung bình',
  low: 'Thấp',
};

function toISODateOnly(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

let calendarTokenRefresher: (() => Promise<string | null>) | null = null;

export function setCalendarTokenRefresher(refresher: (() => Promise<string | null>) | null) {
  calendarTokenRefresher = refresher;
}

export interface CalendarCreateResult {
  id?: string;
  htmlLink?: string;
}

/**
 * Create an all-day event in the user's primary Google Calendar from a MY WORK task.
 */
export async function createEvent(accessToken: string, task: Task): Promise<CalendarCreateResult> {
  const todayStr = getVietnamTodayISO();
  const startDateStr = task.startDate || task.dueDate || todayStr;
  const rawDueDateStr = task.dueDate || task.startDate || todayStr;

  const startParsed = parseDateFlexible(startDateStr) || new Date();
  let dueParsed = parseDateFlexible(rawDueDateStr) || startParsed;
  if (dueParsed.getTime() < startParsed.getTime()) {
    dueParsed = startParsed;
  }

  // Google Calendar all-day end.date is exclusive
  const endExclusive = addDays(dueParsed, 1);

  const safeLink = ensureHttpUrl(task.linkUrl);
  const descLines: string[] = [
    `Công việc: ${task.title}`,
  ];
  if (task.shortDescription) {
    descLines.push(`Mô tả ngắn: ${task.shortDescription}`);
  }
  if (safeLink) {
    descLines.push(`Đường link: ${safeLink}`);
  }
  descLines.push(`Ngày kết thúc: ${format(dueParsed, 'dd/MM/yyyy')}`);
  descLines.push(`Mức độ ưu tiên: ${PRIORITY_LABELS[task.priority] || 'Trung bình'}`);
  if (task.detailedNotes) {
    descLines.push('', 'Ghi chú chi tiết:', task.detailedNotes);
  }
  descLines.push('', '---', 'Đồng bộ tự động từ phần mềm MY WORK (Task Pro)');

  const body: Record<string, unknown> = {
    summary: task.title,
    description: descLines.join('\n'),
    start: { date: toISODateOnly(startParsed) },
    end: { date: toISODateOnly(endExclusive) },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 60 },
        { method: 'email', minutes: 1440 },
      ],
    },
  };

  if (safeLink) {
    body.location = safeLink;
  }

  const doPost = (token: string) =>
    fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

  let activeToken = accessToken;
  let res = await doPost(activeToken);

  if (res.status === 401 && calendarTokenRefresher) {
    try {
      const refreshedToken = await calendarTokenRefresher();
      if (refreshedToken && refreshedToken !== activeToken) {
        activeToken = refreshedToken;
        res = await doPost(activeToken);
      }
    } catch {
      // Keep original 401 response for standard error handling
    }
  }

  if (res.status === 401) {
    const err = new Error('401: Phiên làm việc Google Lịch đã hết hạn.');
    (err as Error & { status?: number }).status = 401;
    throw err;
  }
  if (res.status === 403) {
    const err = new Error('403: Thiếu quyền tạo sự kiện Google Lịch.');
    (err as Error & { status?: number }).status = 403;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`Lỗi đồng bộ Google Lịch (${res.status}).`);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }

  return (await res.json()) as CalendarCreateResult;
}

export const calendarService = {
  createEvent,
  setCalendarTokenRefresher,
};
