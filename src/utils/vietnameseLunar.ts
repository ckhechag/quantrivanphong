import { VietnameseLunarDate } from '../types';

const PI = Math.PI;
const TIME_ZONE = 7; // UTC+7 (Vietnam Standard Time)

const CAN = ['Giáp', 'Ất', 'Bính', 'Đinh', 'Mậu', 'Kỷ', 'Canh', 'Tân', 'Nhâm', 'Quý'];
const CHI = ['Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'];

function INT(d: number): number {
  return Math.floor(d);
}

/**
 * Compute Julian day number from Gregorian/Julian calendar date (dd/mm/yyyy).
 */
export function jdFromDate(dd: number, mm: number, yy: number): number {
  const a = INT((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  let jd =
    dd +
    INT((153 * m + 2) / 5) +
    365 * y +
    INT(y / 4) -
    INT(y / 100) +
    INT(y / 400) -
    32045;
  if (jd < 2299161) {
    jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - 32083;
  }
  return jd;
}

/**
 * Convert Julian day number back to [day, month, year].
 */
export function jdToDate(jd: number): [number, number, number] {
  let a: number;
  let b: number;
  let c: number;
  if (jd > 2299160) {
    a = jd + 32044;
    b = INT((4 * a + 3) / 146097);
    c = a - INT((b * 146097) / 4);
  } else {
    b = 0;
    c = jd + 32082;
  }
  const d = INT((4 * c + 3) / 1461);
  const e = c - INT((1461 * d) / 4);
  const m = INT((5 * e + 2) / 153);
  const day = e - INT((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * INT(m / 10);
  const year = b * 100 + d - 4800 + INT(m / 10);
  return [day, month, year];
}

/**
 * Compute the time of the k-th new moon after 1900-01-01 13:51 GMT (Jean Meeus algorithm).
 */
export function getNewMoonDay(k: number, timeZone: number = TIME_ZONE): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = PI / 180;
  let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  Jd1 = Jd1 + 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
  C1 = C1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
  C1 = C1 - 0.0004 * Math.sin(dr * 3 * Mpr);
  C1 = C1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
  C1 = C1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
  C1 = C1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
  C1 = C1 + 0.001 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
  let deltat: number;
  if (T < -11) {
    deltat = 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3;
  } else {
    deltat = -0.000278 + 0.000265 * T + 0.000262 * T2;
  }
  const JdNew = Jd1 + C1 - deltat;
  return INT(JdNew + 0.5 + timeZone / 24);
}

/**
 * Compute sun longitude segment (0..11) at midnight local time for a Julian day.
 */
export function getSunLongitude(jdn: number, timeZone: number = TIME_ZONE): number {
  const T = (jdn - 2451545.5 - timeZone / 24) / 36525;
  const T2 = T * T;
  const dr = PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL = DL + (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.00029 * Math.sin(dr * 3 * M);
  let L = L0 + DL;
  L = L * dr;
  L = L - PI * 2 * INT(L / (PI * 2));
  return INT((L / PI) * 6);
}

/**
 * Compute the sun longitude in degrees (0..360) for a given Julian day number (midnight UTC+7).
 */
export function getSunLongitudeDeg(jdn: number, timeZone: number = TIME_ZONE): number {
  const T = (jdn - 2451545.5 - timeZone / 24) / 36525;
  const T2 = T * T;
  const dr = PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL = DL + (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.00029 * Math.sin(dr * 3 * M);
  let L = (L0 + DL) % 360;
  if (L < 0) L += 360;
  return L;
}

function getLunarMonth11(yy: number, timeZone: number = TIME_ZONE): number {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = INT(off / 29.530588853);
  let nm = getNewMoonDay(k, timeZone);
  const sunLong = getSunLongitude(nm, timeZone);
  if (sunLong >= 9) {
    nm = getNewMoonDay(k - 1, timeZone);
  }
  return nm;
}

function getLeapMonthOffset(a11: number, timeZone: number = TIME_ZONE): number {
  const k = INT((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last = 0;
  let i = 1;
  let arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
  do {
    last = arc;
    i++;
    arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
  } while (arc !== last && i < 14);
  return i - 1;
}

export function getCanChiYear(lunarYear: number): string {
  const can = CAN[(lunarYear + 6) % 10];
  const chi = CHI[(lunarYear + 8) % 12];
  return `${can} ${chi}`;
}

export function getCanChiMonth(lunarMonth: number, lunarYear: number): string {
  const canIdx = (lunarYear * 12 + lunarMonth + 3) % 10;
  const chiIdx = (lunarMonth + 1) % 12;
  return `${CAN[canIdx]} ${CHI[chiIdx]}`;
}

export function getCanChiDay(jd: number): string {
  const canIdx = (jd + 9) % 10;
  const chiIdx = (jd + 1) % 12;
  return `${CAN[canIdx]} ${CHI[chiIdx]}`;
}

const SOLAR_HOLIDAYS: Record<string, string> = {
  '1-1': 'Tết Dương lịch',
  '3-2': 'Ngày thành lập Đảng Cộng sản Việt Nam',
  '27-2': 'Ngày Thầy thuốc Việt Nam',
  '8-3': 'Ngày Quốc tế Phụ nữ',
  '26-3': 'Ngày thành lập Đoàn TNCS Hồ Chí Minh',
  '30-4': 'Ngày Giải phóng miền Nam, thống nhất đất nước',
  '1-5': 'Ngày Quốc tế Lao động',
  '7-5': 'Ngày Chiến thắng Điện Biên Phủ',
  '19-5': 'Ngày sinh Chủ tịch Hồ Chí Minh',
  '1-6': 'Ngày Quốc tế Thiếu nhi',
  '21-6': 'Ngày Báo chí Cách mạng Việt Nam',
  '28-6': 'Ngày Gia đình Việt Nam',
  '27-7': 'Ngày Thương binh - Liệt sĩ',
  '19-8': 'Ngày Cách mạng tháng Tám thành công',
  '2-9': 'Ngày Quốc khánh nước CHXHCN Việt Nam',
  '10-10': 'Ngày Giải phóng Thủ đô',
  '13-10': 'Ngày Doanh nhân Việt Nam',
  '20-10': 'Ngày Phụ nữ Việt Nam',
  '9-11': 'Ngày Pháp luật Việt Nam',
  '20-11': 'Ngày Nhà giáo Việt Nam',
  '22-12': 'Ngày thành lập Quân đội Nhân dân Việt Nam',
  '24-12': 'Đêm Giáng sinh (Noel)',
};

const LUNAR_HOLIDAYS: Record<string, string> = {
  '1-1': 'Mùng 1 Tết Nguyên Đán',
  '2-1': 'Mùng 2 Tết Nguyên Đán',
  '3-1': 'Mùng 3 Tết Nguyên Đán',
  '15-1': 'Tết Nguyên Tiêu (Rằm tháng Giêng)',
  '3-3': 'Tết Hàn Thực',
  '10-3': 'Giỗ Tổ Hùng Vương',
  '15-4': 'Lễ Phật Đản',
  '5-5': 'Tết Đoan Ngọ',
  '15-7': 'Lễ Vu Lan (Rằm tháng Bảy)',
  '15-8': 'Tết Trung Thu',
  '23-12': 'Ngày tiễn Ông Công Ông Táo về trời',
};

export function getVietnameseHoliday(
  solarDay: number,
  solarMonth: number,
  lunarDay: number,
  lunarMonth: number,
  isLeapMonth: boolean,
  solarYear?: number
): string | undefined {
  const parts: string[] = [];
  if (!isLeapMonth) {
    const lKey = `${lunarDay}-${lunarMonth}`;
    if (LUNAR_HOLIDAYS[lKey]) {
      parts.push(LUNAR_HOLIDAYS[lKey]);
    }
    // Check Giao Thua (last day of lunar year)
    if (lunarMonth === 12 && lunarDay >= 29 && solarYear) {
      const nextDate = jdToDate(jdFromDate(solarDay, solarMonth, solarYear) + 1);
      const nextLunar = solarToLunarRaw(nextDate[0], nextDate[1], nextDate[2]);
      if (nextLunar.lunarDay === 1 && nextLunar.lunarMonth === 1) {
        parts.push('Giao thừa (Tất niên)');
      }
    }
  }
  const sKey = `${solarDay}-${solarMonth}`;
  if (SOLAR_HOLIDAYS[sKey]) {
    parts.push(SOLAR_HOLIDAYS[sKey]);
  }
  return parts.length > 0 ? parts.join(' • ') : undefined;
}

function solarToLunarRaw(dd: number, mm: number, yy: number) {
  const dayNumber = jdFromDate(dd, mm, yy);
  const k = INT((dayNumber - 2415021.076998695) / 29.530588853);
  let monthStart = getNewMoonDay(k + 1, TIME_ZONE);
  if (monthStart > dayNumber) {
    monthStart = getNewMoonDay(k, TIME_ZONE);
  }
  let a11 = getLunarMonth11(yy, TIME_ZONE);
  let b11 = a11;
  let lunarYear: number;
  if (a11 >= monthStart) {
    lunarYear = yy;
    a11 = getLunarMonth11(yy - 1, TIME_ZONE);
  } else {
    lunarYear = yy + 1;
    b11 = getLunarMonth11(yy + 1, TIME_ZONE);
  }
  const lunarDay = dayNumber - monthStart + 1;
  const diff = INT((monthStart - a11) / 29);
  let lunarLeap = false;
  let lunarMonth = diff + 11;
  if (b11 - a11 > 365) {
    const leapMonthDiff = getLeapMonthOffset(a11, TIME_ZONE);
    if (diff >= leapMonthDiff) {
      lunarMonth = diff + 10;
      if (diff === leapMonthDiff) {
        lunarLeap = true;
      }
    }
  }
  if (lunarMonth > 12) {
    lunarMonth = lunarMonth - 12;
  }
  if (lunarMonth >= 11 && diff < 4) {
    lunarYear -= 1;
  }
  return { lunarDay, lunarMonth, lunarYear, isLeapMonth: lunarLeap, jd: dayNumber };
}

/**
 * Convert solar date (UTC+7 Vietnam) to Vietnamese Lunar Date (1900–2100).
 */
export function convertSolarToLunarVN(dd: number, mm: number, yy: number): VietnameseLunarDate {
  const { lunarDay, lunarMonth, lunarYear, isLeapMonth, jd } = solarToLunarRaw(dd, mm, yy);
  return {
    solarDay: dd,
    solarMonth: mm,
    solarYear: yy,
    lunarDay,
    lunarMonth,
    lunarYear,
    isLeapMonth,
    canChiDay: getCanChiDay(jd),
    canChiMonth: getCanChiMonth(lunarMonth, lunarYear),
    canChiYear: getCanChiYear(lunarYear),
    holidayName: getVietnameseHoliday(dd, mm, lunarDay, lunarMonth, isLeapMonth, yy),
  };
}

/**
 * Convert Vietnamese Lunar Date to Solar Date [day, month, year] (UTC+7).
 * Returns null if the requested leap month does not exist in that year.
 */
export function convertLunarToSolarVN(
  lunarDay: number,
  lunarMonth: number,
  lunarYear: number,
  lunarLeap: boolean = false
): [number, number, number] | null {
  let a11: number;
  let b11: number;
  if (lunarMonth < 11) {
    a11 = getLunarMonth11(lunarYear - 1, TIME_ZONE);
    b11 = getLunarMonth11(lunarYear, TIME_ZONE);
  } else {
    a11 = getLunarMonth11(lunarYear, TIME_ZONE);
    b11 = getLunarMonth11(lunarYear + 1, TIME_ZONE);
  }
  const k = INT(0.5 + (a11 - 2415021.076998695) / 29.530588853);
  let off = lunarMonth - 11;
  if (off < 0) {
    off += 12;
  }
  if (b11 - a11 > 365) {
    const leapOff = getLeapMonthOffset(a11, TIME_ZONE);
    let leapMonth = leapOff - 2;
    if (leapMonth < 0) {
      leapMonth += 12;
    }
    if (lunarLeap && lunarMonth !== leapMonth) {
      return null;
    } else if (lunarLeap || off >= leapOff) {
      off += 1;
    }
  } else if (lunarLeap) {
    return null;
  }
  const monthStart = getNewMoonDay(k + off, TIME_ZONE);
  const nextMonthStart = getNewMoonDay(k + off + 1, TIME_ZONE);
  const monthLength = nextMonthStart - monthStart;
  if (lunarDay < 1 || lunarDay > monthLength) {
    return null;
  }
  return jdToDate(monthStart + lunarDay - 1);
}

/**
 * Get the leap month number (1..12) of a Vietnamese lunar year, or 0 if no leap month.
 */
export function getLeapMonthOfYear(lunarYear: number): number {
  const a11 = getLunarMonth11(lunarYear - 1, TIME_ZONE);
  const b11 = getLunarMonth11(lunarYear, TIME_ZONE);
  if (b11 - a11 > 365) {
    const leapOff = getLeapMonthOffset(a11, TIME_ZONE);
    let leapMonth = leapOff - 2;
    if (leapMonth < 0) leapMonth += 12;
    return leapMonth;
  }
  return 0;
}

export const VN_WEEKDAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

export function getVietnameseWeekday(dd: number, mm: number, yy: number): string {
  const d = new Date(yy, mm - 1, dd);
  const day = d.getDay(); // 0 = Sun, 1 = Mon...
  return day === 0 ? 'Chủ Nhật' : VN_WEEKDAYS[day - 1];
}

export function getVietnameseMonthLength(lunarMonth: number, lunarYear: number, isLeapMonth = false): number {
  const start = convertLunarToSolarVN(1, lunarMonth, lunarYear, isLeapMonth);
  if (!start) return 0;
  const startJd = jdFromDate(start[0], start[1], start[2]);
  const d30 = jdToDate(startJd + 29);
  const check = solarToLunarRaw(d30[0], d30[1], d30[2]);
  return check.lunarDay === 30 ? 30 : 29;
}
