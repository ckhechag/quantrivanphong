import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { FileDown, Award, CheckCircle2, Clock, AlertTriangle, RotateCcw } from 'lucide-react';
import {
  KpiAccount,
  KpiAssignment,
  KpiPeriodMode,
} from '../../types/kpi';
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  computePeriodStats,
  computeSchoolRanking,
  filterAssignmentsByPeriod,
} from '../../services/kpiService';
import { getVietnamDateParts, safeFormatDate } from '../../utils/dateUtils';

const ROMAN_Q: Record<number, string> = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' };

interface KpiAnalyticsPanelProps {
  mode: 'admin' | 'user';
  currentAccount: Pick<KpiAccount, 'fullName' | 'email' | 'position' | 'department'>;
  allAccounts: KpiAccount[];
  assignments: KpiAssignment[];
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const KpiAnalyticsPanel: React.FC<KpiAnalyticsPanelProps> = ({
  mode,
  currentAccount,
  allAccounts,
  assignments,
  onNotify,
}) => {
  const now = useMemo(() => getVietnamDateParts(), []);
  const [periodMode, setPeriodMode] = useState<KpiPeriodMode>('month');
  const [selectedYear, setSelectedYear] = useState<number>(now.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(now.month);
  const [selectedQuarter, setSelectedQuarter] = useState<1 | 2 | 3 | 4>(
    (Math.floor((now.month - 1) / 3) + 1) as 1 | 2 | 3 | 4
  );
  const [isExporting, setIsExporting] = useState(false);

  const periodAssignments = useMemo(
    () => filterAssignmentsByPeriod(assignments, periodMode, selectedYear, selectedMonth, selectedQuarter),
    [assignments, periodMode, selectedYear, selectedMonth, selectedQuarter]
  );

  const stats = useMemo(() => computePeriodStats(periodAssignments), [periodAssignments]);

  const rankingRows = useMemo(
    () =>
      mode === 'admin'
        ? computeSchoolRanking(allAccounts, assignments, periodMode, selectedYear, selectedMonth, selectedQuarter)
        : [],
    [mode, allAccounts, assignments, periodMode, selectedYear, selectedMonth, selectedQuarter]
  );

  const statusChartData = useMemo(
    () =>
      [
        { name: 'Chờ tiếp nhận', value: stats.assigned, color: '#94A3B8' },
        { name: 'Đang thực hiện', value: stats.accepted, color: '#2563EB' },
        { name: 'Chờ duyệt', value: stats.submitted, color: '#D97706' },
        { name: 'Bị từ chối', value: stats.rejected, color: '#C1272D' },
        { name: 'Đã chấp nhận', value: stats.approved, color: '#059669' },
      ].filter((d) => d.value > 0),
    [stats]
  );

  const monthlyBarData = useMemo(() => {
    const months =
      periodMode === 'quarter'
        ? [
            (selectedQuarter - 1) * 3 + 1,
            (selectedQuarter - 1) * 3 + 2,
            (selectedQuarter - 1) * 3 + 3,
          ]
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    return months.map((m) => {
      const mList = assignments.filter((a) => a.periodYear === selectedYear && a.periodMonth === m);
      const mStats = computePeriodStats(mList);
      return {
        label: `T${m}`,
        diem: mStats.approved > 0 ? mStats.averageScore : 0,
        soViec: mStats.total,
      };
    });
  }, [assignments, periodMode, selectedQuarter, selectedYear]);

  const periodText =
    periodMode === 'month'
      ? `Tháng ${selectedMonth}/${selectedYear}`
      : `Quý ${ROMAN_Q[selectedQuarter]}/${selectedYear}`;

  const yearOptions = useMemo(() => {
    const set = new Set<number>([now.year - 1, now.year, now.year + 1]);
    assignments.forEach((a) => {
      if (a.periodYear) set.add(a.periodYear);
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [assignments, now.year]);

  const handleExportWord = async () => {
    setIsExporting(true);
    try {
      const { exportKpiSchoolSummaryDocx, exportKpiUserReportDocx } = await import(
        '../../utils/wordExport'
      );
      if (mode === 'admin') {
        await exportKpiSchoolSummaryDocx({
          rows: rankingRows,
          mode: periodMode,
          month: selectedMonth,
          quarter: selectedQuarter,
          year: selectedYear,
          adminName: currentAccount.fullName,
        });
        onNotify(`Đã xuất báo cáo tổng hợp KPI toàn trường (${periodText}).`, 'success');
      } else {
        await exportKpiUserReportDocx({
          account: currentAccount,
          assignments: periodAssignments,
          stats,
          mode: periodMode,
          month: selectedMonth,
          quarter: selectedQuarter,
          year: selectedYear,
        });
        onNotify(`Đã xuất Báo cáo đánh giá KPI cá nhân (${periodText}).`, 'success');
      }
    } catch (err) {
      console.error('Lỗi xuất Word KPI:', err);
      onNotify('Không thể xuất file Word lúc này.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Period Control Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {/* Segmented Mode Switcher */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setPeriodMode('month')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                periodMode === 'month'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Xem theo Tháng
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('quarter')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                periodMode === 'quarter'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Xem theo Quý
            </button>
          </div>

          {periodMode === 'month' ? (
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              aria-label="Chọn tháng"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800"
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>
                  Tháng {m}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={selectedQuarter}
              onChange={(e) => setSelectedQuarter(Number(e.target.value) as 1 | 2 | 3 | 4)}
              aria-label="Chọn quý"
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800"
            >
              <option value={1}>Quý I (Tháng 1–3)</option>
              <option value={2}>Quý II (Tháng 4–6)</option>
              <option value={3}>Quý III (Tháng 7–9)</option>
              <option value={4}>Quý IV (Tháng 10–12)</option>
            </select>
          )}

          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            aria-label="Chọn năm"
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 tabular-nums"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                Năm {y}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => void handleExportWord()}
          disabled={isExporting}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-xs font-bold text-white transition-colors whitespace-nowrap shrink-0"
        >
          <FileDown className="w-4 h-4" />
          <span>
            {isExporting
              ? 'Đang tạo file Word...'
              : mode === 'admin'
              ? `Xuất Word KPI toàn trường (${periodText})`
              : `Xuất Báo cáo KPI (${periodText})`}
          </span>
        </button>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Tổng việc trong kỳ</p>
          <p className="text-3xl font-extrabold text-slate-900 font-mono tabular-nums mt-1.5">
            {stats.total}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {stats.approved} đã chấp nhận
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Hoàn thành đúng hạn
          </p>
          <p className="text-3xl font-extrabold text-emerald-700 font-mono tabular-nums mt-1.5">
            {stats.onTime}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Trễ hạn: {stats.late}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <RotateCcw className="w-3.5 h-3.5 text-[#C1272D]" />
            Lượt bị từ chối
          </p>
          <p className="text-3xl font-extrabold text-slate-900 font-mono tabular-nums mt-1.5">
            {stats.totalRejections}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Chờ duyệt: {stats.submitted}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-[#C1272D]" />
            Điểm KPI trung bình
          </p>
          <p className="text-3xl font-extrabold text-[#C1272D] font-mono tabular-nums mt-1.5">
            {stats.approved > 0 ? stats.averageScore.toFixed(1) : '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1">Thang điểm 100 (có trọng số)</p>
        </div>

        <div className="col-span-2 lg:col-span-1 bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
          <p className="text-xs font-medium text-slate-500">Xếp loại {periodText}</p>
          <div className="mt-2">
            {stats.approved > 0 ? (
              <>
                <p className={`text-sm font-bold leading-snug ${stats.classification.textClass}`}>
                  {stats.classification.label}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Dựa trên {stats.approved} đầu việc đã duyệt
                </p>
              </>
            ) : (
              <p className="text-sm font-semibold text-slate-400">
                Chưa có đầu việc được duyệt
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <h3 className="text-sm font-bold text-slate-900">
            Tỷ lệ trạng thái công việc ({periodText})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Phân bổ các đầu việc theo tiến trình thực hiện và phê duyệt
          </p>
          {statusChartData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
              Chưa có dữ liệu công việc trong {periodText}.
            </div>
          ) : (
            <div className="h-60 flex flex-col sm:flex-row items-center gap-4">
              <div className="w-full sm:w-1/2 h-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statusChartData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={2}
                    >
                      {statusChartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown) => [`${String(val)} việc`, 'Số lượng']}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full sm:w-1/2 space-y-2 text-xs">
                {statusChartData.map((d) => (
                  <div key={d.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-slate-700">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: d.color }}
                      />
                      <span>{d.name}</span>
                    </span>
                    <span className="font-bold font-mono tabular-nums text-slate-900">
                      {d.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <h3 className="text-sm font-bold text-slate-900">
            {periodMode === 'quarter'
              ? `Điểm KPI các tháng trong Quý ${ROMAN_Q[selectedQuarter]}/${selectedYear}`
              : `Biểu đồ điểm KPI các tháng năm ${selectedYear}`}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Điểm trung bình có trọng số (Cao: 1.5 · Trung bình: 1.0 · Thấp: 0.8)
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyBarData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    name === 'diem' ? `${Number(value).toFixed(1)} điểm` : `${String(value)} việc`,
                    name === 'diem' ? 'Điểm KPI TB' : 'Số việc',
                  ]}
                />
                <Bar dataKey="diem" fill="#C1272D" radius={[6, 6, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Formula Reference Line */}
      <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 text-xs text-slate-600 flex flex-col md:flex-row md:items-center justify-between gap-2">
        <span>
          <strong className="text-slate-800">Công thức tính điểm:</strong> Điểm KPI = Tổng (Điểm đầu việc × Trọng số ưu tiên) / Tổng trọng số. Trọng số: Cao = 1.5 · Trung bình = 1.0 · Thấp = 0.8.
        </span>
        <span className="shrink-0 tabular-nums text-slate-700">
          ≥90 Xuất sắc · 75–89 Tốt · 50–74 Hoàn thành · &lt;50 Chưa đạt
        </span>
      </div>

      {/* Admin School-Wide Ranking Table OR User Detail Table */}
      {mode === 'admin' ? (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Bảng xếp hạng KPI cán bộ / giáo viên ({periodText})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tự động sắp xếp theo điểm KPI trung bình có trọng số từ cao đến thấp
              </p>
            </div>
          </div>
          {rankingRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Chưa có tài khoản User nào trong danh sách nhân sự.
            </div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[780px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4 text-center w-14">Hạng</th>
                    <th className="py-3 px-4">Họ và tên</th>
                    <th className="py-3 px-4">Chức vụ / Tổ CM</th>
                    <th className="py-3 px-4 text-center">Tổng việc</th>
                    <th className="py-3 px-4 text-center">Đã duyệt</th>
                    <th className="py-3 px-4 text-center">Đúng hạn</th>
                    <th className="py-3 px-4 text-center">Trễ hạn</th>
                    <th className="py-3 px-4 text-center">Điểm KPI TB</th>
                    <th className="py-3 px-4">Xếp loại</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {rankingRows.map((row, idx) => (
                    <tr key={row.account.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 text-center font-mono font-bold tabular-nums text-slate-700">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{row.account.fullName}</p>
                        <p className="text-[11px] text-slate-500">{row.account.email}</p>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {row.account.position || '—'}
                        {row.account.department ? ` · ${row.account.department}` : ''}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums font-semibold text-slate-800">
                        {row.stats.total}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums font-semibold text-emerald-700">
                        {row.stats.approved}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700">
                        {row.stats.onTime}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-amber-700">
                        {row.stats.late}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums font-extrabold text-[#C1272D] text-sm">
                        {row.stats.approved > 0 ? row.stats.averageScore.toFixed(1) : '—'}
                      </td>
                      <td className="py-3 px-4">
                        {row.stats.approved > 0 ? (
                          <span className={`font-semibold ${row.stats.classification.textClass}`}>
                            {row.stats.classification.label}
                          </span>
                        ) : (
                          <span className="text-slate-400">Chưa có dữ liệu</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">
              Chi tiết đầu việc trong {periodText}
            </h3>
          </div>
          {periodAssignments.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Không có công việc được giao trong {periodText}.
            </div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[740px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4 text-center w-12">STT</th>
                    <th className="py-3 px-4">Tên công việc</th>
                    <th className="py-3 px-4 text-center">Ưu tiên</th>
                    <th className="py-3 px-4 text-center">Thời hạn</th>
                    <th className="py-3 px-4 text-center">Trạng thái</th>
                    <th className="py-3 px-4 text-center">Điểm KPI</th>
                    <th className="py-3 px-4">Nhận xét Hiệu trưởng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {periodAssignments.map((a, idx) => (
                    <tr key={a.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{a.title}</td>
                      <td className="py-3 px-4 text-center text-slate-700">
                        {PRIORITY_LABELS[a.priority]}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600">
                        {safeFormatDate(a.startDate)} – {safeFormatDate(a.dueDate)}
                      </td>
                      <td className="py-3 px-4 text-center font-semibold">
                        {a.status === 'approved' ? (
                          <span className="text-emerald-700 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {STATUS_LABELS[a.status]}
                          </span>
                        ) : a.status === 'rejected' ? (
                          <span className="text-red-700 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" /> {STATUS_LABELS[a.status]}
                          </span>
                        ) : (
                          <span className="text-slate-600 inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" /> {STATUS_LABELS[a.status]}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums font-extrabold text-[#C1272D]">
                        {typeof a.latestReview?.kpiScore === 'number'
                          ? `${a.latestReview.kpiScore}`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                        {a.latestReview?.decision === 'approved'
                          ? a.latestReview.adminNote || 'Đã đạt yêu cầu.'
                          : a.latestReview?.decision === 'rejected'
                          ? a.latestReview.rejectionReason
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
