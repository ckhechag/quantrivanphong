import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  ArrowLeftRight,
  Search,
  Sparkles,
  CheckSquare,
  FileText,
  ArrowRight,
  Moon,
  Sun,
} from 'lucide-react';
import { AppModule, OfficialDocument, Task } from '../types';
import {
  convertLunarToSolarVN,
  convertSolarToLunarVN,
  getLeapMonthOfYear,
  getVietnameseWeekday,
  VN_WEEKDAYS,
} from '../utils/vietnameseLunar';
import { getVietnamDateParts } from '../utils/dateUtils';

interface VietnameseCalendarProps {
  tasks: Task[];
  documents: OfficialDocument[];
  onNavigate: (module: AppModule) => void;
}

const SHORT_WEEKDAYS = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'CN'];

function toKey(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export const VietnameseCalendar: React.FC<VietnameseCalendarProps> = ({
  tasks,
  documents,
  onNavigate,
}) => {
  const today = useMemo(() => getVietnamDateParts(), []);
  const todayKey = toKey(today.year, today.month, today.day);

  const [viewMonth, setViewMonth] = useState(today.month);
  const [viewYear, setViewYear] = useState(today.year);
  const [yearInput, setYearInput] = useState(String(today.year));
  const [selectedDate, setSelectedDate] = useState<{ day: number; month: number; year: number }>({
    day: today.day,
    month: today.month,
    year: today.year,
  });

  // Converter state
  const [converterMode, setConverterMode] = useState<'solar_to_lunar' | 'lunar_to_solar'>('solar_to_lunar');
  const [solarLookupInput, setSolarLookupInput] = useState(
    `${String(today.day).padStart(2, '0')}/${String(today.month).padStart(2, '0')}/${today.year}`
  );
  const [lunarDayInput, setLunarDayInput] = useState('1');
  const [lunarMonthInput, setLunarMonthInput] = useState('1');
  const [lunarYearInput, setLunarYearInput] = useState(String(today.year));
  const [lunarLeapInput, setLunarLeapInput] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupNotice, setLookupNotice] = useState<string | null>(null);

  // Map tasks & documents by YYYY-MM-DD for quick calendar dots
  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.dueDate && /^\d{4}-\d{2}-\d{2}/.test(t.dueDate)) {
        const key = t.dueDate.slice(0, 10);
        const list = map.get(key) || [];
        list.push(t);
        map.set(key, list);
      }
    }
    return map;
  }, [tasks]);

  const docsByDate = useMemo(() => {
    const map = new Map<string, OfficialDocument[]>();
    for (const d of documents) {
      if (d.releaseDate && /^\d{4}-\d{2}-\d{2}/.test(d.releaseDate)) {
        const key = d.releaseDate.slice(0, 10);
        const list = map.get(key) || [];
        list.push(d);
        map.set(key, list);
      }
    }
    return map;
  }, [documents]);

  // Build 42-cell (or 35-cell) Monday-first grid for current month
  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth - 1, 1);
    const jsWeekday = firstDay.getDay(); // 0=Sun..6=Sat
    const startOffset = jsWeekday === 0 ? 6 : jsWeekday - 1; // Mon=0..Sun=6
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const cells: Array<{
      day: number;
      month: number;
      year: number;
      inCurrentMonth: boolean;
      weekdayIdx: number;
      lunar: ReturnType<typeof convertSolarToLunarVN>;
      key: string;
    }> = [];

    for (let i = 0; i < totalCells; i++) {
      const d = new Date(viewYear, viewMonth - 1, 1 - startOffset + i);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      const day = d.getDate();
      cells.push({
        day,
        month: m,
        year: y,
        inCurrentMonth: m === viewMonth && y === viewYear,
        weekdayIdx: i % 7,
        lunar: convertSolarToLunarVN(day, m, y),
        key: toKey(y, m, day),
      });
    }
    return cells;
  }, [viewMonth, viewYear]);

  const selectedLunar = useMemo(
    () => convertSolarToLunarVN(selectedDate.day, selectedDate.month, selectedDate.year),
    [selectedDate]
  );
  const selectedWeekday = useMemo(
    () => getVietnameseWeekday(selectedDate.day, selectedDate.month, selectedDate.year),
    [selectedDate]
  );
  const selectedKey = toKey(selectedDate.year, selectedDate.month, selectedDate.day);
  const selectedTasks = tasksByDate.get(selectedKey) || [];
  const selectedDocs = docsByDate.get(selectedKey) || [];
  const activeLunarYearLeap = useMemo(() => {
    const y = Number(lunarYearInput);
    if (!Number.isFinite(y) || y < 1900 || y > 2100) return 0;
    return getLeapMonthOfYear(y);
  }, [lunarYearInput]);

  const pendingTasksCount = useMemo(
    () => tasks.filter((t) => t.status !== 'completed').length,
    [tasks]
  );

  const goToPrevMonth = () => {
    if (viewMonth === 1) {
      if (viewYear <= 1900) return;
      setViewMonth(12);
      setViewYear(viewYear - 1);
      setYearInput(String(viewYear - 1));
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 12) {
      if (viewYear >= 2100) return;
      setViewMonth(1);
      setViewYear(viewYear + 1);
      setYearInput(String(viewYear + 1));
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const goToToday = () => {
    setViewMonth(today.month);
    setViewYear(today.year);
    setYearInput(String(today.year));
    setSelectedDate({ day: today.day, month: today.month, year: today.year });
    setSolarLookupInput(
      `${String(today.day).padStart(2, '0')}/${String(today.month).padStart(2, '0')}/${today.year}`
    );
    setLookupError(null);
    setLookupNotice(null);
  };

  const handleYearApply = (raw: string) => {
    setYearInput(raw);
    const num = Number(raw);
    if (Number.isInteger(num) && num >= 1900 && num <= 2100) {
      setViewYear(num);
    }
  };

  const handleSolarLookup = (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupNotice(null);
    const m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(solarLookupInput.trim());
    if (!m) {
      setLookupError('Vui lòng nhập ngày Dương lịch theo định dạng DD/MM/YYYY (VD: 20/11/2026).');
      return;
    }
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    const yy = Number(m[3]);
    if (yy < 1900 || yy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
      setLookupError('Ngày không hợp lệ hoặc nằm ngoài phạm vi hỗ trợ (1900 – 2100).');
      return;
    }
    const check = new Date(yy, mm - 1, dd);
    if (check.getFullYear() !== yy || check.getMonth() !== mm - 1 || check.getDate() !== dd) {
      setLookupError('Ngày Dương lịch không tồn tại (VD: tháng 2 không có ngày 30).');
      return;
    }
    setViewYear(yy);
    setViewMonth(mm);
    setYearInput(String(yy));
    setSelectedDate({ day: dd, month: mm, year: yy });
    const l = convertSolarToLunarVN(dd, mm, yy);
    setLookupNotice(
      `Dương ${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yy} → Âm ngày ${l.lunarDay}/${l.lunarMonth}${l.isLeapMonth ? ' (Nhuận)' : ''} năm ${l.canChiYear} (Ngày ${l.canChiDay})`
    );
  };

  const handleLunarLookup = (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupNotice(null);
    const dd = Number(lunarDayInput);
    const mm = Number(lunarMonthInput);
    const yy = Number(lunarYearInput);
    if (!Number.isInteger(yy) || yy < 1900 || yy > 2100) {
      setLookupError('Năm Âm lịch phải từ 1900 đến 2100.');
      return;
    }
    if (!Number.isInteger(mm) || mm < 1 || mm > 12 || !Number.isInteger(dd) || dd < 1 || dd > 30) {
      setLookupError('Ngày Âm lịch phải từ 1–30 và tháng từ 1–12.');
      return;
    }
    const converted = convertLunarToSolarVN(dd, mm, yy, lunarLeapInput);
    if (!converted) {
      const leapM = getLeapMonthOfYear(yy);
      setLookupError(
        lunarLeapInput
          ? leapM > 0
            ? `Năm ${yy} chỉ có tháng nhuận là tháng ${leapM}, không phải tháng ${mm}.`
            : `Năm Âm lịch ${yy} không có tháng nhuận.`
          : `Tháng ${mm}/${yy} Âm lịch chỉ có 29 ngày, không tồn tại ngày ${dd}.`
      );
      return;
    }
    const [sd, sm, sy] = converted;
    setViewYear(sy);
    setViewMonth(sm);
    setYearInput(String(sy));
    setSelectedDate({ day: sd, month: sm, year: sy });
    setSolarLookupInput(`${String(sd).padStart(2, '0')}/${String(sm).padStart(2, '0')}/${sy}`);
    setLookupNotice(
      `Âm ${dd}/${mm}${lunarLeapInput ? ' (N)' : ''}/${yy} → Dương ngày ${String(sd).padStart(2, '0')}/${String(sm).padStart(2, '0')}/${sy} (${getVietnameseWeekday(sd, sm, sy)})`
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Quick Intro & Control Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#C1272D] uppercase tracking-wider mb-1">
            Lịch Vạn Niên Việt Nam · Múi giờ UTC+7
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Tháng {viewMonth}, năm {viewYear}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Hôm nay: {getVietnameseWeekday(today.day, today.month, today.year)},{' '}
            <span className="font-semibold text-slate-700 tabular-nums">
              {String(today.day).padStart(2, '0')}/{String(today.month).padStart(2, '0')}/{today.year}
            </span>
            {' · '}
            Âm lịch:{' '}
            <span className="font-semibold text-[#C1272D] tabular-nums">
              {(() => {
                const l = convertSolarToLunarVN(today.day, today.month, today.year);
                return `${l.lunarDay}/${l.lunarMonth}${l.isLeapMonth ? '(N)' : ''} năm ${l.canChiYear}`;
              })()}
            </span>
          </p>
        </div>

        {/* Navigation Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-1">
            <button
              type="button"
              onClick={goToPrevMonth}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
              title="Tháng trước"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Tháng trước</span>
            </button>
            <button
              type="button"
              onClick={goToToday}
              className="px-3 py-1.5 text-sm font-semibold text-[#C1272D] hover:bg-red-50 rounded-md transition-colors whitespace-nowrap"
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={goToNextMonth}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
              title="Tháng sau"
            >
              <span className="hidden sm:inline">Tháng sau</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <select
            aria-label="Chọn tháng"
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-800 hover:border-slate-300 transition-colors"
          >
            {Array.from({ length: 12 }, (_, idx) => (
              <option key={idx + 1} value={idx + 1}>
                Tháng {idx + 1}
              </option>
            ))}
          </select>

          <input
            type="number"
            aria-label="Nhập năm"
            min={1900}
            max={2100}
            value={yearInput}
            onChange={(e) => handleYearApply(e.target.value)}
            className="w-24 bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-800 tabular-nums hover:border-slate-300 transition-colors"
          />
        </div>
      </div>

      {/* Main Split: 7-col Calendar Grid + Right Detail Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-6 items-start">
        {/* Calendar Grid Card */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {/* Weekday Headers */}
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/80">
            {SHORT_WEEKDAYS.map((dayName, idx) => (
              <div
                key={dayName}
                className={`py-3 text-center text-xs sm:text-sm font-semibold ${
                  idx === 6
                    ? 'text-[#C1272D]'
                    : idx === 5
                    ? 'text-slate-700'
                    : 'text-slate-600'
                }`}
              >
                <span className="hidden md:inline">{VN_WEEKDAYS[idx]}</span>
                <span className="md:hidden">{dayName}</span>
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7">
            {calendarCells.map((cell, idx) => {
              const isToday = cell.key === todayKey;
              const isSelected = cell.key === selectedKey;
              const isSunday = cell.weekdayIdx === 6;
              const isSaturday = cell.weekdayIdx === 5;
              const isFirstLunar = cell.lunar.lunarDay === 1;
              const isFullMoon = cell.lunar.lunarDay === 15;
              const hasHoliday = Boolean(cell.lunar.holidayName);
              const dayTasks = tasksByDate.get(cell.key) || [];
              const dayDocs = docsByDate.get(cell.key) || [];

              return (
                <button
                  key={`${cell.key}-${idx}`}
                  type="button"
                  onClick={() => {
                    setSelectedDate({ day: cell.day, month: cell.month, year: cell.year });
                    if (!cell.inCurrentMonth) {
                      setViewMonth(cell.month);
                      setViewYear(cell.year);
                      setYearInput(String(cell.year));
                    }
                    setSolarLookupInput(
                      `${String(cell.day).padStart(2, '0')}/${String(cell.month).padStart(2, '0')}/${cell.year}`
                    );
                  }}
                  className={`relative min-h-[76px] sm:min-h-[96px] p-1.5 sm:p-2.5 text-left border-b border-r border-slate-100 transition-colors flex flex-col justify-between group ${
                    cell.inCurrentMonth ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/50 text-slate-400 hover:bg-slate-100/70'
                  } ${
                    isToday ? 'bg-red-50/70 ring-2 ring-inset ring-[#C1272D]' : isSelected ? 'bg-slate-100/90 ring-2 ring-inset ring-slate-700' : ''
                  }`}
                >
                  {/* Top row: Solar Day + markers */}
                  <div className="flex items-start justify-between gap-1 w-full">
                    <span
                      className={`text-base sm:text-xl font-bold tabular-nums leading-none ${
                        !cell.inCurrentMonth
                          ? 'text-slate-400'
                          : isToday || isSunday || hasHoliday
                          ? 'text-[#C1272D]'
                          : isSaturday
                          ? 'text-slate-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {cell.day}
                    </span>
                    <div className="flex items-center gap-1">
                      {isToday && (
                        <span className="hidden sm:inline text-[10px] font-bold text-[#C1272D] whitespace-nowrap">
                          Hôm nay
                        </span>
                      )}
                      {isFullMoon && cell.inCurrentMonth && (
                        <span
                          className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                          title="Ngày Rằm (15 Âm lịch)"
                        />
                      )}
                    </div>
                  </div>

                  {/* Middle: subtle holiday indicator on desktop */}
                  {hasHoliday && cell.inCurrentMonth && (
                    <div className="hidden sm:block text-[10px] font-medium text-[#C1272D] truncate leading-tight mt-0.5">
                      {cell.lunar.holidayName?.split(' • ')[0]}
                    </div>
                  )}

                  {/* Bottom row: task/doc indicators + Lunar day */}
                  <div className="flex items-end justify-between gap-1 w-full mt-auto pt-1">
                    <div className="flex items-center gap-1">
                      {dayTasks.length > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 tabular-nums"
                          title={`${dayTasks.length} công việc đến hạn`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                          <span className="hidden sm:inline">{dayTasks.length}</span>
                        </span>
                      )}
                      {dayDocs.length > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700 tabular-nums"
                          title={`${dayDocs.length} văn bản`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                          <span className="hidden sm:inline">{dayDocs.length}</span>
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[11px] sm:text-xs tabular-nums leading-none ${
                        isFirstLunar
                          ? 'font-bold text-[#C1272D]'
                          : isFullMoon
                          ? 'font-semibold text-amber-700'
                          : cell.inCurrentMonth
                          ? 'text-slate-500'
                          : 'text-slate-400'
                      }`}
                    >
                      {isFirstLunar
                        ? `${cell.lunar.lunarDay}/${cell.lunar.lunarMonth}${cell.lunar.isLeapMonth ? '(N)' : ''}`
                        : cell.lunar.lunarDay}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Compact Legend */}
          <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm border-2 border-[#C1272D] bg-red-50" />
              Hôm nay
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-bold text-[#C1272D]">1/T</span>
              Mùng 1 đầu tháng Âm
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Ngày Rằm (15) / Hạn việc
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-600" />
              Văn bản phát hành / tiếp nhận
            </span>
          </div>
        </div>

        {/* Right Detail Panel */}
        <aside className="space-y-4">
          {/* Selected Date Card */}
          <AnimatePresence mode="wait">
            <motion.div
              key={selectedKey}
              initial={{ opacity: 0.6, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0.6, y: -4 }}
              transition={{ duration: 0.16 }}
              className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
            >
              <div className="bg-[#C1272D] text-white px-5 py-4 text-center">
                <p className="text-xs font-medium text-red-100 uppercase tracking-wider">
                  Tháng {selectedDate.month} năm {selectedDate.year}
                </p>
                <div className="text-5xl font-extrabold tabular-nums my-1 leading-none">
                  {selectedDate.day}
                </div>
                <p className="text-sm font-semibold">{selectedWeekday}</p>
              </div>

              <div className="p-5 space-y-4">
                <div className="text-center pb-4 border-b border-slate-100">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 mb-1">
                    <Moon className="w-3.5 h-3.5" />
                    Âm lịch Việt Nam (UTC+7)
                  </div>
                  <p className="text-lg font-bold text-slate-900 tabular-nums">
                    Ngày {selectedLunar.lunarDay} tháng {selectedLunar.lunarMonth}
                    {selectedLunar.isLeapMonth ? ' (Nhuận)' : ''} năm {selectedLunar.canChiYear}
                  </p>
                </div>

                {/* Can Chi grid */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="py-2.5 px-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-500">Ngày</div>
                    <div className="text-xs font-bold text-slate-900 mt-0.5">{selectedLunar.canChiDay}</div>
                  </div>
                  <div className="py-2.5 px-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-500">Tháng</div>
                    <div className="text-xs font-bold text-slate-900 mt-0.5">{selectedLunar.canChiMonth}</div>
                  </div>
                  <div className="py-2.5 px-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-500">Năm</div>
                    <div className="text-xs font-bold text-slate-900 mt-0.5">{selectedLunar.canChiYear}</div>
                  </div>
                </div>

                {selectedLunar.holidayName && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5">
                    <Sparkles className="w-4 h-4 text-[#C1272D] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-semibold text-[#C1272D]">Ngày lễ / Sự kiện</p>
                      <p className="text-sm font-medium text-red-900 mt-0.5">
                        {selectedLunar.holidayName}
                      </p>
                    </div>
                  </div>
                )}

                {/* Linked Tasks on this date */}
                <div className="pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-semibold text-slate-700">
                      Công việc đến hạn ({selectedTasks.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => onNavigate('tasks')}
                      className="text-xs font-semibold text-[#C1272D] hover:underline"
                    >
                      Mở Task Pro
                    </button>
                  </div>
                  {selectedTasks.length === 0 ? (
                    <p className="text-xs text-slate-400">Không có công việc nào đến hạn trong ngày này.</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedTasks.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onNavigate('tasks')}
                          className="w-full text-left p-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200/80 transition-colors"
                        >
                          <p
                            className={`text-xs font-semibold truncate ${
                              t.status === 'completed' ? 'line-through text-slate-400' : 'text-slate-800'
                            }`}
                          >
                            {t.title}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {t.status === 'completed'
                              ? 'Đã hoàn thành'
                              : t.status === 'in_progress'
                              ? 'Đang thực hiện'
                              : 'Chưa thực hiện'}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Linked Official Docs on this date */}
                {selectedDocs.length > 0 && (
                  <div className="pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-semibold text-slate-700">
                        Văn bản trong ngày ({selectedDocs.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => onNavigate('documents')}
                        className="text-xs font-semibold text-blue-700 hover:underline"
                      >
                        Xem văn bản
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {selectedDocs.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => onNavigate('documents')}
                          className="w-full text-left p-2 rounded-lg bg-blue-50/60 hover:bg-blue-50 border border-blue-200/70 transition-colors"
                        >
                          <p className="text-xs font-semibold text-blue-900 truncate">
                            {d.docNumber} · {d.documentType === 'đến' ? 'Văn bản Đến' : 'Văn bản Đi'}
                          </p>
                          <p className="text-[11px] text-slate-600 truncate mt-0.5">{d.summary}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Solar <-> Lunar Converter */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-[#C1272D]" />
                Chuyển đổi Dương ↔ Âm
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setConverterMode('solar_to_lunar');
                  setLookupError(null);
                  setLookupNotice(null);
                }}
                className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 ${
                  converterMode === 'solar_to_lunar'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sun className="w-3.5 h-3.5 text-amber-500" />
                Dương → Âm
              </button>
              <button
                type="button"
                onClick={() => {
                  setConverterMode('lunar_to_solar');
                  setLookupError(null);
                  setLookupNotice(null);
                }}
                className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 ${
                  converterMode === 'lunar_to_solar'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Moon className="w-3.5 h-3.5 text-[#C1272D]" />
                Âm → Dương
              </button>
            </div>

            {converterMode === 'solar_to_lunar' ? (
              <form onSubmit={handleSolarLookup} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nhập ngày Dương lịch (DD/MM/YYYY)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={solarLookupInput}
                      onChange={(e) => setSolarLookupInput(e.target.value)}
                      placeholder="VD: 20/11/2026"
                      className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm tabular-nums text-slate-900"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-2 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold transition-colors shrink-0 inline-flex items-center gap-1"
                    >
                      <Search className="w-4 h-4" />
                      Tra cứu
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <form onSubmit={handleLunarLookup} className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Ngày Âm</label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={lunarDayInput}
                      onChange={(e) => setLunarDayInput(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Tháng Âm</label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={lunarMonthInput}
                      onChange={(e) => setLunarMonthInput(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Năm Âm</label>
                    <input
                      type="number"
                      min={1900}
                      max={2100}
                      value={lunarYearInput}
                      onChange={(e) => setLunarYearInput(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-sm tabular-nums"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={lunarLeapInput}
                    onChange={(e) => setLunarLeapInput(e.target.checked)}
                    className="rounded border-slate-300 text-[#C1272D] focus:ring-[#C1272D]"
                  />
                  Tháng nhuận
                  {activeLunarYearLeap > 0 ? (
                    <span className="text-amber-700 font-medium">
                      (Năm {lunarYearInput} nhuận tháng {activeLunarYearLeap})
                    </span>
                  ) : (
                    <span className="text-slate-400">(Năm {lunarYearInput} không nhuận)</span>
                  )}
                </label>
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-1.5"
                >
                  <Search className="w-4 h-4" />
                  Đổi sang Dương lịch
                </button>
              </form>
            )}

            {lookupError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {lookupError}
              </p>
            )}
            {lookupNotice && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-medium">
                {lookupNotice}
              </p>
            )}
          </div>
        </aside>
      </div>

      {/* Quick Shortcut Cards to the other 3 modules */}
      <section aria-label="Truy cập nhanh các phân hệ" className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <button
          type="button"
          onClick={() => onNavigate('calendar_khmer')}
          className="group bg-white border border-slate-200 hover:border-amber-400 rounded-2xl p-5 text-left transition-all flex items-start justify-between gap-4"
        >
          <div>
            <div className="inline-flex items-center gap-2 text-amber-700 font-semibold text-xs mb-1.5">
              <CalendarIcon className="w-4 h-4" />
              Phân hệ 2
            </div>
            <h3 className="text-base font-bold text-slate-900 group-hover:text-amber-700 transition-colors">
              Lịch Khmer (Chankitek)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Tra cứu Kaeut/Roch, năm Phật lịch B.E., ngày Thngai Sil và lễ hội truyền thống.
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="group bg-white border border-slate-200 hover:border-[#C1272D] rounded-2xl p-5 text-left transition-all flex items-start justify-between gap-4"
        >
          <div>
            <div className="inline-flex items-center gap-2 text-[#C1272D] font-semibold text-xs mb-1.5">
              <CheckSquare className="w-4 h-4" />
              Phân hệ 3 · {pendingTasksCount} việc chưa xong
            </div>
            <h3 className="text-base font-bold text-slate-900 group-hover:text-[#C1272D] transition-colors">
              Quản lý công việc (Task Pro)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Theo dõi hạn xử lý, đính kèm Drive, đồng bộ Google Lịch và xuất báo cáo Word.
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#C1272D] group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('documents')}
          className="group bg-white border border-slate-200 hover:border-blue-600 rounded-2xl p-5 text-left transition-all flex items-start justify-between gap-4"
        >
          <div>
            <div className="inline-flex items-center gap-2 text-blue-700 font-semibold text-xs mb-1.5">
              <FileText className="w-4 h-4" />
              Phân hệ 4 · {documents.length} văn bản
            </div>
            <h3 className="text-base font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
              Quản lý văn bản đi &amp; đến
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Lưu trữ phân loại theo năm trên Google Drive, xem chỉ đọc và xuất thống kê Word.
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
        </button>
      </section>
    </div>
  );
};
