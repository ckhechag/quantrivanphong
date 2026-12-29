import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Globe } from 'lucide-react';
import {
  convertSolarToKhmerLunar,
  getKhmerReferenceUrl,
  toKhmerDigits,
} from '../utils/khmerLunar';
import { getVietnamDateParts } from '../utils/dateUtils';

export const KhmerCalendar: React.FC = () => {
  const today = useMemo(() => getVietnamDateParts(), []);

  const [viewMonth, setViewMonth] = useState(today.month);
  const [viewYear, setViewYear] = useState(today.year);
  const [yearInput, setYearInput] = useState(String(today.year));

  const refUrl = getKhmerReferenceUrl(viewYear, viewMonth);

  const monthSummary = useMemo(() => {
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const seen = new Set<string>();
    const spannedMonths: Array<{ kh: string; vi: string }> = [];
    let buddhistYear = viewYear + 543;

    for (let d = 1; d <= daysInMonth; d++) {
      const k = convertSolarToKhmerLunar(d, viewMonth, viewYear);
      if (d === 15) buddhistYear = k.buddhistYear;
      if (!seen.has(k.khmerMonthKh)) {
        seen.add(k.khmerMonthKh);
        spannedMonths.push({ kh: k.khmerMonthKh, vi: k.khmerMonthVi });
      }
    }
    return { spannedMonths, buddhistYear };
  }, [viewMonth, viewYear]);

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
  };

  const handleYearApply = (raw: string) => {
    setYearInput(raw);
    const num = Number(raw);
    if (Number.isInteger(num) && num >= 1900 && num <= 2100) {
      setViewYear(num);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Month/Year Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-700 uppercase tracking-wider mb-1 font-khmer">
            ប្រតិទិនចន្ទគតិខ្មែរ · Lịch Âm - Dương Khmer (Chankitek)
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Tháng {viewMonth}, năm {viewYear}{' '}
            <span className="text-base sm:text-lg font-semibold text-amber-700 font-khmer">
              (ព.ស. {toKhmerDigits(monthSummary.buddhistYear)} / B.E. {monthSummary.buddhistYear})
            </span>
          </h1>
          <p className="text-sm text-slate-500 mt-1 font-khmer">
            Tháng Khmer:{' '}
            <span className="font-semibold text-slate-700">
              {monthSummary.spannedMonths.map((m) => `${m.kh} (${m.vi})`).join(' – ')}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-1">
            <button
              type="button"
              onClick={goToPrevMonth}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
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
            >
              <span className="hidden sm:inline">Tháng sau</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <select
            aria-label="Chọn tháng"
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-800"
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
            className="w-24 bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-800 tabular-nums"
          />
        </div>
      </div>

      {/* Direct Online Reference Frame */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-medium truncate">
            <Globe className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span className="truncate">{refUrl}</span>
          </span>
          <a
            href={refUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#C1272D] hover:underline whitespace-nowrap shrink-0"
          >
            Mở trong tab mới
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="relative h-[740px] bg-slate-100">
          <iframe
            key={refUrl}
            title="Khmer Lunar Calendar Online"
            src={refUrl}
            className="w-full h-full border-0 relative z-10 bg-white"
            sandbox="allow-scripts allow-same-origin allow-forms"
          />
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-0">
            <Globe className="w-10 h-10 text-amber-600 mb-3" />
            <p className="text-sm font-semibold text-slate-800">
              Nếu trang nguồn chặn hiển thị bên trong khung nhúng
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              Một số trình duyệt hoặc chính sách bảo mật từ trang nguồn có thể chặn iframe. Nhấn nút bên dưới để mở trực tiếp trên tab mới.
            </p>
            <a
              href={refUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C1272D] text-white text-xs font-semibold hover:bg-[#A02025] transition-colors"
            >
              Mở khmer-lunar-calendar.com
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
