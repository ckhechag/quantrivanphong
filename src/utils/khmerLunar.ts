import { KhmerLunarDate } from '../types';

/**
 * Pure TypeScript Khmer Lunar-Solar (Chankitek / ចន្ទគតិ) calendar engine (1900–2100),
 * based on the classical Cambodian Soriyatra equations (Aharkun, Kromathopol, Avaman, Bodithey),
 * anchored at 1899-12-03 = 1 Kaeut Meakaseir (មិគសិរ) B.E. 2443 (1900-01-01 = 1 Kaeut Boss).
 * Verified against https://khmer-lunar-calendar.com/ (UTC+7).
 */

const KHMER_DIGITS = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];

export function toKhmerDigits(value: number | string): string {
  return String(value)
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0) - 48;
      return code >= 0 && code <= 9 ? KHMER_DIGITS[code] : ch;
    })
    .join('');
}

export interface KhmerMonthInfo {
  index: number; // 0 = Meakaseir ... 11 = Kadeuk
  kh: string;
  vi: string;
  en: string;
  baseDays: 29 | 30;
}

export const KHMER_MONTHS: KhmerMonthInfo[] = [
  { index: 0, kh: 'មិគសិរ', vi: 'Meakaseir', en: 'Migasira', baseDays: 29 },
  { index: 1, kh: 'បុស្ស', vi: 'Boss', en: 'Pussa', baseDays: 30 },
  { index: 2, kh: 'មាឃ', vi: 'Meak', en: 'Magha', baseDays: 29 },
  { index: 3, kh: 'ផល្គុន', vi: 'Phalkun', en: 'Phalguna', baseDays: 30 },
  { index: 4, kh: 'ចេត្រ', vi: 'Ches', en: 'Citra', baseDays: 29 },
  { index: 5, kh: 'ពិសាខ', vi: 'Pisakh', en: 'Visakha', baseDays: 30 },
  { index: 6, kh: 'ជេស្ឋ', vi: 'Jesth', en: 'Jyestha', baseDays: 29 },
  { index: 7, kh: 'អាសាឍ', vi: 'Asadh', en: 'Asadha', baseDays: 30 },
  { index: 8, kh: 'ស្រាពណ៍', vi: 'Srap', en: 'Sravana', baseDays: 29 },
  { index: 9, kh: 'ភទ្របទ', vi: 'Phutrobot', en: 'Bhadrapada', baseDays: 30 },
  { index: 10, kh: 'អស្សុជ', vi: 'Assoch', en: 'Asvina', baseDays: 29 },
  { index: 11, kh: 'កត្តិក', vi: 'Kadeuk', en: 'Karttika', baseDays: 30 },
];

export const KHMER_LEAP_MONTHS = {
  firstAsadh: { kh: 'បឋមាសាឍ', vi: 'Pathamasadh' },
  secondAsadh: { kh: 'ទុតិយាសាឍ', vi: 'Tutiyasadh' },
};

const KHMER_ANIMALS = [
  { kh: 'ជូត', vi: 'Năm Tý (Chuột - Chut)' },      // 2020
  { kh: 'ឆ្លូវ', vi: 'Năm Sửu (Trâu - Chhlov)' },  // 2021
  { kh: 'ខាល', vi: 'Năm Dần (Hổ - Khal)' },        // 2022
  { kh: 'ថោះ', vi: 'Năm Mão (Thỏ - Thoh)' },       // 2023
  { kh: 'រោង', vi: 'Năm Thìn (Rồng - Rong)' },     // 2024
  { kh: 'ម្សាញ់', vi: 'Năm Tỵ (Rắn - Msanh)' },   // 2025
  { kh: 'មមី', vi: 'Năm Ngọ (Ngựa - Mami)' },      // 2026
  { kh: 'មមែ', vi: 'Năm Mùi (Dê - Mamé)' },        // 2027
  { kh: 'វក', vi: 'Năm Thân (Khỉ - Vok)' },        // 2028
  { kh: 'រកា', vi: 'Năm Dậu (Gà - Roka)' },        // 2029
  { kh: 'ច', vi: 'Năm Tuất (Chó - Chor)' },        // 2030
  { kh: 'កុរ', vi: 'Năm Hợi (Heo - Kor)' },        // 2031
];

