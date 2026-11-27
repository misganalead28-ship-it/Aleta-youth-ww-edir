import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {
  ExcelMigrationResult,
  ExcelMigrationRowInput,
  FamilyMember,
  Language,
  MemberRecord,
  ResidenceZone,
} from '../types';
import { formatETB, getText } from '../i18n';

interface ExcelMigrationToolProps {
  lang: Language;
  existingMembers: MemberRecord[];
  onMigrate: (
    rows: ExcelMigrationRowInput[],
    duplicateMode: 'skip' | 'update'
  ) => ExcelMigrationResult;
  onNotice?: (msg: string) => void;
}

type TargetField =
  | 'memberCode'
  | 'fullNameAm'
  | 'fullNameEn'
  | 'phone'
  | 'email'
  | 'residenceZone'
  | 'city'
  | 'kebele'
  | 'joinedDate'
  | 'foundingPaid'
  | 'paid2017Monthly'
  | 'paid2018Monthly'
  | 'tentPaid'
  | 'chairPaid'
  | 'paidMonths'
  | 'legacyPaidBalance'
  | 'legacyBalanceDueAdjustment'
  | 'familyMembers'
  | 'legacyImportNote';

const TARGET_FIELD_DEFS: {
  key: TargetField;
  labelAm: string;
  labelEn: string;
  required?: boolean;
  matchers: string[];
}[] = [
  {
    key: 'memberCode',
    labelAm: 'የአባል መለያ (Member ID)',
    labelEn: 'Member Code (e.g. EAW-008)',
    matchers: ['member_code', 'member code', 'member_id', 'code', 'መለያ'],
  },
  {
    key: 'fullNameAm',
    labelAm: 'ሙሉ ስም (አማርኛ)',
    labelEn: 'Full Name (Amharic)',
    required: true,
    matchers: ['full_name_am', 'fullnameam', 'name_am', 'amharic', 'አማርኛ', 'ስም'],
  },
  {
    key: 'fullNameEn',
    labelAm: 'ሙሉ ስም (English)',
    labelEn: 'Full Name (English)',
    matchers: ['full_name_en', 'fullnameen', 'name_en', 'english', 'full name', 'name'],
  },
  {
    key: 'phone',
    labelAm: 'ስልክ ቁጥር',
    labelEn: 'Phone Number',
    matchers: ['phone', 'mobile', 'tel', 'ስልክ'],
  },
  {
    key: 'email',
    labelAm: 'ኢሜይል',
    labelEn: 'Email',
    matchers: ['email', 'mail', 'ኢሜይል'],
  },
  {
    key: 'residenceZone',
    labelAm: 'የመኖሪያ ክልል (Aleta Wondo / Outside)',
    labelEn: 'Residence Zone',
    matchers: ['zone', 'residence', 'ክልል', 'አካባቢ'],
  },
  {
    key: 'city',
    labelAm: 'ከተማ / አድራሻ',
    labelEn: 'City / Address',
    matchers: ['address', 'city', 'location', 'ከተማ', 'አድራሻ'],
  },
  {
    key: 'kebele',
    labelAm: 'ቀበሌ',
    labelEn: 'Kebele',
    matchers: ['kebele', 'ቀበሌ', 'sefer'],
  },
  {
    key: 'joinedDate',
    labelAm: 'የተመዘገበበት ቀን',
    labelEn: 'Joined Date (YYYY-MM-DD)',
    matchers: ['joined', 'date', 'ቀን', 'መመዝገቢያ'],
  },
  {
    key: 'foundingPaid',
    labelAm: 'የመመስረቻ ክፍያ (1,000)',
    labelEn: 'Founding Fee Paid (1,000)',
    matchers: ['founder_fee_paid', 'founding_paid', 'founder', 'founding', 'መመስረቻ'],
  },
  {
    key: 'paid2017Monthly',
    labelAm: 'የ2017 ወርሃዊ (900)',
    labelEn: '2017 Monthly Paid (900)',
    matchers: ['paid_2017_monthly', '2017_monthly', '2017 monthly', '2017'],
  },
  {
    key: 'paid2018Monthly',
    labelAm: 'የ2018+ ወርሃዊ (200/ወር)',
    labelEn: '2018+ Monthly Paid (200/mo)',
    matchers: ['paid_2018_monthly', '2018_monthly', '2018 monthly', '2018'],
  },
  {
    key: 'tentPaid',
    labelAm: 'የድንኳን መዋጮ (3,000)',
    labelEn: 'Tent Contribution Paid (3,000)',
    matchers: ['tent_paid', 'tent', 'ድንኳን'],
  },
  {
    key: 'chairPaid',
    labelAm: 'የወንበር መዋጮ (1,300)',
    labelEn: 'Chair Contribution Paid (1,300)',
    matchers: ['chair_paid', 'chair', 'ወንበር'],
  },
  {
    key: 'paidMonths',
    labelAm: 'የተከፈሉ ወራት (EC-YYYY-MM)',
    labelEn: 'Paid Months (EC-YYYY-MM list)',
    matchers: ['paid months', 'paid_months', 'months', 'ወራት'],
  },
  {
    key: 'legacyPaidBalance',
    labelAm: 'ሌላ የተከፈለ ሂሳብ (ETB)',
    labelEn: 'Additional Legacy Paid (ETB)',
    matchers: ['paid balance', 'legacy_paid', 'total paid'],
  },
  {
    key: 'legacyBalanceDueAdjustment',
    labelAm: 'የቀድሞ ውዝፍ / ቀሪ ክፍያ (ETB)',
    labelEn: 'Legacy Arrears / Due Balance (ETB)',
    matchers: ['due', 'arrears', 'owed', 'ውዝፍ', 'ቀሪ'],
  },
  {
    key: 'familyMembers',
    labelAm: 'የቤተሰብ አባላት',
    labelEn: 'Family Members',
    matchers: ['family', 'dependent', 'ቤተሰብ'],
  },
  {
    key: 'legacyImportNote',
    labelAm: 'ማስታወሻ / መዝገብ ማጣቀሻ',
    labelEn: 'Ledger / Migration Notes',
    matchers: ['note', 'remark', 'ማስታወሻ', 'ledger'],
  },
];

