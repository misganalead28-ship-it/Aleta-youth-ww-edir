import { MemberRecord } from '../types';

export function normalizeAmharicName(name: string): string {
  return (name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[ሃሐሓኀኃኻ]/g, 'ሀ')
    .replace(/[ሁሑኁኹ]/g, 'ሁ')
    .replace(/[ሂሒኂኺ]/g, 'ሂ')
    .replace(/[ሄሔኄኼ]/g, 'ሄ')
    .replace(/[ህሕኅኽ]/g, 'ህ')
    .replace(/[ሆሖኆኾ]/g, 'ሆ')
    .replace(/ሠ/g, 'ሰ')
    .replace(/ሡ/g, 'ሱ')
    .replace(/ሢ/g, 'ሲ')
    .replace(/ሣ/g, 'ሳ')
    .replace(/ሤ/g, 'ሴ')
    .replace(/ሥ/g, 'ስ')
    .replace(/ሦ/g, 'ሶ')
    .replace(/[ዓኣዐ]/g, 'አ')
    .replace(/ዑ/g, 'ኡ')
    .replace(/ዒ/g, 'ኢ')
    .replace(/ዔ/g, 'ኤ')
    .replace(/ዕ/g, 'እ')
    .replace(/ዖ/g, 'ኦ')
    .replace(/ፀ/g, 'ጸ')
    .replace(/ፁ/g, 'ጹ')
    .replace(/ፂ/g, 'ጺ')
    .replace(/ፃ/g, 'ጻ')
    .replace(/ፄ/g, 'ጼ')
    .replace(/ፅ/g, 'ጽ')
    .replace(/ፆ/g, 'ጾ')
    .replace(/ዉ/g, 'ው');
}

export function normalizeEthPhone(phone?: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('251') && digits.length === 12) {
    return '0' + digits.slice(3);
  }
  if (digits.length === 9 && digits.startsWith('9')) {
    return '0' + digits;
  }
  return digits;
}

const ETH_MONTH_NAME_TO_CODE: Record<string, string> = {
  መስከረም: '01',
  ጥቅምት: '02',
  ህዳር: '03',
  ኅዳር: '03',
  ታህሳስ: '04',
  ታኅሣሥ: '04',
  ጥር: '05',
  የካቲት: '06',
  መጋቢት: '07',
  ሚያዝያ: '08',
  ሚያዚያ: '08',
  ግንቦት: '09',
  ሰኔ: '10',
  ሀምሌ: '11',
  ሐምሌ: '11',
  ነሀሴ: '12',
  ነሐሴ: '12',
  ጳጉሜ: '13',
  ጳጉሜን: '13',
};

export function ethiopianMonthNameToEcCode(monthName: string): string | null {
  const clean = (monthName || '').trim().replace(/\s+/g, '');
  return ETH_MONTH_NAME_TO_CODE[clean] || null;
}

export function matchMemberByAmharicNameOrPhone(
  members: MemberRecord[],
  rawName: string,
  rawPhone?: string
): MemberRecord | undefined {
  const targetName = normalizeAmharicName(rawName);
  if (targetName) {
    const exactMatches = members.filter(
      (m) => normalizeAmharicName(m.fullNameAm) === targetName
    );
    if (exactMatches.length === 1) {
      return exactMatches[0];
    }
  }

  const targetPhone = normalizeEthPhone(rawPhone);
  if (targetPhone && targetPhone !== '0900000000') {
    const phoneMatches = members.filter(
      (m) => normalizeEthPhone(m.phone) === targetPhone
    );
    if (phoneMatches.length === 1) {
      return phoneMatches[0];
    }
  }

  return undefined;
}
