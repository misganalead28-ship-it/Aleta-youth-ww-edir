import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import { EdirState, Language, PaymentReceipt } from '../types';
import { COPY, ORG_NAME, formatETB, formatReceiptTypeSummary, getText } from '../i18n';
import { downloadCsvUtf8 } from '../utils/exportUtils';
import { getReceiptAttachments } from '../utils/receiptUtils';
import { ReceiptAttachmentsViewer } from './ReceiptAttachmentsViewer';

interface FinancialStatementViewProps {
  lang: Language;
  state: EdirState;
  titleAm?: string;
  titleEn?: string;
}

interface StatementRow {
  receipt: PaymentReceipt;
  authorizedDate: string;
  receiptTotal: number;
  bankCommission: number;
  creditedAmount: number;
  runningBalance: number;
  attachmentCount: number;
  allRefs: string;
}

export const FinancialStatementView: React.FC<FinancialStatementViewProps> = ({
  lang,
  state,
  titleAm = 'የተፈቀዱ ክፍያዎች ስቴትመንት (Authorized Payment Statement)',
  titleEn = 'Authorized Payment Statement',
}) => {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('2024-01-01');
  const [dateTo, setDateTo] = useState('2027-12-31');
  const [inspectReceipt, setInspectReceipt] = useState<PaymentReceipt | null>(null);

  const statementRows = useMemo<StatementRow[]>(() => {
    const verified = state.paymentReceipts.filter((r) => r.status === 'verified');
    // Sort chronologically ascending to compute exact running balance
    const sortedAsc = [...verified].sort((a, b) => {
      const da = a.authorizedAtVc || a.reviewedAt || a.submittedAt || a.paymentDate || '';
      const db = b.authorizedAtVc || b.reviewedAt || b.submittedAt || b.paymentDate || '';
      if (da !== db) return da.localeCompare(db);
      return a.id.localeCompare(b.id);
    });

    let running = 0;
    const computed = sortedAsc.map((r) => {
      const atts = getReceiptAttachments(r);
      const attachmentCount = atts.length > 0 ? atts.length : 1;
      const allRefs =
        atts.length > 0
          ? Array.from(
              new Set(
                atts
                  .map((a) => a.referenceNumber || a.extractedTransactionId || '')
                  .filter(Boolean)
              )
            ).join(', ') || r.referenceNumber
          : r.referenceNumber;

      const receiptTotal =
        typeof r.receiptTotalAmount === 'number' && r.receiptTotalAmount > 0
          ? r.receiptTotalAmount
          : atts.reduce((s, a) => s + (a.receiptTotalAmount || 0), 0) || r.amount;

      const bankCommission =
        typeof r.bankCommissionAmount === 'number' && r.bankCommissionAmount >= 0
          ? r.bankCommissionAmount
          : Math.max(0, Math.round((receiptTotal - r.amount) * 100) / 100);

      running = Math.round((running + r.amount) * 100) / 100;

      return {
        receipt: r,
        authorizedDate: r.authorizedAtVc || r.reviewedAt || r.submittedAt || r.paymentDate,
        receiptTotal,
        bankCommission,
        creditedAmount: r.amount,
        runningBalance: running,
        attachmentCount,
        allRefs,
      };
    });

    // Display newest authorized entries first at the top of the statement
    return computed.reverse();
  }, [state.paymentReceipts]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return statementRows.filter((row) => {
      const d = (row.receipt.paymentDate || row.authorizedDate || '').slice(0, 10);
      if (d && (d < dateFrom || d > dateTo)) return false;
      if (!q) return true;
      return (
        row.receipt.memberNameAm.toLowerCase().includes(q) ||
        row.receipt.memberNameEn.toLowerCase().includes(q) ||
        row.receipt.memberCode.toLowerCase().includes(q) ||
        row.allRefs.toLowerCase().includes(q) ||
        row.receipt.channel.toLowerCase().includes(q) ||
        (row.receipt.authorizedByVc || row.receipt.reviewedBy || '')
          .toLowerCase()
          .includes(q)
      );
    });
  }, [statementRows, search, dateFrom, dateTo]);

  const totals = useMemo(() => {
    return filteredRows.reduce(
      (acc, r) => ({
        credited: Math.round((acc.credited + r.creditedAmount) * 100) / 100,
        commission: Math.round((acc.commission + r.bankCommission) * 100) / 100,
        receiptGross: Math.round((acc.receiptGross + r.receiptTotal) * 100) / 100,
      }),
      { credited: 0, commission: 0, receiptGross: 0 }
    );
  }, [filteredRows]);

  const handleExportCsv = () => {
    downloadCsvUtf8(
      'aleta_wondo_edir_authorized_statement',
      [
        getText(lang, 'የተፈቀደበት ቀን', 'Authorized Date'),
        getText(lang, 'የክፍያ ቀን', 'Payment Date'),
        getText(lang, 'መለያ', 'Member ID'),
        getText(lang, 'የአባል ስም', 'Member Name'),
        getText(lang, 'የክፍያ አይነት', 'Payment Type'),
        getText(lang, 'ባንክ', 'Bank'),
        getText(lang, 'FT / Ref ቁጥሮች', 'FT / Reference Nos'),
        getText(lang, 'ደረሰኞች ብዛት', 'Receipts'),
        getText(lang, 'የደረሰኝ ጠቅላላ (ብር)', 'Receipt Total (ETB)'),
        getText(lang, 'የባንክ ኮሚሽን (ብር)', 'Bank Commission (ETB)'),
        getText(lang, 'ወደ ዕድር የገባ (ብር)', 'Credited Edir Amount (ETB)'),
        getText(lang, 'ጠቅላላ ስቴትመንት ሚዛን', 'Running Balance'),
        getText(lang, 'ያጸደቀው', 'Authorized By'),
      ],
      filteredRows.map((row) => [
        row.authorizedDate,
        row.receipt.paymentDate,
        row.receipt.memberCode,
        getText(lang, row.receipt.memberNameAm, row.receipt.memberNameEn),
        formatReceiptTypeSummary(row.receipt, lang),
        row.receipt.channel,
        row.allRefs,
        row.attachmentCount,
        row.receiptTotal,
        row.bankCommission,
        row.creditedAmount,
        row.runningBalance,
        row.receipt.authorizedByVc || row.receipt.reviewedBy || '-',
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* KPI Totals Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-emerald-50/70 border border-[#047857]/25 rounded-xl p-4">
          <p className="text-xs text-slate-600">
            {getText(
              lang,
              'በስቴትመንት የገባ የተጣራ ክፍያ (ያለ ኮሚሽን)',
              'Total Credited Edir Statement Inflow'
            )}
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#064E3B]">
            {formatETB(totals.credited, lang)}
          </p>
        </div>
        <div className="bg-amber-50/60 border border-[#D97706]/25 rounded-xl p-4">
          <p className="text-xs text-slate-600">
            {getText(lang, 'ጠቅላላ የባንክ ኮሚሽን (ተቀናሽ ያልሆነ)', 'Total Bank Commission Paid')}
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#D97706]">
            {formatETB(totals.commission, lang)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-600">
            {getText(
              lang,
              'በደረሰኞች የተከፈለ ጠቅላላ (ኮሚሽን ጨምሮ)',
              'Gross Bank Receipt Volume'
            )}
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatETB(totals.receiptGross, lang)}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({filteredRows.length})
            </span>
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#064E3B]" />
            <h3 className="text-sm font-bold text-[#064E3B]">
              {getText(lang, titleAm, titleEn)}
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{COPY[lang].printPdf}</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{COPY[lang].exportCsv}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={getText(
                lang,
                'በአባል ስም፣ መለያ፣ FT ወይም ፈቃጅ ይፈልጉ...',
                'Search member, code, FT ref, or authorizer...'
              )}
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
          </div>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
          />
        </div>
      </div>

      {/* Statement Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 print-card space-y-4">
        <div className="hidden print:flex items-center justify-between pb-3 border-b border-slate-200">
          <div>
            <p className="text-sm font-bold text-[#064E3B]">{ORG_NAME.am}</p>
            <p className="text-xs text-slate-600">{getText(lang, titleAm, titleEn)}</p>
          </div>
          <p className="text-xs font-mono text-slate-600">
            {new Date().toISOString().slice(0, 10)}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[#064E3B] font-bold">
                <th className="py-2.5 px-3 whitespace-nowrap">
                  {getText(lang, 'ቀን', 'Date')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap">
                  {getText(lang, 'አባል', 'Member')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap">
                  {getText(lang, 'የክፍያ አይነት', 'Payment Type')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap">
                  {getText(lang, 'ባንክ እና FT / Ref', 'Bank & FT / Refs')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">
                  {getText(lang, 'የደረሰኝ ጠቅላላ', 'Receipt Total')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">
                  {getText(lang, 'የባንክ ኮሚሽን', 'Bank Fee')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">
                  {getText(lang, 'የዕድር ክፍያ (የተመዘገበ)', 'Credited Edir')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">
                  {getText(lang, 'ሚዛን', 'Balance')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap">
                  {getText(lang, 'አውቶራይዝ ያደረገው', 'Authorized By')}
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap no-print">
                  {getText(lang, 'ደረሰኞች', 'Receipts')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    {getText(
                      lang,
                      'እስካሁን አውቶራይዝ ተደርጎ ስቴትመንት ላይ የተቀመጠ ክፍያ የለም።',
                      'No authorized payments recorded on the statement yet.'
                    )}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.receipt.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-700">
                      <div>{row.authorizedDate}</div>
                      {row.receipt.paymentDate && row.receipt.paymentDate !== row.authorizedDate && (
                        <div className="text-[10px] text-slate-400">
                          {getText(lang, 'ክፍያ፡ ', 'Paid: ')}
                          {row.receipt.paymentDate}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">
                        {getText(lang, row.receipt.memberNameAm, row.receipt.memberNameEn)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {row.receipt.memberCode}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {formatReceiptTypeSummary(row.receipt, lang)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                      <div className="flex items-center gap-1.5">
                        <span className="font-sans font-semibold text-[#064E3B]">
                          {row.receipt.channel}
                        </span>
                        <span className="px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px]">
                          {row.attachmentCount}{' '}
                          {getText(lang, 'ደረሰኝ', row.attachmentCount > 1 ? 'files' : 'file')}
                        </span>
                      </div>
                      <div className="text-slate-500 truncate max-w-[180px]" title={row.allRefs}>
                        {row.allRefs}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700">
                      {formatETB(row.receiptTotal, lang)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#D97706]">
                      {formatETB(row.bankCommission, lang)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right font-bold text-[#047857]">
                      {formatETB(row.creditedAmount, lang)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right font-semibold text-[#064E3B]">
                      {formatETB(row.runningBalance, lang)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                        <span>
                          {row.receipt.authorizedByVc || row.receipt.reviewedBy || '-'}
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 no-print">
                      <button
                        type="button"
                        onClick={() => setInspectReceipt(row.receipt)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#064E3B]/25 bg-emerald-50/70 hover:bg-emerald-100 text-[#064E3B] text-[11px] font-semibold rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <Receipt className="w-3 h-3" />
                        <span>
                          {getText(
                            lang,
                            `እይ (${row.attachmentCount})`,
                            `View (${row.attachmentCount})`
                          )}
                        </span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inspect All Receipts Modal for a Statement Entry */}
      {inspectReceipt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4"
          onClick={() => setInspectReceipt(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h4 className="text-base font-bold text-[#064E3B]">
                  {getText(lang, inspectReceipt.memberNameAm, inspectReceipt.memberNameEn)} (
                  {inspectReceipt.memberCode})
                </h4>
                <p className="text-xs text-slate-600 mt-0.5">
                  {formatReceiptTypeSummary(inspectReceipt, lang)} ·{' '}
                  <span className="text-[#047857] font-semibold">
                    {COPY[lang].verified}
                    {inspectReceipt.authorizedByVc || inspectReceipt.reviewedBy
                      ? ` — ${inspectReceipt.authorizedByVc || inspectReceipt.reviewedBy}`
                      : ''}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectReceipt(null)}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ReceiptAttachmentsViewer lang={lang} receipt={inspectReceipt} />
          </div>
        </div>
      )}
    </div>
  );
};