function parseNumericAmount(val: unknown): number | undefined {
  const raw = String(val ?? '').trim();
  if (!raw) return undefined;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, val) : undefined;
  const cleaned = raw.replace(/ETB|ብር|,|\s+/gi, '').trim();
  if (!cleaned) return undefined;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : undefined;
}

function parseFamilyList(raw: string): FamilyMember[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/[;\n|]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((entry, idx) => {
      const match = entry.match(/^(.+?)\(([^)]+)\)$/);
      let name = entry;
      let relationship: FamilyMember['relationship'] = 'dependent';
      let age = 18;
      if (match) {
        name = match[1].trim();
        const meta = match[2].toLowerCase();
        if (meta.includes('spouse') || meta.includes('ባለቤት')) relationship = 'spouse';
        else if (meta.includes('child') || meta.includes('ልጅ')) relationship = 'child';
        else if (meta.includes('parent') || meta.includes('ወላጅ')) relationship = 'parent';
        else if (meta.includes('sib') || meta.includes('እህት') || meta.includes('ወንድም'))
          relationship = 'sibling';
        const ageMatch = meta.match(/(\d+)/);
        if (ageMatch) age = parseInt(ageMatch[1], 10);
      }
      return {
        id: `fam-mig-${Date.now()}-${idx}`,
        fullNameAm: name,
        fullNameEn: name,
        relationship,
        age,
      };
    });
}

function parseMonthsList(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split(/[,;\s]+/)
    .map((m) => m.trim())
    .filter((m) => /^(EC-)?\d{4}-\d{2}$/i.test(m));
}

