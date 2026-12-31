import { Task } from '../types';
import { ensureHttpUrl, getVietnamTodayISO, parseDateFlexible } from '../utils/dateUtils';
import { addDays, format } from 'date-fns';
import { ensureDesktopBridge, isDesktopRuntime } from './desktopBridge';

const PRIORITY_LABELS: Record<Task['priority'], string> = {
  high: 'Cao',
  medium: 'Trung bình',
  low: 'Thấp',
};

function getTaskDateRange(task: Task): { start: Date; due: Date; endExclusive: Date } {
  const todayStr = getVietnamTodayISO();
  const startDateStr = task.startDate || task.dueDate || todayStr;
  const rawDueDateStr = task.dueDate || task.startDate || todayStr;

  const start = parseDateFlexible(startDateStr) || new Date();
  let due = parseDateFlexible(rawDueDateStr) || start;
  if (due.getTime() < start.getTime()) {
    due = start;
  }
  // Google Calendar & RFC 5545 all-day end date is exclusive (+1 day)
  const endExclusive = addDays(due, 1);
  return { start, due, endExclusive };
}

function buildTaskDetailsText(task: Task, due: Date, safeLink: string | null): string {
  const lines: string[] = [`Công việc: ${task.title}`];
  if (task.shortDescription) {
    lines.push(`Mô tả ngắn: ${task.shortDescription}`);
  }
  if (safeLink) {
    lines.push(`Đường link: ${safeLink}`);
  }
  lines.push(`Ngày kết thúc: ${format(due, 'dd/MM/yyyy')}`);
  lines.push(`Mức độ ưu tiên: ${PRIORITY_LABELS[task.priority] || 'Trung bình'}`);
  if (task.detailedNotes) {
    lines.push('', 'Ghi chú chi tiết:', task.detailedNotes);
  }
  lines.push('', '---', 'Tạo từ phần mềm MY WORK (Zero-Scope Calendar Sync)');
  return lines.join('\n');
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function slugifyFileName(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return normalized || 'cong-viec';
}

/**
 * Builds an official Google Calendar Template URL (Zero OAuth scope required).
 * Users simply review the pre-filled event and click "Save" in Google Calendar.
 */
export function buildGoogleCalendarTemplateUrl(task: Task): string {
  const { start, due, endExclusive } = getTaskDateRange(task);
  const safeLink = ensureHttpUrl(task.linkUrl);
  const datesParam = `${format(start, 'yyyyMMdd')}/${format(endExclusive, 'yyyyMMdd')}`;
  const details = buildTaskDetailsText(task, due, safeLink);

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: task.title || 'Công việc MY WORK',
    dates: datesParam,
    details,
  });

  if (safeLink) {
    params.set('location', safeLink);
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * Opens the pre-filled Google Calendar event page without requesting any OAuth scope.
 * - Desktop (Tauri v2): opens via system default browser (`opener` plugin).
 * - Web / PWA: opens in a new browser tab with `noopener,noreferrer`.
 */
export function openInGoogleCalendar(task: Task): string {
  const url = buildGoogleCalendarTemplateUrl(task);

  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (api?.window?.openExternal) {
      void api.window.openExternal(url).catch(() => {});
      return url;
    }
  }

  if (typeof document !== 'undefined') {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  }

  return url;
}

/**
 * Generates an RFC 5545 UTF-8 .ics calendar event string with 1-hour & 1-day VALARM reminders.
 */
export function buildTaskIcsContent(task: Task): string {
  const { start, due, endExclusive } = getTaskDateRange(task);
  const safeLink = ensureHttpUrl(task.linkUrl);
  const details = buildTaskDetailsText(task, due, safeLink);
  const nowUtc = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const uid = `${(task.id || 'task').replace(/[^A-Za-z0-9_-]/g, '')}-${start.getTime()}@mywork.local`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MY WORK//Task Pro Zero-Scope Calendar//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${nowUtc}`,
    `DTSTART;VALUE=DATE:${format(start, 'yyyyMMdd')}`,
    `DTEND;VALUE=DATE:${format(endExclusive, 'yyyyMMdd')}`,
    `SUMMARY:${escapeIcsText(task.title || 'Công việc MY WORK')}`,
    `DESCRIPTION:${escapeIcsText(details)}`,
    ...(safeLink ? [`LOCATION:${escapeIcsText(safeLink)}`, `URL:${safeLink}`] : []),
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:Nhắc trước 1 ngày: ${escapeIcsText(task.title || 'Công việc MY WORK')}`,
    'TRIGGER:-P1D',
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:Nhắc trước 1 giờ: ${escapeIcsText(task.title || 'Công việc MY WORK')}`,
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Downloads an RFC 5545 .ics file compatible with Google Calendar, Outlook, and Apple Calendar.
 */
export function downloadTaskIcsFile(task: Task): string {
  const icsContent = buildTaskIcsContent(task);
  const fileName = `lich-${slugifyFileName(task.title || 'cong-viec')}.ics`;

  if (typeof document !== 'undefined') {
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }

  return fileName;
}

export const calendarService = {
  buildGoogleCalendarTemplateUrl,
  openInGoogleCalendar,
  buildTaskIcsContent,
  downloadTaskIcsFile,
};
