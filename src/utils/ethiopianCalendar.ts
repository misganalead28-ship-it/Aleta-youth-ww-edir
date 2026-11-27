import { Language } from '../types';

export interface EthiopianDate {
  year: number;
  month: number; // 1..13 (1=Meskerem, 12=Nehase, 13=Pagume)
  day: number; // 1..30 (or 1..5/6 for Pagume)
  monthNameAm: string;
  monthNameEn: string;
  monthKey: string; // e.g., 'EC-2019-03'
  formattedAm: string;
  formattedEn: string;
}

export const ETHIOPIAN_MONTH_NAMES: Record<number, { am: string; en: string }> = {
  1: { am: 'መስከረም', en: 'Meskerem' },
  2: { am: 'ጥቅምት', en: 'Tikimt' },
  3: { am: 'ህዳር', en: 'Hidar' },
  4: { am: 'ታህሳስ', en: 'Tahsas' },
  5: { am: 'ጥር', en: 'Tir' },
  6: { am: 'የካቲት', en: 'Yekatit' },
  7: { am: 'መጋቢት', en: 'Megabit' },
  8: { am: 'ሚያዝያ', en: 'Miyazya' },
  9: { am: 'ግንቦት', en: 'Ginbot' },
  10: { am: 'ሰኔ', en: 'Sene' },
  11: { am: 'ሐምሌ', en: 'Hamle' },
  12: { am: 'ነሀሴ', en: 'Nehase' },
  13: { am: 'ጳጉሜ', en: 'Pagume' },
};

const JD_EPOCH_OFFSET_AMETE_MIHRET = 1723856;

function gregorianToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

/**
 * Converts a JS Date (local calendar date) into the Ethiopian Calendar
 * using exact Julian Day Number arithmetic (handles 5/6-day Pagume leap years).
 */
export function gregorianToEthiopian(date: Date = new Date()): EthiopianDate {
  const gy = date.getFullYear();
  const gm = date.getMonth() + 1;
  const gd = date.getDate();

  const jdn = gregorianToJdn(gy, gm, gd);
  const diff = jdn - JD_EPOCH_OFFSET_AMETE_MIHRET;
  const r = ((diff % 1461) + 1461) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);

  const year =
    4 * Math.floor(diff / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const month = Math.floor(n / 30) + 1;
  const day = (n % 30) + 1;

  const names = ETHIOPIAN_MONTH_NAMES[month] || { am: String(month), en: String(month) };
  const monthKey = `EC-${year}-${String(month).padStart(2, '0')}`;

  return {
    year,
    month,
    day,
    monthNameAm: names.am,
    monthNameEn: names.en,
    monthKey,
    formattedAm: `${names.am} ${day} ቀን ${year} ዓ.ም`,
    formattedEn: `${names.en} ${day}, ${year} E.C.`,
  };
}

export function getCurrentEthiopianDate(referenceDate?: Date): EthiopianDate {
  return gregorianToEthiopian(referenceDate ?? new Date());
}

export function formatEthiopianDate(eth: EthiopianDate, lang: Language): string {
  return lang === 'am' ? eth.formattedAm : eth.formattedEn;
}

export function parseEcMonthKey(
  monthKey: string
): { year: number; month: number } | null {
  const match = monthKey.trim().match(/^EC-(\d{4})-(\d{2})$/i);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  return { year, month };
}

/**
 * Returns true if the given Ethiopian billing month (`EC-YYYY-MM`) has reached
 * the automatic late-penalty cutoff:
 * 1. Month must be on or after `penaltyStartMonthKey` (default: 'EC-2019-01' / Meskerem 2019 E.C.).
 *    All months through Nehase 2018 E.C. (`EC-2018-12`) are penalty-free (0 ETB).
 * 2. The month must have ended AND Day 1 (ቀን 1) of the following Ethiopian month
 *    must have arrived as of `ethToday`.
 */
export function isEcMonthPenalizable(
  monthKey: string,
  ethToday: EthiopianDate,
  penaltyStartMonthKey = 'EC-2019-01'
): boolean {
  const parsed = parseEcMonthKey(monthKey);
  const start = parseEcMonthKey(penaltyStartMonthKey) || { year: 2019, month: 1 };
  if (!parsed) return false;

  // Grace / Penalty-Free Period (e.g., through Nehase 2018 E.C.)
  if (
    parsed.year < start.year ||
    (parsed.year === start.year && parsed.month < start.month)
  ) {
    return false;
  }

  // Day 1+ of the following Ethiopian month has arrived
  if (ethToday.year > parsed.year) return true;
  if (ethToday.year === parsed.year && ethToday.month > parsed.month && ethToday.day >= 1) {
    return true;
  }

  return false;
}