export const ExcelMigrationTool: React.FC<ExcelMigrationToolProps> = ({
  lang,
  existingMembers,
  onMigrate,
  onNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<TargetField, number>>({
    memberCode: -1,
    fullNameAm: -1,
    fullNameEn: -1,
    phone: -1,
    email: -1,
    residenceZone: -1,
    city: -1,
    kebele: -1,
    joinedDate: -1,
    foundingPaid: -1,
    paid2017Monthly: -1,
    paid2018Monthly: -1,
    tentPaid: -1,
    chairPaid: -1,
    paidMonths: -1,
    legacyPaidBalance: -1,
    legacyBalanceDueAdjustment: -1,
    familyMembers: -1,
    legacyImportNote: -1,
  });
  const [duplicateMode, setDuplicateMode] = useState<'skip' | 'update'>('update');
  const [parseError, setParseError] = useState('');
  const [migrationResult, setMigrationResult] = useState<ExcelMigrationResult | null>(
    null
  );
  const [showAllPreview, setShowAllPreview] = useState(false);

  const handleDownloadTemplate = () => {
    const wb = XLSX.utils.book_new();
    const headerRow = [
      'member_code',
      'full_name_am',
      'full_name_en',
      'phone',
      'address',
      'founder_fee_paid',
      'paid_2017_monthly',
      'paid_2018_monthly',
      'tent_paid',
      'chair_paid',
      'notes',
    ];
    const membersSheet = XLSX.utils.aoa_to_sheet([headerRow]);
    membersSheet['!cols'] = headerRow.map((h) => ({ wch: Math.max(18, h.length + 4) }));
    XLSX.utils.book_append_sheet(wb, membersSheet, 'Members');

    const guideRows = [
      ['Column Name', 'Expected Format & Notes'],
      ['member_code', 'Optional (e.g. EAW-008). Leave blank to match by phone or name, or auto-assign new ID.'],
      ['full_name_am', 'Required if English name is blank. Matches existing members cleanly.'],
      ['full_name_en', 'Optional (falls back to Amharic name if blank).'],
      ['phone', 'Optional Ethiopian or international phone number.'],
      ['address', 'City or residence location (e.g. Aleta Wondo, Hawassa, Addis Ababa).'],
      ['founder_fee_paid', 'Founding Fee paid (ETB out of 1,000 target — supports partial e.g. 500 or 0).'],
      ['paid_2017_monthly', 'Tahsas 2017 – Nehase 2017 monthly dues paid (ETB out of 900 total @ 100/mo).'],
      ['paid_2018_monthly', 'Meskerem 2018 onwards monthly dues paid (ETB @ 200/mo).'],
      ['tent_paid', 'Tent contribution paid (ETB out of 3,000 target — supports partial).'],
      ['chair_paid', 'Chair contribution paid (ETB out of 1,300 target — supports partial).'],
      ['notes', 'Optional manual ledger reference. Blank cells never overwrite existing data!'],
    ];
    const guideSheet = XLSX.utils.aoa_to_sheet(guideRows);
    guideSheet['!cols'] = [{ wch: 24 }, { wch: 74 }];
    XLSX.utils.book_append_sheet(wb, guideSheet, 'Instructions');

    XLSX.writeFile(wb, 'aleta_wondo_edir_contributions_template.xlsx');
    onNotice?.(
      getText(
        lang,
        'የExcel መረጃ ማስገቢያ ናሙና (Template) ተወርዷል።',
        'Downloaded Excel contribution migration template (.xlsx).'
      )
    );
  };

  const autoMapHeaders = (hdrs: string[]): Record<TargetField, number> => {
    const nextMap: Record<TargetField, number> = {
      memberCode: -1,
      fullNameAm: -1,
      fullNameEn: -1,
      phone: -1,
      email: -1,
      residenceZone: -1,
      city: -1,
      kebele: -1,
      joinedDate: -1,
      foundingPaid: -1,
      paid2017Monthly: -1,
      paid2018Monthly: -1,
      tentPaid: -1,
      chairPaid: -1,
      paidMonths: -1,
      legacyPaidBalance: -1,
      legacyBalanceDueAdjustment: -1,
      familyMembers: -1,
      legacyImportNote: -1,
    };

    const usedIndices = new Set<number>();
    for (const def of TARGET_FIELD_DEFS) {
      const idx = hdrs.findIndex((h, i) => {
        if (usedIndices.has(i)) return false;
        const lower = h.trim().toLowerCase();
        return def.matchers.some((m) => lower.includes(m.toLowerCase()));
      });
      if (idx >= 0) {
        nextMap[def.key] = idx;
        usedIndices.add(idx);
      }
    }
    return nextMap;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setMigrationResult(null);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setParseError(
          getText(lang, 'ፋይሉ ምንም የExcel ገጽ የለውም።', 'Workbook contains no sheets.')
        );
        return;
      }
      const sheet = workbook.Sheets[firstSheetName];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
      });
      const nonEmptyRows = matrix.filter(
        (r) =>
          Array.isArray(r) && r.some((cell) => String(cell ?? '').trim().length > 0)
      );

      if (nonEmptyRows.length < 2) {
        setParseError(
          getText(
            lang,
            'ፋይሉ ቢያንስ 1 የርዕስ ረድፍ እና 1 የአባል መረጃ ረድፍ ሊኖረው ይገባል።',
            'File must include a header row and at least 1 member data row.'
          )
        );
        return;
      }

      const hdrs = nonEmptyRows[0].map((c, idx) =>
        String(c ?? '').trim() || `Column ${idx + 1}`
      );
      const bodyRows = nonEmptyRows
        .slice(1)
        .map((r) => hdrs.map((_, colIdx) => String(r[colIdx] ?? '').trim()));

      setFileName(file.name);
      setHeaders(hdrs);
      setRawRows(bodyRows);
      setMapping(autoMapHeaders(hdrs));
    } catch {
      setParseError(
        getText(
          lang,
          'የExcel ወይም CSV ፋይሉን ማንበብ አልተቻለም። እባክዎ ትክክለኛ .xlsx / .xls / .csv ፋይል ይምረጡ።',
          'Could not read spreadsheet. Please select a valid .xlsx, .xls, or .csv file.'
        )
      );
    } finally {
      e.target.value = '';
    }
  };

  const previewRows = useMemo(() => {
    const existingCodes = new Set(
      existingMembers.map((m) => m.memberCode.toLowerCase())
    );
    const existingPhones = new Set(
      existingMembers
        .map((m) => m.phone.replace(/\s+/g, '').toLowerCase())
        .filter((p) => p && p !== '+251900000000')
    );
    const existingEmails = new Set(
      existingMembers
        .map((m) => m.email.toLowerCase())
        .filter((e) => e && !e.endsWith('@aletawondoedir.org'))
    );
    const existingAmNames = new Set(
      existingMembers.map((m) => m.fullNameAm.trim().replace(/\s+/g, ' '))
    );

    const seenInFile = new Set<string>();

    return rawRows.map((cells, rowIdx) => {
      const getVal = (field: TargetField): string => {
        const colIdx = mapping[field];
        return colIdx >= 0 ? (cells[colIdx] || '').trim() : '';
      };

      const memberCode = getVal('memberCode');
      const fullNameAm = getVal('fullNameAm') || getVal('fullNameEn');
      const fullNameEn = getVal('fullNameEn') || getVal('fullNameAm');
      const rawPhone = getVal('phone');
      const rawEmail = getVal('email');
      const zoneRaw = getVal('residenceZone').toLowerCase();
      const cityVal = getVal('city');
      const isOutside =
        zoneRaw.includes('out') ||
        zoneRaw.includes('ውጪ') ||
        zoneRaw.includes('diaspora') ||
        (cityVal &&
          !cityVal.toLowerCase().includes('aleta') &&
          !cityVal.includes('አለታ') &&
          zoneRaw !== 'local');
      const residenceZone: ResidenceZone = isOutside ? 'outside' : 'aleta_wondo';
      const residenceCityAm =
        cityVal || (residenceZone === 'aleta_wondo' ? 'አለታ ወንዶ' : 'ውጪ');
      const residenceCityEn =
        cityVal ||
        (residenceZone === 'aleta_wondo' ? 'Aleta Wondo' : 'Outside Aleta Wondo');

      const foundingVal = parseNumericAmount(getVal('foundingPaid'));
      const paid2017Val = parseNumericAmount(getVal('paid2017Monthly'));
      const paid2018Val = parseNumericAmount(getVal('paid2018Monthly'));
      const tentVal = parseNumericAmount(getVal('tentPaid'));
      const chairVal = parseNumericAmount(getVal('chairPaid'));
      const legacyPaidVal = parseNumericAmount(getVal('legacyPaidBalance'));
      const legacyDueVal = parseNumericAmount(getVal('legacyBalanceDueAdjustment'));
      const monthsList = parseMonthsList(getVal('paidMonths'));
      const famList = parseFamilyList(getVal('familyMembers'));

      const parsedRow: ExcelMigrationRowInput = {
        memberCode: memberCode || undefined,
        fullNameAm,
        fullNameEn,
        phone: rawPhone,
        email: rawEmail,
        residenceZone,
        residenceCityAm,
        residenceCityEn,
        kebele: getVal('kebele') || undefined,
        joinedDate: getVal('joinedDate') || undefined,
        paidMonths: mapping.paidMonths >= 0 && monthsList.length > 0 ? monthsList : undefined,
        legacyPaidBalance: legacyPaidVal,
        legacyBalanceDueAdjustment: legacyDueVal,
        legacyImportNote: getVal('legacyImportNote') || undefined,
        familyMembers: mapping.familyMembers >= 0 && famList.length > 0 ? famList : undefined,
        foundingPaid: foundingVal,
        paid2017Monthly: paid2017Val,
        paid2018Monthly: paid2018Val,
        tentPaid: tentVal,
        chairPaid: chairVal,
        mappedFields: {
          foundingPaid: mapping.foundingPaid >= 0 && foundingVal !== undefined,
          paid2017Monthly: mapping.paid2017Monthly >= 0 && paid2017Val !== undefined,
          paid2018Monthly: mapping.paid2018Monthly >= 0 && paid2018Val !== undefined,
          tentPaid: mapping.tentPaid >= 0 && tentVal !== undefined,
          chairPaid: mapping.chairPaid >= 0 && chairVal !== undefined,
          paidMonths: mapping.paidMonths >= 0 && monthsList.length > 0,
          legacyPaidBalance: mapping.legacyPaidBalance >= 0 && legacyPaidVal !== undefined,
          legacyBalanceDueAdjustment:
            mapping.legacyBalanceDueAdjustment >= 0 && legacyDueVal !== undefined,
          phone: mapping.phone >= 0 && Boolean(rawPhone),
          email: mapping.email >= 0 && Boolean(rawEmail),
          residenceZone: mapping.residenceZone >= 0 && Boolean(zoneRaw),
          city: mapping.city >= 0 && Boolean(cityVal),
          kebele: mapping.kebele >= 0 && Boolean(getVal('kebele')),
          joinedDate: mapping.joinedDate >= 0 && Boolean(getVal('joinedDate')),
          familyMembers: mapping.familyMembers >= 0 && famList.length > 0,
          legacyImportNote:
            mapping.legacyImportNote >= 0 && Boolean(getVal('legacyImportNote')),
        },
      };

      const errors: string[] = [];
      if (!fullNameAm.trim() && !fullNameEn.trim()) {
        errors.push(getText(lang, 'ስም ባዶ ነው', 'Missing member name'));
      }

      const normCode = memberCode.toLowerCase();
      const normPhone = rawPhone.replace(/\s+/g, '').toLowerCase();
      const normEmail = rawEmail.toLowerCase();
      const normAmName = fullNameAm.trim().replace(/\s+/g, ' ');

      const matchesDb =
        (normCode && existingCodes.has(normCode)) ||
        (normPhone && normPhone !== '+251900000000' && existingPhones.has(normPhone)) ||
        (normEmail && existingEmails.has(normEmail)) ||
        (normAmName && existingAmNames.has(normAmName));

      const fileKey =
        (normCode && `c:${normCode}`) ||
        (normPhone && normPhone !== '+251900000000' && `p:${normPhone}`) ||
        `n:${normAmName.toLowerCase()}`;
      const duplicateInFile = Boolean(fileKey && seenInFile.has(fileKey));
      if (fileKey) seenInFile.add(fileKey);

      return {
        rowNumber: rowIdx + 2,
        parsedRow,
        errors,
        isDuplicateDb: Boolean(matchesDb),
        isDuplicateInFile: duplicateInFile,
      };
    });
  }, [rawRows, mapping, existingMembers, lang]);

  const stats = useMemo(() => {
    let validCount = 0;
    let duplicateCount = 0;
    let errorCount = 0;
    let totalImportedAmount = 0;

    const rowTotal = (r: ExcelMigrationRowInput) =>
      (r.foundingPaid || 0) +
      (r.paid2017Monthly || 0) +
      (r.paid2018Monthly || 0) +
      (r.tentPaid || 0) +
      (r.chairPaid || 0) +
      (r.legacyPaidBalance || 0);

    for (const r of previewRows) {
      if (r.errors.length > 0 || r.isDuplicateInFile) {
        errorCount++;
        continue;
      }
      if (r.isDuplicateDb) {
        duplicateCount++;
        if (duplicateMode === 'update') {
          totalImportedAmount += rowTotal(r.parsedRow);
        }
        continue;
      }
      validCount++;
      totalImportedAmount += rowTotal(r.parsedRow);
    }
    return {
      total: previewRows.length,
      validCount,
      duplicateCount,
      errorCount,
      totalImportedAmount,
    };
  }, [previewRows, duplicateMode]);

  const handleCommitMigration = () => {
    const actionableRows = previewRows
      .filter((r) => r.errors.length === 0 && !r.isDuplicateInFile)
      .map((r) => r.parsedRow);

    if (actionableRows.length === 0) return;
    const res = onMigrate(actionableRows, duplicateMode);
    setMigrationResult(res);
    onNotice?.(
      getText(
        lang,
        `የExcel ውሂብ ማስገባት ተጠናቋል፦ አዲስ ${res.importedCount}፣ የታደሰ ${res.updatedCount}፣ የተዘለለ ${res.skippedCount}።`,
        `Migration finished: ${res.importedCount} imported, ${res.updatedCount} updated, ${res.skippedCount} skipped.`
      )
    );
  };

  const visiblePreview = showAllPreview ? previewRows : previewRows.slice(0, 25);

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#064E3B]" />
            <h3 className="text-base font-bold text-[#064E3B]">
              {getText(
                lang,
                'የቀድሞ መዛግብት እና መዋጮ Excel / CSV ማስገቢያ',
                'Historical Members & Contributions Excel / CSV Importer'
              )}
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            {getText(
              lang,
              'አባላትን እና የመመስረቻ (1,000)፣ 2017 ወርሃዊ (900)፣ 2018+ ወርሃዊ (200/ወር)፣ ድንኳን (3,000) እና ወንበር (1,300) ክፍያዎችን ባዶ ያልሆኑ ዓምዶችን ብቻ በማደስ ወደ ሲስተሙ ያስገቡ።',
              'Import or update Founding, 2017 Monthly, 2018+ Monthly, Tent, and Chair payments (full or partial). Blank or unmapped columns never overwrite existing member data.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {getText(lang, 'የExcel ናሙና አውርድ', 'Download Template (.xlsx)')}
            </span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            onChange={handleFileChange}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>
              {getText(lang, 'Excel / CSV ፋይል ምረጥ', 'Upload Excel / CSV')}
            </span>
          </button>
        </div>
      </div>

      {parseError && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs font-semibold text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {migrationResult && (
        <div className="p-4 bg-[#047857]/10 border border-[#047857]/30 rounded-xl flex items-start gap-3 text-xs text-[#064E3B]">
          <CheckCircle2 className="w-5 h-5 text-[#047857] shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold">
              {getText(
                lang,
                'የመረጃ ሽግግር በተሳካ ሁኔታ ተከናውኗል!',
                'Records Successfully Imported / Updated!'
              )}
            </p>
            <p className="font-mono">
              Imported: {migrationResult.importedCount} · Updated:{' '}
              {migrationResult.updatedCount} · Skipped:{' '}
              {migrationResult.skippedCount}
            </p>
          </div>
        </div>
      )}

      {headers.length > 0 && rawRows.length > 0 && (
        <div className="space-y-5">
          {/* Column Mapping */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#064E3B]">
                {getText(
                  lang,
                  `1. የዓምድ ማዛመጃ (${fileName})`,
                  `1. Column Mapping (${fileName})`
                )}
              </p>
              <button
                type="button"
                onClick={() => setMapping(autoMapHeaders(headers))}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97706] hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{getText(lang, 'ራስ-ሰር ማዛመድ', 'Auto-Map Columns')}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {TARGET_FIELD_DEFS.map((field) => (
                <div key={field.key}>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1 truncate">
                    {lang === 'am' ? field.labelAm : field.labelEn}
                    {field.required ? ' *' : ''}
                  </label>
                  <select
                    value={mapping[field.key]}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [field.key]: Number(e.target.value),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value={-1}>
                      {getText(lang, '-- አልተመረጠም --', '-- Not Mapped --')}
                    </option>
                    {headers.map((h, idx) => (
                      <option key={`${h}-${idx}`} value={idx}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Validation Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-[11px] text-slate-500">{getText(lang, 'ጠቅላላ ረድፎች', 'Total Rows')}</p>
              <p className="text-lg font-bold font-mono text-slate-900">{stats.total}</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-[11px] text-slate-500">{getText(lang, 'አዲስ ዝግጁ', 'New Ready')}</p>
              <p className="text-lg font-bold font-mono text-[#047857]">{stats.validCount}</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-[11px] text-slate-500">{getText(lang, 'ነባር (ተመሳሳይ)', 'Existing Matches')}</p>
              <p className="text-lg font-bold font-mono text-[#D97706]">{stats.duplicateCount}</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-[11px] text-slate-500">{getText(lang, 'ስህተቶች', 'Errors')}</p>
              <p className="text-lg font-bold font-mono text-red-700">{stats.errorCount}</p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-[11px] text-slate-500">{getText(lang, 'ጠቅላላ የገባ ክፍያ', 'Contributions Total')}</p>
              <p className="text-sm font-bold font-mono text-[#064E3B] truncate">
                {formatETB(stats.totalImportedAmount, lang)}
              </p>
            </div>
          </div>

          {/* Preview Table */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-bold text-[#064E3B]">
                {getText(
                  lang,
                  '2. የመረጃ ቅድመ-እይታ እና የማረጋገጫ ዝርዝር',
                  '2. Live Validation Preview'
                )}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                  <span className="font-semibold">
                    {getText(lang, 'ነባር አባል ሲገኝ:', 'On Existing Match:')}
                  </span>
                  <select
                    value={duplicateMode}
                    onChange={(e) =>
                      setDuplicateMode(e.target.value as 'skip' | 'update')
                    }
                    className="px-2.5 py-1 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="update">
                      {getText(lang, 'የተመረጡ ዓምዶችን ብቻ አድስ', 'Update Mapped Non-Blank Fields')}
                    </option>
                    <option value="skip">
                      {getText(lang, 'ዝለል (Skip)', 'Skip Existing')}
                    </option>
                  </select>
                </label>

                <button
                  type="button"
                  disabled={
                    stats.validCount === 0 &&
                    !(duplicateMode === 'update' && stats.duplicateCount > 0)
                  }
                  onClick={handleCommitMigration}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {getText(
                      lang,
                      'የተረጋገጡ መረጃዎችን አስገባ',
                      'Import / Update Records'
                    )}
                  </span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[#064E3B] font-bold">
                    <th className="py-2.5 px-2.5">#</th>
                    <th className="py-2.5 px-2.5">{getText(lang, 'ሁኔታ', 'Status')}</th>
                    <th className="py-2.5 px-2.5">{getText(lang, 'ሙሉ ስም', 'Name')}</th>
                    <th className="py-2.5 px-2.5 text-right">{getText(lang, 'መመስረቻ', 'Founding')}</th>
                    <th className="py-2.5 px-2.5 text-right">{getText(lang, '2017 ወርሃዊ', '2017 Mo')}</th>
                    <th className="py-2.5 px-2.5 text-right">{getText(lang, '2018+ ወርሃዊ', '2018+ Mo')}</th>
                    <th className="py-2.5 px-2.5 text-right">{getText(lang, 'ድንኳን', 'Tent')}</th>
                    <th className="py-2.5 px-2.5 text-right">{getText(lang, 'ወንበር', 'Chair')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visiblePreview.map((item) => {
                    const hasErr = item.errors.length > 0 || item.isDuplicateInFile;
                    return (
                      <tr
                        key={item.rowNumber}
                        className={
                          hasErr
                            ? 'bg-red-50/50'
                            : item.isDuplicateDb
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/60'
                        }
                      >
                        <td className="py-2 px-2.5 font-mono text-slate-500">
                          {item.rowNumber}
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          {hasErr ? (
                            <span className="font-bold text-red-700">
                              {item.isDuplicateInFile
                                ? getText(lang, 'በፋይል ተደጋግሟል', 'File Dup')
                                : item.errors[0]}
                            </span>
                          ) : item.isDuplicateDb ? (
                            <span className="font-bold text-[#D97706]">
                              {duplicateMode === 'update'
                                ? getText(lang, 'ይታደሳል', 'Will Update')
                                : getText(lang, 'ተመሳሳይ (ይዘለላል)', 'Skip')}
                            </span>
                          ) : (
                            <span className="font-bold text-[#047857]">
                              {getText(lang, 'ዝግጁ', 'New Ready')}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-semibold text-slate-900">
                          {getText(
                            lang,
                            item.parsedRow.fullNameAm,
                            item.parsedRow.fullNameEn
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono">
                          {item.parsedRow.foundingPaid ?? '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono">
                          {item.parsedRow.paid2017Monthly ?? '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono">
                          {item.parsedRow.paid2018Monthly ?? '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono">
                          {item.parsedRow.tentPaid ?? '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono">
                          {item.parsedRow.chairPaid ?? '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {previewRows.length > 25 && (
              <button
                type="button"
                onClick={() => setShowAllPreview((v) => !v)}
                className="text-xs font-semibold text-[#064E3B] hover:underline cursor-pointer"
              >
                {showAllPreview
                  ? getText(lang, 'የመጀመሪያዎቹን 25 ብቻ አሳይ', 'Show first 25 rows')
                  : getText(
                      lang,
                      `ሁሉንም ${previewRows.length} ረድፎች አሳይ`,
                      `Show all ${previewRows.length} rows`
                    )}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