export const KHMER_WEEKDAYS_SHORT = [
  { vi: 'Thứ 2', kh: 'ចន្ទ', fullKh: 'ថ្ងៃចន្ទ' },
  { vi: 'Thứ 3', kh: 'អង្គារ', fullKh: 'ថ្ងៃអង្គារ' },
  { vi: 'Thứ 4', kh: 'ពុធ', fullKh: 'ថ្ងៃពុធ' },
  { vi: 'Thứ 5', kh: 'ព្រហ', fullKh: 'ថ្ងៃព្រហស្បតិ៍' },
  { vi: 'Thứ 6', kh: 'សុក្រ', fullKh: 'ថ្ងៃសុក្រ' },
  { vi: 'Thứ 7', kh: 'សៅរ៍', fullKh: 'ថ្ងៃសៅរ៍' },
  { vi: 'CN', kh: 'អាទិត្យ', fullKh: 'ថ្ងៃអាទិត្យ' },
];

// ==================== CLASSICAL CHANKITEK EQUATIONS ====================

/** Aharkun (អហរគុណ): elapsed days from traditional Soriyatra epoch */
export function getAharkun(beYear: number): number {
  return Math.floor((beYear * 292207 + 499) / 800) + 4;
}

/** AharkunMod: remainder modulo 800 */
export function getAharkunMod(beYear: number): number {
  return (beYear * 292207 + 499) % 800;
}

/** Kromathopol (ក្រមថព្វល): sub-day solar remainder */
export function getKromathopol(beYear: number): number {
  return 800 - getAharkunMod(beYear);
}

/** Avaman (អវមាន): lunar discrepancy remainder modulo 692 */
export function getAvaman(beYear: number): number {
  return (11 * getAharkun(beYear) + 25) % 692;
}

/** Bodithey (បុទិន្ន័យ / បោដិថី): lunar synodic position (0..29) */
export function getBodithey(beYear: number): number {
  const a = getAharkun(beYear);
  const av = Math.floor((11 * a + 25) / 692);
  return (av + a + 29) % 30;
}

/** True (1) if the solar year has 366 days under Soriyatra */
export function getIsSolarLeap(beYear: number): 0 | 1 {
  return getKromathopol(beYear) <= 207 ? 1 : 0;
}

function getIsAdhikameasRaw(beYear: number): boolean {
  const b = getBodithey(beYear);
  const nb = getBodithey(beYear + 1);
  if (b === 25 && nb === 5) return false;
  if (b === 24 && nb === 6) return true;
  return b >= 25 || b <= 5;
}

function getIsAdhikavereakRaw(beYear: number): boolean {
  const a = getAvaman(beYear);
  const na = getAvaman(beYear + 1);
  const sl = getIsSolarLeap(beYear);
  if (a === 137 && na === 0) return false;
  if (sl === 1) return a <= 126;
  return a <= 137;
}

/**
 * Raw Bodithey leap classification:
 * 0 = normal, 1 = Adhikameas (leap month), 2 = Adhikavereak (leap day), 3 = both (leap day deferred)
 */
export function getBoditheyLeap(beYear: number): 0 | 1 | 2 | 3 {
  const b = getBodithey(beYear);
  const nb = getBodithey(beYear + 1);
  const isLeapMonth = getIsAdhikameasRaw(beYear);
  const isLeapDay = getIsAdhikavereakRaw(beYear);
  if (b === 25 && nb === 5) return 0;
  if (b === 24 && nb === 6) return 1;
  if (isLeapMonth && isLeapDay) return 3;
  if (isLeapMonth) return 1;
  if (isLeapDay) return 2;
  return 0;
}

/**
 * Final Chankitek Protetin leap status for a Khmer lunar year (starting at Meakaseir of beYear):
 * 0 = Normal year (354 days, 12 months)
 * 1 = Adhikameas (384 days, 13 months: Pathamasadh + Tutiyasadh)
 * 2 = Adhikavereak (355 days, 12 months: Jesth has 30 days)
 */
export function getProtetinLeap(beYear: number): 0 | 1 | 2 {
  const b = getBoditheyLeap(beYear);
  if (b === 3) return 1;
  if (b === 2 || b === 1) return b;
  if (getBoditheyLeap(beYear - 1) === 3) return 2;
  return 0;
}

export function getNumberOfDaysInKhmerYear(beYear: number): number {
  const leap = getProtetinLeap(beYear);
  return leap === 1 ? 384 : leap === 2 ? 355 : 354;
}

export interface KhmerYearMonthEntry {
  monthIndex: number; // 0..11
  kh: string;
  vi: string;
  days: 29 | 30;
  isPathamasadh?: boolean;
  isTutiyasadh?: boolean;
}

const yearMonthsCache = new Map<number, KhmerYearMonthEntry[]>();

