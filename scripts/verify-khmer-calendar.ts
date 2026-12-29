import {
  convertSolarToKhmerLunar,
  formatKhmerShortDay,
  formatKhmerShortDayVi,
} from '../src/utils/khmerLunar.ts';

interface CheckCase {
  date: string; // YYYY-MM-DD
  day: number;
  moonPhase: 'កើត' | 'រោច';
  monthKh: string;
  monthVi: string;
  isThngaiSil?: boolean;
  label: string;
}

const CASES: CheckCase[] = [
  {
    date: '2026-12-29',
    day: 5,
    moonPhase: 'រោច',
    monthKh: 'មិគសិរ',
    monthVi: 'Meakaseir',
    isThngaiSil: false,
    label: 'Thứ 3, 29/12/2026 → 5 Roch (៥ រោច) Meakaseir',
  },
  {
    date: '2026-12-24',
    day: 15,
    moonPhase: 'កើត',
    monthKh: 'មិគសិរ',
    monthVi: 'Meakaseir',
    isThngaiSil: true,
    label: 'Thứ 5, 24/12/2026 → 15 Kaeut (១៥ កើត) Meakaseir (Thngai Sil)',
  },
  {
    date: '2026-12-25',
    day: 1,
    moonPhase: 'រោច',
    monthKh: 'មិគសិរ',
    monthVi: 'Meakaseir',
    isThngaiSil: false,
    label: 'Thứ 6, 25/12/2026 → 1 Roch (១ រោច) Meakaseir',
  },
  {
    date: '2026-12-10',
    day: 1,
    moonPhase: 'កើត',
    monthKh: 'មិគសិរ',
    monthVi: 'Meakaseir',
    isThngaiSil: false,
    label: 'Thứ 5, 10/12/2026 → 1 Kaeut (១ កើត) Meakaseir',
  },
  {
    date: '2026-12-17',
    day: 8,
    moonPhase: 'កើត',
    monthKh: 'មិគសិរ',
    monthVi: 'Meakaseir',
    isThngaiSil: true,
    label: 'Thứ 5, 17/12/2026 → 8 Kaeut (៨ កើត) Meakaseir (Thngai Sil)',
  },
];

let failed = 0;

console.log('=== KIỂM CHỨNG LỊCH KHMER CHANKITEK (MY WORK) ===\n');

for (const c of CASES) {
  const [yy, mm, dd] = c.date.split('-').map(Number);
  const actual = convertSolarToKhmerLunar(dd, mm, yy);

  const ok =
    actual.khmerDayNumber === c.day &&
    actual.moonPhase === c.moonPhase &&
    actual.khmerMonthKh === c.monthKh &&
    actual.khmerMonthVi === c.monthVi &&
    (c.isThngaiSil === undefined || actual.isThngaiSil === c.isThngaiSil);

  if (ok) {
    console.log(
      `[PASS] ${c.date} -> ${formatKhmerShortDayVi(actual)} (${formatKhmerShortDay(actual)}) tháng ${actual.khmerMonthVi} (${actual.khmerMonthKh}) | Thngai Sil: ${actual.isThngaiSil} | B.E. ${actual.buddhistYear}`
    );
  } else {
    failed++;
    console.error(`[FAIL] ${c.label}`);
    console.error('       Nhận được:', JSON.stringify(actual));
  }
}

console.log('\n================================================');
if (failed > 0) {
  console.error(`THẤT BẠI: ${failed}/${CASES.length} mốc kiểm chứng Lịch Khmer không khớp!`);
  process.exit(1);
}
console.log(`PASS 100%: Toàn bộ ${CASES.length}/${CASES.length} mốc Lịch Khmer đều chính xác tuyệt đối!`);
