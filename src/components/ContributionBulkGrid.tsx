import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Save,
  Search,
  Table2,
} from 'lucide-react';
import {
  ContributionLedger,
  ContributionStatus,
  EdirState,
  Language,
  MemberRecord,
} from '../types';
import { COPY, formatETB, getText } from '../i18n';
import {
  allocateMonthlyPayments,
  compareEcMonthKeys,
  computeContributionBreakdown,
  computeMemberFinancials,
  getEffectiveBillingConfig,
  getMemberContributionLedger,
} from '../utils/billing';
import { downloadCsvUtf8 } from '../utils/exportUtils';

interface ContributionBulkGridProps {
  lang: Language;
  state: EdirState;
  readOnly?: boolean;
  onBulkSaveContributions?: (
    updates: { memberId: string; contributions: ContributionLedger }[]
  ) => void;
  onOpenMemberEdit?: (member: MemberRecord) => void;
  onNotice?: (msg: string) => void;
}

export const ContributionBulkGrid: React.FC<ContributionBulkGridProps> = ({
  lang,
  state,
  readOnly = false,
  onBulkSaveContributions,
  onOpenMemberEdit,
  onNotice,
}) => {
  const effectiveConfig = useMemo(
    () => getEffectiveBillingConfig(state.billingConfig),
    [state.billingConfig]
  );
  const targets = effectiveConfig.contributionTargets!;

  const sortedActiveMonths = useMemo(
    () => [...effectiveConfig.activeBillingMonths].sort(compareEcMonthKeys),
    [effectiveConfig.activeBillingMonths]
  );
  const months2017 = useMemo(
    () => sortedActiveMonths.filter((m) => /^EC-2017-/i.test(m)),
    [sortedActiveMonths]
  );
  const months2018Plus = useMemo(
    () => sortedActiveMonths.filter((m) => !/^EC-2017-/i.test(m)),
    [sortedActiveMonths]
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ContributionStatus>('all');
  const [showGrid, setShowGrid] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ContributionLedger>>({});

  const getDraftMember = (m: MemberRecord): MemberRecord => {
    const draft = drafts[m.id];
    if (!draft) return m;
    return { ...m, contributions: draft };
  };

  const rowsWithBreakdown = useMemo(() => {
    return state.members.map((m) => {
      const effectiveMember = getDraftMember(m);
      const breakdown = computeContributionBreakdown(effectiveMember, effectiveConfig);
      const fin = computeMemberFinancials(effectiveMember, {
        ...state,
        billingConfig: effectiveConfig,
      });
      return {
        member: effectiveMember,
        breakdown,
        autoPenaltyDue: fin.autoPenaltyDue,
        penalizedCount: fin.penalizedMonths.length,
        isDirty: Boolean(drafts[m.id]),
      };
    });
  }, [state, drafts, effectiveConfig]);

  const aggregateStats = useMemo(() => {
    let totalCollected = 0;
    let totalRemaining = 0;
    let totalCredit = 0;
    let fullCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;

    for (const r of rowsWithBreakdown) {
      totalCollected += r.breakdown.totalPaid;
      totalRemaining += r.breakdown.totalRemaining;
      totalCredit += r.breakdown.totalCredit;
      if (r.breakdown.overallStatus === 'paid_full') fullCount++;
      else if (r.breakdown.overallStatus === 'partial') partialCount++;
      else unpaidCount++;
    }
    return {
      totalCollected,
      totalRemaining,
      totalCredit,
      fullCount,
      partialCount,
      unpaidCount,
    };
  }, [rowsWithBreakdown]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rowsWithBreakdown.filter(({ member, breakdown }) => {
      if (statusFilter !== 'all' && breakdown.overallStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        member.fullNameAm.toLowerCase().includes(q) ||
        member.fullNameEn.toLowerCase().includes(q) ||
        member.memberCode.toLowerCase().includes(q) ||
        member.phone.toLowerCase().includes(q)
      );
    });
  }, [rowsWithBreakdown, search, statusFilter]);

  const updateMemberDraft = (
    member: MemberRecord,
    updater: (ledger: ContributionLedger) => ContributionLedger
  ) => {
    if (readOnly) return;
    setDrafts((prev) => {
      const current = prev[member.id] || getMemberContributionLedger(member, effectiveConfig);
      return {
        ...prev,
        [member.id]: updater(current),
      };
    });
  };

  const dirtyCount = readOnly ? 0 : Object.keys(drafts).length;

  const handleSaveBatch = () => {
    if (readOnly || !onBulkSaveContributions || dirtyCount === 0) return;
    const updates = Object.entries(drafts).map(([memberId, contributions]) => ({
      memberId,
      contributions: {
        ...contributions,
        lastUpdatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      },
    }));
    onBulkSaveContributions(updates);
    setDrafts({});
    onNotice?.(
      getText(
        lang,
        `የ ${updates.length} አባላት የመዋጮ መረጃ በተሳካ ሁኔታ ተቀምጧል።`,
        `Saved contribution ledger updates for ${updates.length} member(s).`
      )
    );
  };

  const buildExportData = () => {
    const headers = [
      getText(lang, 'መለያ', 'Member Code'),
      getText(lang, 'ሙሉ ስም', 'Full Name'),
      getText(lang, `መመስረቻ (${targets.foundingFee})`, `Founding (${targets.foundingFee})`),
      getText(lang, '2017 ወርሃዊ (900)', '2017 Monthly (900)'),
      getText(
        lang,
        `2018+ ወርሃዊ (${rowsWithBreakdown[0]?.breakdown.monthly2018Plus.target || 0})`,
        `2018+ Monthly (${rowsWithBreakdown[0]?.breakdown.monthly2018Plus.target || 0})`
      ),
      getText(lang, `ድንኳን (${targets.tentFee})`, `Tent (${targets.tentFee})`),
      getText(lang, `ወንበር (${targets.chairFee})`, `Chair (${targets.chairFee})`),
      getText(lang, 'ጠቅላላ የተከፈለ', 'Total Paid'),
      getText(lang, 'ቀሪ ዕዳ', 'Remaining Due'),
      getText(lang, 'የ2019+ ቅጣት', 'EC 2019+ Penalty'),
      getText(lang, 'ትርፍ ክፍያ', 'Overpayment Credit'),
      getText(lang, 'ሁኔታ', 'Status'),
    ];
    const rows = filteredRows.map(({ member, breakdown, autoPenaltyDue }) => [
      member.memberCode,
      getText(lang, member.fullNameAm, member.fullNameEn),
      breakdown.founding.paid,
      breakdown.monthly2017.paid,
      breakdown.monthly2018Plus.paid,
      breakdown.tent.paid,
      breakdown.chair.paid,
      breakdown.totalPaid,
      breakdown.totalRemaining,
      autoPenaltyDue,
      breakdown.totalCredit,
      breakdown.overallStatus === 'paid_full'
        ? COPY[lang].paidFull
        : breakdown.overallStatus === 'partial'
        ? COPY[lang].partial
        : COPY[lang].unpaid,
    ]);
    return { headers, rows };
  };

  const handleExportXlsx = () => {
    const { headers, rows } = buildExportData();
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    ws['!cols'] = headers.map((h) => ({ wch: Math.max(16, h.length + 4) }));
    XLSX.utils.book_append_sheet(wb, ws, 'Contributions');
    XLSX.writeFile(
      wb,
      `aleta_wondo_edir_contributions_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const isTableVisible =
    showGrid || search.trim().length > 0 || statusFilter !== 'all' || dirtyCount > 0;

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Table2 className="w-5 h-5 text-[#064E3B]" />
            <h3 className="text-base font-bold text-[#064E3B]">
              {readOnly
                ? getText(
                    lang,
                    'የአባላት የክፍያ ዝርዝር (ለዕይታ ብቻ)',
                    'Member Contribution & Payment Ledger (Read-Only)'
                  )
                : getText(
                    lang,
                    'ፈጣን የአባላት መዋጮ መዝገብ እና የጅምላ ማስተካከያ (Grid)',
                    'Fast Member Contribution Ledger & Bulk Entry Grid'
                  )}
            </h3>
            {readOnly && (
              <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 rounded">
                {getText(lang, 'የተጠበቀ — መቀየር አይቻልም', 'Protected — View Only')}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600">
            {readOnly
              ? getText(
                  lang,
                  'ለደህንነት እና የተከፈሉ ክፍያዎች በስህተት እንዳይሰረዙ ዝርዝሩን በንባብ ብቻ መመልከት እና ወደ Excel/CSV ማውረድ ይቻላል።',
                  'For security and to prevent accidental deletion of paid dues, this payment ledger is strictly read-only (view and export only).'
                )
              : getText(
                  lang,
                  'የመመስረቻ (1,000)፣ የ2017 ወርሃዊ (100/ወር)፣ የ2018+ ወርሃዊ (200/ወር)፣ የድንኳን (3,000) እና የወንበር (1,300) ክፍያዎችን በሙሉ ወይም በከፊል በፍጥነት ያስገቡ።',
                  'Enter full, partial, or unpaid amounts inline for Founding (1,000), 2017 Monthly (100/mo), 2018+ Monthly (200/mo), Tent (3,000), and Chair (1,300).'
                )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!readOnly && dirtyCount > 0 && (
            <button
              type="button"
              onClick={handleSaveBatch}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-bold rounded-lg cursor-pointer shadow-xs"
            >
              <Save className="w-4 h-4" />
              <span>
                {getText(
                  lang,
                  `የተቀየሩትን አስቀምጥ (${dirtyCount})`,
                  `Save ${dirtyCount} Modified Row(s)`
                )}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportXlsx}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>{getText(lang, 'Excel (.xlsx)', 'Export Excel')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { headers, rows } = buildExportData();
              downloadCsvUtf8('aleta_wondo_edir_contributions', headers, rows);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Aggregate KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
          <p className="text-[11px] text-slate-500">
            {getText(lang, 'በመዝገብ የተሰበሰበ', 'Total Collected')}
          </p>
          <p className="text-lg font-bold font-mono text-[#064E3B] mt-0.5">
            {formatETB(aggregateStats.totalCollected, lang)}
          </p>
        </div>
        <div className="p-3.5 bg-amber-50/70 border border-[#D97706]/30 rounded-xl">
          <p className="text-[11px] text-[#D97706]">
            {getText(lang, 'ጠቅላላ ቀሪ ተሰብሳቢ', 'Total Remaining Due')}
          </p>
          <p className="text-lg font-bold font-mono text-[#D97706] mt-0.5">
            {formatETB(aggregateStats.totalRemaining, lang)}
          </p>
        </div>
        <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl">
          <p className="text-[11px] text-emerald-700">
            {getText(lang, 'ጠቅላላ ትርፍ ክፍያ (Credit)', 'Total Credit / Overpaid')}
          </p>
          <p className="text-lg font-bold font-mono text-emerald-800 mt-0.5">
            {formatETB(aggregateStats.totalCredit, lang)}
          </p>
        </div>
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
          <p className="text-[11px] text-slate-500">
            {getText(lang, 'የአባላት ክፍያ ሁኔታ', 'Standing Breakdown')}
          </p>
          <p className="text-xs font-mono font-bold text-slate-800 mt-1">
            <span className="text-[#047857]">{aggregateStats.fullCount}</span>{' '}
            {getText(lang, 'ሙሉ', 'Full')} ·{' '}
            <span className="text-[#D97706]">{aggregateStats.partialCount}</span>{' '}
            {getText(lang, 'ከፊል', 'Part')} ·{' '}
            <span className="text-slate-600">{aggregateStats.unpaidCount}</span>{' '}
            {getText(lang, 'ያልተከፈለ', 'Unpaid')}
          </p>
        </div>
      </div>

      {/* Controls: Search, Status Filter, View/Hide Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={COPY[lang].searchPlaceholder}
              className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | ContributionStatus)
            }
            className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
          >
            <option value="all">{getText(lang, 'ሁሉም አባላት', 'All Members')}</option>
            <option value="paid_full">{COPY[lang].paidFull}</option>
            <option value="partial">{COPY[lang].partial}</option>
            <option value="unpaid">{COPY[lang].unpaid}</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => setShowGrid((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-bold rounded-lg cursor-pointer shrink-0"
        >
          {isTableVisible ? (
            <EyeOff className="w-3.5 h-3.5" />
          ) : (
            <Eye className="w-3.5 h-3.5" />
          )}
          <span>
            {isTableVisible
              ? getText(lang, 'የመዋጮ ሰንጠረዥ ደብቅ', 'Hide Ledger Grid')
              : getText(
                  lang,
                  `የመዋጮ ሰንጠረዥ ክፈት (${state.members.length})`,
                  `Open Contribution Grid (${state.members.length})`
                )}
          </span>
        </button>
      </div>

      {/* Inline Bulk Spreadsheet Grid */}
      {isTableVisible && (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[#064E3B] font-bold">
                <th className="py-2.5 px-2.5 whitespace-nowrap">
                  {getText(lang, 'አባል', 'Member')}
                </th>
                <th className="py-2.5 px-2 whitespace-nowrap">
                  {getText(lang, `መመስረቻ (${targets.foundingFee})`, `Founding (${targets.foundingFee})`)}
                </th>
                <th className="py-2.5 px-2 whitespace-nowrap">
                  {getText(lang, '2017 ወርሃዊ (900)', '2017 Mo (900)')}
                </th>
                <th className="py-2.5 px-2 whitespace-nowrap">
                  {getText(lang, '2018+ ወርሃዊ (200/ወር)', '2018+ Mo (200/mo)')}
                </th>
                <th className="py-2.5 px-2 whitespace-nowrap">
                  {getText(lang, `ድንኳን (${targets.tentFee})`, `Tent (${targets.tentFee})`)}
                </th>
                <th className="py-2.5 px-2 whitespace-nowrap">
                  {getText(lang, `ወንበር (${targets.chairFee})`, `Chair (${targets.chairFee})`)}
                </th>
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">
                  {getText(lang, 'የተከፈለ / ቀሪ', 'Paid / Due')}
                </th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">
                  {getText(lang, 'ቅጣት (2019+)', 'Penalty')}
                </th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">
                  {getText(lang, 'ሁኔታ', 'Status')}
                </th>
                {onOpenMemberEdit && (
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    {getText(lang, 'ወራት', 'Months')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-6 text-center text-slate-500">
                    {COPY[lang].noRecords}
                  </td>
                </tr>
              ) : (
                filteredRows.map(({ member, breakdown, autoPenaltyDue, penalizedCount, isDirty }) => (
                  <tr
                    key={member.id}
                    className={
                      isDirty
                        ? 'bg-amber-50/60'
                        : 'hover:bg-slate-50/70'
                    }
                  >
                    <td className="py-2 px-2.5 min-w-[155px]">
                      <p className="font-bold text-slate-900 truncate max-w-[170px]">
                        {getText(lang, member.fullNameAm, member.fullNameEn)}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500">
                        {member.memberCode}
                      </p>
                    </td>

                    {/* Founding */}
                    <td className="py-2 px-2">
                      {readOnly ? (
                        <span className="font-mono font-semibold text-slate-800">
                          {breakdown.founding.paid.toLocaleString()}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={breakdown.founding.paid}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                foundingPaid: val,
                              }));
                            }}
                            className="w-16 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                foundingPaid:
                                  l.foundingPaid >= targets.foundingFee
                                    ? 0
                                    : targets.foundingFee,
                              }))
                            }
                            title={getText(lang, 'በሙሉ / 0', 'Toggle Full / 0')}
                            className={`p-1 rounded cursor-pointer ${
                              breakdown.founding.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* 2017 Monthly */}
                    <td className="py-2 px-2">
                      {readOnly ? (
                        <span className="font-mono font-semibold text-slate-800">
                          {breakdown.monthly2017.paid.toLocaleString()}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={breakdown.monthly2017.paid}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                monthlyPayments: allocateMonthlyPayments(
                                  months2017,
                                  effectiveConfig,
                                  val,
                                  l.monthlyPayments
                                ),
                              }));
                            }}
                            className="w-16 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                monthlyPayments: allocateMonthlyPayments(
                                  months2017,
                                  effectiveConfig,
                                  breakdown.monthly2017.status === 'paid_full'
                                    ? 0
                                    : breakdown.monthly2017.target,
                                  l.monthlyPayments
                                ),
                              }))
                            }
                            title={getText(lang, 'በሙሉ / 0', 'Toggle Full / 0')}
                            className={`p-1 rounded cursor-pointer ${
                              breakdown.monthly2017.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* 2018+ Monthly */}
                    <td className="py-2 px-2">
                      {readOnly ? (
                        <span className="font-mono font-semibold text-slate-800">
                          {breakdown.monthly2018Plus.paid.toLocaleString()}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={breakdown.monthly2018Plus.paid}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                monthlyPayments: allocateMonthlyPayments(
                                  months2018Plus,
                                  effectiveConfig,
                                  val,
                                  l.monthlyPayments
                                ),
                              }));
                            }}
                            className="w-16 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                monthlyPayments: allocateMonthlyPayments(
                                  months2018Plus,
                                  effectiveConfig,
                                  breakdown.monthly2018Plus.status === 'paid_full'
                                    ? 0
                                    : breakdown.monthly2018Plus.target,
                                  l.monthlyPayments
                                ),
                              }))
                            }
                            title={getText(lang, 'በሙሉ / 0', 'Toggle Full / 0')}
                            className={`p-1 rounded cursor-pointer ${
                              breakdown.monthly2018Plus.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Tent */}
                    <td className="py-2 px-2">
                      {readOnly ? (
                        <span className="font-mono font-semibold text-slate-800">
                          {breakdown.tent.paid.toLocaleString()}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={breakdown.tent.paid}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                tentPaid: val,
                              }));
                            }}
                            className="w-16 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                tentPaid:
                                  l.tentPaid >= breakdown.tent.target
                                    ? 0
                                    : breakdown.tent.target,
                              }))
                            }
                            title={getText(lang, 'በሙሉ / 0', 'Toggle Full / 0')}
                            className={`p-1 rounded cursor-pointer ${
                              breakdown.tent.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Chair */}
                    <td className="py-2 px-2">
                      {readOnly ? (
                        <span className="font-mono font-semibold text-slate-800">
                          {breakdown.chair.paid.toLocaleString()}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={breakdown.chair.paid}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                chairPaid: val,
                              }));
                            }}
                            className="w-16 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateMemberDraft(member, (l) => ({
                                ...l,
                                chairPaid:
                                  l.chairPaid >= breakdown.chair.target
                                    ? 0
                                    : breakdown.chair.target,
                              }))
                            }
                            title={getText(lang, 'በሙሉ / 0', 'Toggle Full / 0')}
                            className={`p-1 rounded cursor-pointer ${
                              breakdown.chair.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Total Paid / Remaining */}
                    <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                      <p className="font-bold text-[#064E3B]">
                        {breakdown.totalPaid.toLocaleString()}
                      </p>
                      <p className="text-[10px]">
                        {breakdown.totalCredit > 0 ? (
                          <span className="text-emerald-700 font-bold">
                            +{breakdown.totalCredit.toLocaleString()} cr
                          </span>
                        ) : (
                          <span className="text-[#D97706]">
                            -{breakdown.totalRemaining.toLocaleString()} due
                          </span>
                        )}
                      </p>
                    </td>

                    {/* Auto Penalty (EC 2019+) */}
                    <td className="py-2 px-2 text-right font-mono whitespace-nowrap">
                      {autoPenaltyDue > 0 ? (
                        <span className="font-bold text-red-700">
                          {autoPenaltyDue.toLocaleString()} ({penalizedCount}m)
                        </span>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>

                    {/* Status */}
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded border ${
                          breakdown.overallStatus === 'paid_full'
                            ? 'bg-[#047857]/10 text-[#047857] border-[#047857]/30'
                            : breakdown.overallStatus === 'partial'
                            ? 'bg-[#F59E0B]/15 text-[#D97706] border-[#D97706]/30'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {breakdown.overallStatus === 'paid_full'
                          ? COPY[lang].paidFull
                          : breakdown.overallStatus === 'partial'
                          ? COPY[lang].partial
                          : COPY[lang].unpaid}
                      </span>
                    </td>

                    {onOpenMemberEdit && (
                      <td className="py-2 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenMemberEdit(member)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-[#064E3B] text-[11px] font-semibold rounded cursor-pointer"
                        >
                          {readOnly ? <Eye className="w-3 h-3" /> : <Edit3 className="w-3 h-3" />}
                          <span>{getText(lang, 'ዝርዝር', 'Detail')}</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