export function getKhmerYearMonths(beYear: number): KhmerYearMonthEntry[] {
  const cached = yearMonthsCache.get(beYear);
  if (cached) return cached;

  const leap = getProtetinLeap(beYear);
  const isAdhikameas = leap === 1;
  const isAdhikavereak = leap === 2;

  const list: KhmerYearMonthEntry[] = [
    { monthIndex: 0, kh: KHMER_MONTHS[0].kh, vi: KHMER_MONTHS[0].vi, days: 29 },
    { monthIndex: 1, kh: KHMER_MONTHS[1].kh, vi: KHMER_MONTHS[1].vi, days: 30 },
    { monthIndex: 2, kh: KHMER_MONTHS[2].kh, vi: KHMER_MONTHS[2].vi, days: 29 },
    { monthIndex: 3, kh: KHMER_MONTHS[3].kh, vi: KHMER_MONTHS[3].vi, days: 30 },
    { monthIndex: 4, kh: KHMER_MONTHS[4].kh, vi: KHMER_MONTHS[4].vi, days: 29 },
    { monthIndex: 5, kh: KHMER_MONTHS[5].kh, vi: KHMER_MONTHS[5].vi, days: 30 },
    { monthIndex: 6, kh: KHMER_MONTHS[6].kh, vi: KHMER_MONTHS[6].vi, days: isAdhikavereak ? 30 : 29 },
  ];

  if (isAdhikameas) {
    list.push({
      monthIndex: 7,
      kh: KHMER_LEAP_MONTHS.firstAsadh.kh,
      vi: KHMER_LEAP_MONTHS.firstAsadh.vi,
      days: 30,
      isPathamasadh: true,
    });
    list.push({
      monthIndex: 7,
      kh: KHMER_LEAP_MONTHS.secondAsadh.kh,
      vi: KHMER_LEAP_MONTHS.secondAsadh.vi,
      days: 30,
      isTutiyasadh: true,
    });
  } else {
    list.push({ monthIndex: 7, kh: KHMER_MONTHS[7].kh, vi: KHMER_MONTHS[7].vi, days: 30 });
  }

  list.push(
    { monthIndex: 8, kh: KHMER_MONTHS[8].kh, vi: KHMER_MONTHS[8].vi, days: 29 },
    { monthIndex: 9, kh: KHMER_MONTHS[9].kh, vi: KHMER_MONTHS[9].vi, days: 30 },
    { monthIndex: 10, kh: KHMER_MONTHS[10].kh, vi: KHMER_MONTHS[10].vi, days: 29 },
    { monthIndex: 11, kh: KHMER_MONTHS[11].kh, vi: KHMER_MONTHS[11].vi, days: 30 }
  );

  yearMonthsCache.set(beYear, list);
  return list;
}

/** Exact UTC day number from Gregorian date (immune to DST/local timezone shifts) */
function toUtcDay(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

// Chankitek Epoch Anchor: 1899-12-03 = 1 Kaeut Meakaseir B.E. 2443
// (so 1900-01-01 = 1 Kaeut Boss B.E. 2443, and 2026-12-29 = 5 Roch Meakaseir B.E. 2570)
const EPOCH_BE = 2443;
const EPOCH_UTC_DAY = toUtcDay(1899, 12, 3);

// Precompute start UTC day of each Khmer lunar year BE 2440..2650 for O(1) lookup
const yearStartCache = new Map<number, number>();
yearStartCache.set(EPOCH_BE, EPOCH_UTC_DAY);

function getKhmerYearStartDay(beYear: number): number {
  const cached = yearStartCache.get(beYear);
  if (cached !== undefined) return cached;

  if (beYear > EPOCH_BE) {
    let cur = EPOCH_BE;
    let day = EPOCH_UTC_DAY;
    while (cur < beYear) {
      day += getNumberOfDaysInKhmerYear(cur);
      yearStartCache.set(cur + 1, day);
      cur++;
    }
    return day;
  } else {
    let cur = EPOCH_BE;
    let day = EPOCH_UTC_DAY;
    while (cur > beYear) {
      cur--;
      day -= getNumberOfDaysInKhmerYear(cur);
      yearStartCache.set(cur, day);
    }
    return day;
  }
}

function getKhmerNewYearDay(solarYear: number): number {
  return solarYear % 4 === 0 ? 13 : 14;
}

function getKhmerHolidays(
  dd: number,
  mm: number,
  yy: number,
  khmerDayNumber: number,
  moonPhase: 'កើត' | 'រោច',
  month: KhmerYearMonthEntry
): { kh?: string; vi?: string } {
  const khParts: string[] = [];
  const viParts: string[] = [];

  const nyDay = getKhmerNewYearDay(yy);
  if (mm === 4 && dd === nyDay) {
    khParts.push('បុណ្យចូលឆ្នាំថ្មីប្រពៃណីជាតិ (ថ្ងៃមហាសង្ក្រាន្ត)');
    viParts.push('Tết Chol Chnam Thmay (Ngày đầu năm mới)');
  } else if (mm === 4 && dd === nyDay + 1) {
    khParts.push('បុណ្យចូលឆ្នាំថ្មី (ថ្ងៃវ័នបត)');
    viParts.push('Tết Chol Chnam Thmay (Ngày Wonobot)');
  } else if (mm === 4 && dd === nyDay + 2) {
    khParts.push('បុណ្យចូលឆ្នាំថ្មី (ថ្ងៃឡើងស័ក)');
    viParts.push('Tết Chol Chnam Thmay (Ngày Leungsak)');
  }

  if (mm === 1 && dd === 1) {
    khParts.push('ទិវាចូលឆ្នាំសកល');
    viParts.push('Tết Dương lịch');
  }
  if (mm === 1 && dd === 7) {
    khParts.push('ទិវាជ័យជម្នះ ៧ មករា');
    viParts.push('Ngày Chiến thắng 7/1');
  }
  if (mm === 3 && dd === 8) {
    khParts.push('ទិវានារីអន្តរជាតិ');
    viParts.push('Ngày Quốc tế Phụ nữ');
  }
  if (mm === 5 && dd === 1) {
    khParts.push('ទិវាពលកម្មអន្តរជាតិ');
    viParts.push('Ngày Quốc tế Lao động');
  }
  if (mm === 11 && dd === 9) {
    khParts.push('ពិធីបុណ្យឯករាជ្យជាតិ');
    viParts.push('Ngày Quốc khánh Campuchia');
  }
  if (mm === 12 && dd === 29) {
    khParts.push('ទិវាសន្តិភាពនៅកម្ពុជា');
    viParts.push('Ngày Hòa bình Campuchia');
  }

  const lastRochDay = month.days - 15; // 14 for 29-day month, 15 for 30-day month
  const isEffectiveAsadh = month.monthIndex === 7 && !month.isPathamasadh;

  if (month.monthIndex === 2 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យមាឃបូជា');
    viParts.push('Lễ Meak Bochea (Rằm tháng Meak)');
  }
  if (month.monthIndex === 5 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យវិសាខបូជា');
    viParts.push('Lễ Visak Bochea (Phật Đản Khmer)');
  }
  if (month.monthIndex === 5 && moonPhase === 'រោច' && khmerDayNumber === 4) {
    khParts.push('ព្រះរាជពិធីច្រត់ព្រះនង្គ័ល');
    viParts.push('Lễ Hạ điền (Preah Reach Pithi Chrat Preah Neangkol)');
  }
  if (isEffectiveAsadh && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យអាសាឡ្ហបូជា');
    viParts.push('Lễ Asalha Bochea (Chuyển Pháp Luân)');
  }
  if (isEffectiveAsadh && moonPhase === 'រោច' && khmerDayNumber === 1) {
    khParts.push('ពិធីបុណ្យចូលព្រះវស្សា');
    viParts.push('Lễ Nhập Hạ (Chol Vassa)');
  }
  if (month.monthIndex === 9 && moonPhase === 'រោច' && khmerDayNumber === 1) {
    khParts.push('បុណ្យកាន់បិណ្ឌ (ថ្ងៃទី១)');
    viParts.push('Khởi đầu lễ Kan Ben (Sene Dolta)');
  }
  if (month.monthIndex === 9 && moonPhase === 'រោច' && khmerDayNumber === lastRochDay) {
    khParts.push('ពិធីបុណ្យភ្ជុំបិណ្ឌ / សែនដូនតា');
    viParts.push('Lễ Sene Dolta / Pchum Ben (Cúng Ông Bà)');
  }
  if (month.monthIndex === 10 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យចេញព្រះវស្សា');
    viParts.push('Lễ Xuất Hạ (Chent Preah Vassa)');
  }
  if (month.monthIndex === 11 && moonPhase === 'កើត' && khmerDayNumber === 14) {
    khParts.push('ព្រះរាជពិធីបុណ្យអុំទូក (ថ្ងៃទី១)');
    viParts.push('Lễ hội Đua ghe Ngo / Ok Om Bok (Ngày 1)');
  }
  if (month.monthIndex === 11 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យអុំទូក បណ្តែតប្រទីប សំពះព្រះខែ អកអំបុក');
    viParts.push('Lễ Ok Om Bok (Cúng Trăng) & Đua ghe Ngo');
  }

  return {
    kh: khParts.length > 0 ? khParts.join(' • ') : undefined,
    vi: viParts.length > 0 ? viParts.join(' • ') : undefined,
  };
}

/**
 * Convert a Gregorian date (dd, mm, yy) under UTC+7 to an exact Khmer Chankitek lunar date (1900–2100).
 */
export function convertSolarToKhmerLunar(dd: number, mm: number, yy: number): KhmerLunarDate {
  const targetDay = toUtcDay(yy, mm, dd);

  // Locate the Khmer lunar year cycle containing targetDay
  let cycleBe = yy + 544;
  while (targetDay < getKhmerYearStartDay(cycleBe)) {
    cycleBe--;
  }
  while (targetDay >= getKhmerYearStartDay(cycleBe) + getNumberOfDaysInKhmerYear(cycleBe)) {
    cycleBe++;
  }

  let rem = targetDay - getKhmerYearStartDay(cycleBe);
  const months = getKhmerYearMonths(cycleBe);
  let matchedMonth = months[0];
  for (const m of months) {
    if (rem < m.days) {
      matchedMonth = m;
      break;
    }
    rem -= m.days;
  }

  const dayOfMonth = rem + 1; // 1..29 or 1..30
  const isWaxing = dayOfMonth <= 15;
  const moonPhase: 'កើត' | 'រោច' = isWaxing ? 'កើត' : 'រោច';
  const moonPhaseVi: 'Thượng tuần (Kaeut)' | 'Hạ tuần (Roch)' = isWaxing
    ? 'Thượng tuần (Kaeut)'
    : 'Hạ tuần (Roch)';
  const khmerDayNumber = isWaxing ? dayOfMonth : dayOfMonth - 15; // 1..15

  // Buddhist Era (ព.ស. / B.E.) increments on 1 Roch Pisakh (the day after Visak Bochea)
  let pisakhRoch1Day = getKhmerYearStartDay(yy + 543);
  const pisakhMonths = getKhmerYearMonths(yy + 543);
  for (const m of pisakhMonths) {
    if (m.monthIndex === 5) {
      pisakhRoch1Day += 15; // 1 Roch Pisakh = offset 15 inside Pisakh
      break;
    }
    pisakhRoch1Day += m.days;
  }
  const buddhistYear = targetDay >= pisakhRoch1Day ? yy + 544 : yy + 543;

  // Animal year transitions on Khmer New Year (April 13/14)
  const nyDay = getKhmerNewYearDay(yy);
  const nyUtcDay = toUtcDay(yy, 4, nyDay);
  const animalSolarYear = targetDay >= nyUtcDay ? yy : yy - 1;
  const animalIdx = ((animalSolarYear - 2020) % 12 + 12) % 12;
  const animal = KHMER_ANIMALS[animalIdx];

  // Thngai Sil (ថ្ងៃសីល): 8 Kaeut, 15 Kaeut, 8 Roch, and last Roch (14 for 29d, 15 for 30d)
  const lastRochDay = matchedMonth.days - 15;
  const isThngaiSil =
    (isWaxing && (khmerDayNumber === 8 || khmerDayNumber === 15)) ||
    (!isWaxing && (khmerDayNumber === 8 || khmerDayNumber === lastRochDay));

  const holiday = getKhmerHolidays(dd, mm, yy, khmerDayNumber, moonPhase, matchedMonth);

  return {
    solarDay: dd,
    solarMonth: mm,
    solarYear: yy,
    khmerDayNumber,
    moonPhase,
    moonPhaseVi,
    khmerMonthKh: matchedMonth.kh,
    khmerMonthVi: matchedMonth.vi,
    buddhistYear,
    animalYearKh: animal.kh,
    animalYearVi: animal.vi,
    isThngaiSil,
    holidayNameKh: holiday.kh,
    holidayNameVi: holiday.vi,
  };
}

/**
 * Format Khmer lunar day shorthand for grid cells (e.g., "១ កើត", "១៥ កើត", "៥ រោច").
 */
export function formatKhmerShortDay(date: KhmerLunarDate): string {
  return `${toKhmerDigits(date.khmerDayNumber)} ${date.moonPhase}`;
}

export function formatKhmerShortDayVi(date: KhmerLunarDate): string {
  const phase = date.moonPhase === 'កើត' ? 'Kaeut' : 'Roch';
  return `${date.khmerDayNumber} ${phase}`;
}

export function getKhmerReferenceUrl(year: number, month: number): string {
  const mm = String(month).padStart(2, '0');
  return `https://khmer-lunar-calendar.com/?year=${year}&month=${mm}`;
}
