import React, { useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BellRing,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Landmark,
  Plus,
  Receipt,
  Search,
  Table2,
  XCircle,
} from 'lucide-react';
import {
  BankReconciliation,
  DisbursementCategory,
  DisbursementRequest,
  EdirAsset,
  EdirState,
  Language,
  MemberRecord,
  ReceiptAttachmentItem,
  SpecialContribution,
} from '../types';
import { COPY, formatETB, formatReceiptTypeSummary, getText } from '../i18n';
import { computeTreasurySummary } from '../utils/billing';
import { evaluateReceiptPaidToAuthorization, getReceiptAttachments } from '../utils/receiptUtils';
import { ContributionBulkGrid } from './ContributionBulkGrid';
import { EditMemberModal } from './EditMemberModal';
import { ReceiptAttachmentsViewer } from './ReceiptAttachmentsViewer';
import { FinancialStatementView } from './FinancialStatementView';

type CashierTab =
  | 'verify_receipts'
  | 'contribution_ledger'
  | 'execute_payouts'
  | 'bank_reconciliation';

interface CashierModuleProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  onVerifyReceipt: (
    receiptId: string,
    decision: 'verified' | 'rejected',
    note?: string
  ) => void;
  onUpdateReceiptExtraction?: (
    receiptId: string,
    updatedAttachments: ReceiptAttachmentItem[]
  ) => void;
  onCreateSpecialContribution: (
    sc: Omit<SpecialContribution, 'id' | 'createdAt' | 'paidMemberIds'>
  ) => void;
  onCreateDisbursement: (
    req: Omit<DisbursementRequest, 'id' | 'status' | 'createdAt'>
  ) => void;
  onExecuteDisbursement: (disbId: string, payoutRef: string) => void;
  onSaveReconciliation: (
    rec: Omit<BankReconciliation, 'id' | 'createdAt'>
  ) => void;
  onSendPaymentReminder?: (target: 'all_overdue' | string) => number;
}

export const CashierModule: React.FC<CashierModuleProps> = ({
  lang,
  currentUser,
  state,
  onVerifyReceipt,
  onUpdateReceiptExtraction,
  onCreateSpecialContribution,
  onCreateDisbursement,
  onExecuteDisbursement,
  onSaveReconciliation,
  onSendPaymentReminder,
}) => {
  const [tab, setTab] = useState<CashierTab>('verify_receipts');
  const [feedback, setFeedback] = useState('');
  const [inspectMember, setInspectMember] = useState<MemberRecord | null>(null);

  // Verify receipts (No unsolicited list!)
  const [receiptSearch, setReceiptSearch] = useState('');
  const [showReceiptsList, setShowReceiptsList] = useState(false);
  const [openSingleReceipt, setOpenSingleReceipt] = useState(false);
  const [receiptsSubView, setReceiptsSubView] = useState<'pending_queue' | 'statement'>('pending_queue');
  const [expandedListReceiptId, setExpandedListReceiptId] = useState<string | null>(null);
  const [showSpecialForm, setShowSpecialForm] = useState(false);
  const [spCat, setSpCat] = useState<SpecialContribution['category']>('tents');
  const [spTitleAm, setSpTitleAm] = useState('');
  const [spTitleEn, setSpTitleEn] = useState('');
  const [spAmount, setSpAmount] = useState(500);
  const [spDue, setSpDue] = useState('2026-12-20');

  // Execute disbursements & request asset purchase / misc expense
  const [payoutRefMap, setPayoutRefMap] = useState<Record<string, string>>({});
  const [showDisbList, setShowDisbList] = useState(false);
  const [openSingleDisb, setOpenSingleDisb] = useState(false);
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [expCategory, setExpCategory] = useState<
    Extract<DisbursementCategory, 'asset_purchase' | 'misc_expense'>
  >('asset_purchase');
  const [expAssetId, setExpAssetId] = useState<string>(
    state.assets[0]?.id || 'new'
  );
  const [expNewAssetAm, setExpNewAssetAm] = useState('');
  const [expNewAssetEn, setExpNewAssetEn] = useState('');
  const [expAssetCat, setExpAssetCat] =
    useState<EdirAsset['category']>('tent');
  const [expAssetQty, setExpAssetQty] = useState(1);
  const [expTitleAm, setExpTitleAm] = useState('');
  const [expTitleEn, setExpTitleEn] = useState('');
  const [expAmount, setExpAmount] = useState(0);
  const [expReason, setExpReason] = useState('');

  // Bank reconciliation
  const treasury = computeTreasurySummary(state);
  const [bankBal, setBankBal] = useState<number>(
    treasury.systemCalculatedCashBalance
  );
  const [bankBalEdited, setBankBalEdited] = useState(false);
  const effectiveBankBal = bankBalEdited
    ? bankBal
    : treasury.systemCalculatedCashBalance;
  const [bankName, setBankName] = useState('Commercial Bank of Ethiopia');
  const [acctLast4, setAcctLast4] = useState('8412');
  const [reconPeriod, setReconPeriod] = useState('November 2026');
  const [reconNotes, setReconNotes] = useState('');
  const [showReconList, setShowReconList] = useState(false);

  const pendingReceipts = state.paymentReceipts.filter(
    (r) => r.status === 'pending'
  );
  const verifiedReceiptsCount = state.paymentReceipts.filter(
    (r) => r.status === 'verified'
  ).length;
  const authorizedPayouts = state.disbursements.filter(
    (d) => d.status === 'authorized_for_cashier'
  );
  const variance = effectiveBankBal - treasury.systemCalculatedCashBalance;

  // Strictly pending-only: once authorized or rejected, receipts immediately disappear from this screen and record on Statement
  const searchedReceipts = pendingReceipts.filter((r) => {
    const q = receiptSearch.trim().toLowerCase();
    if (!q) return true;
    const attRefs = getReceiptAttachments(r)
      .map((a) => `${a.referenceNumber || ''} ${a.extractedTransactionId || ''}`)
      .join(' ')
      .toLowerCase();
    return (
      r.memberNameAm.toLowerCase().includes(q) ||
      r.memberNameEn.toLowerCase().includes(q) ||
      r.memberCode.toLowerCase().includes(q) ||
      r.referenceNumber.toLowerCase().includes(q) ||
      attRefs.includes(q)
    );
  });

  const buttons: {
    id: CashierTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    {
      id: 'verify_receipts',
      label: getText(lang, 'ደረሰኝ ማረጋገጫ', 'Verify Receipts'),
      icon: <Receipt className="w-4 h-4" />,
      badge: pendingReceipts.length,
    },
    {
      id: 'contribution_ledger',
      label: getText(lang, 'የመዋጮ መዝገብ', 'Contribution Ledger'),
      icon: <Table2 className="w-4 h-4" />,
    },
    {
      id: 'execute_payouts',
      label: getText(lang, 'ክፍያ መፈጸም', 'Execute Payouts'),
      icon: <Banknote className="w-4 h-4" />,
      badge: authorizedPayouts.length,
    },
    {
      id: 'bank_reconciliation',
      label: getText(lang, 'የባንክ ባላንስ ግምገማ', 'Bank Reconciliation'),
      icon: <Landmark className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* 4 Exclusive Cashier Action Buttons */}
      <nav
        aria-label="Cashier Actions"
        className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {buttons.map((btn) => {
          const active = tab === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => {
                setTab(btn.id);
                setFeedback('');
              }}
              className={`inline-flex items-center justify-between gap-2 px-4 py-3 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                active
                  ? 'bg-[#064E3B] text-white'
                  : 'bg-white text-[#064E3B] border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <span className={active ? 'text-[#F59E0B]' : 'text-[#047857]'}>
                  {btn.icon}
                </span>
                <span className="truncate">{btn.label}</span>
              </span>
              {typeof btn.badge === 'number' && btn.badge > 0 && (
                <span
                  className={`px-2 py-0.5 text-[11px] font-mono rounded shrink-0 ${
                    active
                      ? 'bg-[#F59E0B] text-[#064E3B]'
                      : 'bg-[#F59E0B]/20 text-[#D97706]'
                  }`}
                >
                  {btn.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {feedback && (
        <div className="p-3.5 bg-[#047857]/10 border border-[#047857]/30 rounded-lg text-xs font-semibold text-[#064E3B]">
          {feedback}
        </div>
      )}

      {/* 1. VERIFY MEMBER PAYMENT RECEIPTS */}
      {tab === 'verify_receipts' && (
        <div className="space-y-6">
          {receiptsSubView === 'pending_queue' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 no-print">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">
                  {getText(lang, 'ማረጋገጫ የሚጠብቁ ደረሰኞች', 'Pending Receipt Verifications')}
                </p>
                <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#D97706]">
                  {pendingReceipts.length}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">
                  {getText(lang, 'ጠቅላላ የባንክ ባላንስ (በመዝገብ የተሰበሰበ ጨምሮ)', 'Total Bank Balance (Incl. Ledger)')}
                </p>
                <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#064E3B]">
                  {formatETB(treasury.systemCalculatedCashBalance, lang)}
                </p>
              </div>
            </div>
          )}

          {/* Sub-view switcher: Pending Queue vs Authorized Statement */}
          <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 gap-1 no-print">
            <button
              type="button"
              onClick={() => setReceiptsSubView('pending_queue')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                receiptsSubView === 'pending_queue'
                  ? 'bg-[#064E3B] text-white'
                  : 'text-[#064E3B] hover:bg-slate-50'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>
                {getText(
                  lang,
                  `ማረጋገጫ የሚጠብቁ (${pendingReceipts.length})`,
                  `Pending Queue (${pendingReceipts.length})`
                )}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setReceiptsSubView('statement')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                receiptsSubView === 'statement'
                  ? 'bg-[#064E3B] text-white'
                  : 'text-[#064E3B] hover:bg-slate-50'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>
                {getText(
                  lang,
                  `ስቴትመንት — የተፈቀዱ ክፍያዎች (${verifiedReceiptsCount})`,
                  `Authorized Statement (${verifiedReceiptsCount})`
                )}
              </span>
            </button>
          </div>

          {receiptsSubView === 'statement' ? (
            <FinancialStatementView lang={lang} state={state} />
          ) : (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={receiptSearch}
                    onChange={(e) => setReceiptSearch(e.target.value)}
                    placeholder={getText(
                      lang,
                      'በስም፣ በመለያ ወይም በFT Ref ይፈልጉ...',
                      'Search pending receipt by member or FT ref...'
                    )}
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {onSendPaymentReminder && (
                    <button
                      type="button"
                      onClick={() => {
                        const sentCount = onSendPaymentReminder('all_overdue');
                        setFeedback(
                          sentCount > 0
                            ? getText(
                                lang,
                                `ለ ${sentCount} ያልከፈሉ / ቅጣት ላለባቸው አባላት የክፍያ ማሳወቂያ (In-App / Push — ያለ ኢሜይል) ተልኳል።`,
                                `Sent in-app & push payment/penalty reminder to ${sentCount} member(s) with unpaid dues (zero email sent).`
                              )
                            : getText(
                                lang,
                                'በአሁኑ ጊዜ ቀሪ ወርሃዊ ክፍያ ወይም ቅጣት ያለበት አባል የለም።',
                                'No members currently have unpaid monthly dues or penalties.'
                              )
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5 text-[#F59E0B]" />
                      <span>
                        {getText(
                          lang,
                          'የክፍያ/ቅጣት ማሳወቂያ ላክ (Push)',
                          'Send Payment Reminder (Push)'
                        )}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSpecialForm((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{getText(lang, 'ልዩ መዋጮ ክፈት', 'New Special Levy')}</span>
                  </button>
                  {pendingReceipts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOpenSingleReceipt((v) => !v)}
                      className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {openSingleReceipt
                        ? getText(lang, 'ዝጋ', 'Close Item')
                        : getText(lang, 'ቀጣይ ደረሰኝ ክፈት', 'Open Next Receipt')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowReceiptsList((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {showReceiptsList ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {showReceiptsList
                        ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                        : getText(lang, 'ዝርዝር አሳይ', 'View List')}
                    </span>
                  </button>
                </div>
              </div>

              {showSpecialForm && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!spTitleAm.trim() && !spTitleEn.trim()) return;
                    onCreateSpecialContribution({
                      category: spCat,
                      titleAm: spTitleAm.trim() || spTitleEn.trim(),
                      titleEn: spTitleEn.trim() || spTitleAm.trim(),
                      amount: spAmount,
                      dueDate: spDue,
                      createdBy: currentUser.fullNameEn,
                    });
                    setSpTitleAm('');
                    setSpTitleEn('');
                    setShowSpecialForm(false);
                    setFeedback(
                      getText(
                        lang,
                        'አዲስ ልዩ መዋጮ ተለጥፏል።',
                        'Special contribution published.'
                      )
                    );
                  }}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
                >
                  <select
                    value={spCat}
                    onChange={(e) =>
                      setSpCat(e.target.value as SpecialContribution['category'])
                    }
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="wedding">{getText(lang, 'ሰርግ', 'Wedding')}</option>
                    <option value="bereavement">{getText(lang, 'ሀዘን', 'Bereavement')}</option>
                    <option value="tents">{getText(lang, 'ድንኳን', 'Tents')}</option>
                    <option value="chairs">{getText(lang, 'ወንበር', 'Chairs')}</option>
                    <option value="other">{getText(lang, 'ሌላ', 'Other')}</option>
                  </select>
                  <input
                    type="text"
                    placeholder={getText(lang, 'ርዕስ (አማርኛ)', 'Title (Amharic)')}
                    value={spTitleAm}
                    onChange={(e) => setSpTitleAm(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                  <input
                    type="number"
                    min={10}
                    value={spAmount}
                    onChange={(e) => setSpAmount(Number(e.target.value))}
                    className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  />
                  <input
                    type="date"
                    value={spDue}
                    onChange={(e) => setSpDue(e.target.value)}
                    className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    {COPY[lang].submit}
                  </button>
                </form>
              )}

              {pendingReceipts.length === 0 && (
                <p className="text-xs text-slate-500">
                  {getText(
                    lang,
                    'ማረጋገጫ የሚጠብቅ ደረሰኝ የለም። የተፈቀዱ ክፍያዎች ከስክሪን ጠፍተው ስቴትመንት ላይ ተቀምጠዋል።',
                    'No pending payment receipts. Verified payments are recorded on the Statement.'
                  )}
                </p>
              )}

              {openSingleReceipt && pendingReceipts[0] && (() => {
                const singlePaidToAuth = evaluateReceiptPaidToAuthorization(pendingReceipts[0], state);
                return (
                <div className="p-5 border border-[#064E3B]/20 rounded-xl space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-bold text-[#064E3B]">
                        {getText(
                          lang,
                          pendingReceipts[0].memberNameAm,
                          pendingReceipts[0].memberNameEn
                        )}{' '}
                        ({pendingReceipts[0].memberCode})
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5 font-mono">
                        {formatETB(pendingReceipts[0].amount, lang)} ·{' '}
                        <span className="font-sans font-bold text-[#D97706]">
                          {formatReceiptTypeSummary(pendingReceipts[0], lang)}
                        </span>{' '}
                        · {pendingReceipts[0].channel} · Ref:{' '}
                        {pendingReceipts[0].referenceNumber} ·{' '}
                        {pendingReceipts[0].paymentDate}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!singlePaidToAuth.canAuthorize}
                        onClick={() => {
                          if (!singlePaidToAuth.canAuthorize) return;
                          onVerifyReceipt(pendingReceipts[0].id, 'verified');
                          setFeedback(
                            getText(
                              lang,
                              'ደረሰኙ አውቶራይዝ ተደርጎ ከስክሪን ጠፍቷል፤ ስቴትመንት ላይም ተቀምጧል።',
                              'Payment authorized, removed from queue, and saved to Statement.'
                            )
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{getText(lang, 'አረጋግጥ እና ፍቀድ', 'Verify & Authorize')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onVerifyReceipt(
                            pendingReceipts[0].id,
                            'rejected',
                            singlePaidToAuth.hasMismatch
                              ? getText(lang, singlePaidToAuth.reasonAm, singlePaidToAuth.reasonEn)
                              : undefined
                          );
                          setFeedback(
                            getText(
                              lang,
                              'ደረሰኙ ውድቅ ተደርጎ ከዝርዝሩ ተነስቷል።',
                              'Payment receipt rejected and removed from queue.'
                            )
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold rounded-lg cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{COPY[lang].reject}</span>
                      </button>
                    </div>
                  </div>
                  {!singlePaidToAuth.canAuthorize && (
                    <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-800 font-bold flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                      <span>{getText(lang, singlePaidToAuth.reasonAm, singlePaidToAuth.reasonEn)}</span>
                    </div>
                  )}
                  <ReceiptAttachmentsViewer
                    lang={lang}
                    receipt={pendingReceipts[0]}
                    state={state}
                    onUpdateReceiptExtraction={onUpdateReceiptExtraction}
                  />
                </div>
                );
              })()}

              {(showReceiptsList || receiptSearch.trim().length > 0) && (
                <div className="divide-y divide-slate-100 pt-2">
                  {searchedReceipts.length === 0 ? (
                    <p className="text-xs text-slate-500">{COPY[lang].noRecords}</p>
                  ) : (
                    searchedReceipts.map((r) => {
                      const attCount = getReceiptAttachments(r).length;
                      const isExpanded = expandedListReceiptId === r.id;
                      const rowPaidToAuth = evaluateReceiptPaidToAuthorization(r, state);
                      return (
                        <div key={r.id} className="py-3 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-bold text-slate-900">
                                {getText(lang, r.memberNameAm, r.memberNameEn)} ({r.memberCode}) ·{' '}
                                <span className="font-mono text-[#064E3B]">
                                  {formatETB(r.amount, lang)}
                                </span>
                              </p>
                              <p className="text-xs text-slate-600 font-mono">
                                <span className="font-sans font-bold text-[#D97706]">
                                  {formatReceiptTypeSummary(r, lang)}
                                </span>{' '}
                                · {r.channel} · Ref: {r.referenceNumber} · {r.paymentDate}
                                {attCount > 0 && (
                                  <span className="ml-1.5 px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px]">
                                    {attCount} {getText(lang, 'ደረሰኝ', attCount > 1 ? 'files' : 'file')}
                                  </span>
                                )}
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedListReceiptId(isExpanded ? null : r.id)
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>
                                  {isExpanded
                                    ? getText(lang, 'ደረሰኞችን ደብቅ', 'Hide Receipts')
                                    : getText(
                                        lang,
                                        `ደረሰኞችን እይ (${Math.max(1, attCount)})`,
                                        `Inspect Receipts (${Math.max(1, attCount)})`
                                      )}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={!rowPaidToAuth.canAuthorize}
                                onClick={() => {
                                  if (!rowPaidToAuth.canAuthorize) return;
                                  onVerifyReceipt(r.id, 'verified');
                                  setExpandedListReceiptId(null);
                                  setFeedback(
                                    getText(
                                      lang,
                                      'ደረሰኙ አውቶራይዝ ተደርጎ ከስክሪን ጠፍቷል፤ ስቴትመንት ላይም ተቀምጧል።',
                                      'Payment authorized, removed from queue, and saved to Statement.'
                                    )
                                  );
                                }}
                                className="px-3.5 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {getText(lang, 'አረጋግጥ እና ፍቀድ', 'Verify & Authorize')}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onVerifyReceipt(
                                    r.id,
                                    'rejected',
                                    rowPaidToAuth.hasMismatch
                                      ? getText(lang, rowPaidToAuth.reasonAm, rowPaidToAuth.reasonEn)
                                      : undefined
                                  );
                                  setExpandedListReceiptId(null);
                                  setFeedback(
                                    getText(
                                      lang,
                                      'ደረሰኙ ውድቅ ተደርጎ ከዝርዝሩ ተነስቷል።',
                                      'Payment receipt rejected and removed from queue.'
                                    )
                                  );
                                }}
                                className="px-3.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold rounded-lg cursor-pointer"
                              >
                                {COPY[lang].reject}
                              </button>
                            </div>
                          </div>
                          {!rowPaidToAuth.canAuthorize && (
                            <div className="p-2.5 bg-red-50 border border-red-300 rounded-lg text-[11px] text-red-800 font-bold flex items-center gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-600" />
                              <span>{getText(lang, rowPaidToAuth.reasonAm, rowPaidToAuth.reasonEn)}</span>
                            </div>
                          )}
                          {isExpanded && (
                            <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-xl">
                              <ReceiptAttachmentsViewer
                                lang={lang}
                                receipt={r}
                                compact
                                state={state}
                                onUpdateReceiptExtraction={onUpdateReceiptExtraction}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* 2. CONTRIBUTION LEDGER (READ-ONLY FOR SECURITY) */}
      {tab === 'contribution_ledger' && (
        <div className="space-y-6">
          <ContributionBulkGrid
            lang={lang}
            state={state}
            readOnly
            onOpenMemberEdit={(m) => setInspectMember(m)}
            onNotice={(msg) => setFeedback(msg)}
          />
        </div>
      )}

      {/* 3. EXECUTE AUTHORIZED DISBURSEMENTS & REQUEST EXPENSES */}
      {tab === 'execute_payouts' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(
                  lang,
                  'ለክፍያ ዝግጁ የሆኑ (በም/ሰብሳቢ ወይም በሰብሳቢ የጸደቁ)',
                  'Authorized & Ready for Payout'
                )}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#D97706]">
                {authorizedPayouts.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ጠቅላላ የተከፈሉ ጥቅማጥቅሞች እና ወጪዎች', 'Total Disbursed & Expenses')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#064E3B]">
                {formatETB(treasury.totalDisbursedOutflow, lang)}
              </p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-[#064E3B]">
                {getText(
                  lang,
                  'የተፈቀዱ ክፍያዎችን እና የግዥ/ወጪ ጥያቄዎችን መፈጸም',
                  'Execute Authorized Payouts & Request Expenses'
                )}
              </h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowExpenseForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {getText(
                      lang,
                      'የንብረት ግዥ / የተለያዩ ወጪ መጠየቂያ',
                      'Request Asset Purchase / Misc Expense'
                    )}
                  </span>
                </button>
                {authorizedPayouts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setOpenSingleDisb((v) => !v)}
                    className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    {openSingleDisb
                      ? getText(lang, 'ዝጋ', 'Close Item')
                      : getText(lang, 'ቀጣይ ክፍያ ክፈት', 'Open Next Payout')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowDisbList((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {showDisbList ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showDisbList
                      ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                      : getText(lang, 'ዝርዝር አሳይ', 'View List')}
                  </span>
                </button>
              </div>
            </div>

            {showExpenseForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (expAmount <= 0) return;
                  if (expCategory === 'asset_purchase') {
                    const existing =
                      expAssetId !== 'new'
                        ? state.assets.find((a) => a.id === expAssetId)
                        : undefined;
                    const nameAm = existing
                      ? existing.nameAm
                      : expNewAssetAm.trim() || expNewAssetEn.trim();
                    const nameEn = existing
                      ? existing.nameEn
                      : expNewAssetEn.trim() || expNewAssetAm.trim();
                    if (!nameAm && !nameEn) return;
                    onCreateDisbursement({
                      memberId: currentUser.id,
                      memberNameAm: `የዕድሩ ንብረት ግዥ — ${nameAm}`,
                      memberNameEn: `Asset Purchase — ${nameEn}`,
                      category: 'asset_purchase',
                      benefitType: `Asset Purchase: ${nameEn}`,
                      reasonAm:
                        expReason.trim() ||
                        `${nameAm} (${expAssetQty} ፍሬ) ግዥ`,
                      reasonEn:
                        expReason.trim() ||
                        `Purchase ${expAssetQty} × ${nameEn}`,
                      amount: expAmount,
                      assetId: existing ? existing.id : 'new',
                      assetNameAm: nameAm,
                      assetNameEn: nameEn,
                      assetCategory: existing ? existing.category : expAssetCat,
                      assetQuantity: Math.max(1, expAssetQty),
                      requestedBy: currentUser.fullNameEn,
                      requestedByRole: currentUser.role,
                    });
                  } else {
                    const tAm = expTitleAm.trim() || expTitleEn.trim();
                    const tEn = expTitleEn.trim() || expTitleAm.trim();
                    if (!tAm && !tEn) return;
                    onCreateDisbursement({
                      memberId: currentUser.id,
                      memberNameAm: tAm,
                      memberNameEn: tEn,
                      category: 'misc_expense',
                      benefitType: `Misc Expense: ${tEn}`,
                      reasonAm: expReason.trim() || tAm,
                      reasonEn: expReason.trim() || tEn,
                      amount: expAmount,
                      requestedBy: currentUser.fullNameEn,
                      requestedByRole: currentUser.role,
                    });
                  }
                  setExpNewAssetAm('');
                  setExpNewAssetEn('');
                  setExpTitleAm('');
                  setExpTitleEn('');
                  setExpAmount(0);
                  setExpReason('');
                  setShowExpenseForm(false);
                  setFeedback(
                    getText(
                      lang,
                      'የወጪ / የንብረት ግዥ ጥያቄ ለሰብሳቢ እና ም/ሰብሳቢ ፍቃድ ተልኳል።',
                      'Purchase / expense request submitted for Chairman / Vice Chairman approval.'
                    )
                  );
                }}
                className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={expCategory}
                    onChange={(e) =>
                      setExpCategory(
                        e.target.value as 'asset_purchase' | 'misc_expense'
                      )
                    }
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white font-semibold"
                  >
                    <option value="asset_purchase">
                      {getText(lang, 'የንብረት ግዥ (Asset Purchase)', 'Asset Purchase')}
                    </option>
                    <option value="misc_expense">
                      {getText(lang, 'የተለያዩ ወጪዎች (Misc Expense)', 'Miscellaneous Expense')}
                    </option>
                  </select>
                  {expCategory === 'asset_purchase' ? (
                    <select
                      value={expAssetId}
                      onChange={(e) => setExpAssetId(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      {state.assets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {getText(lang, a.nameAm, a.nameEn)} ({a.totalQuantity})
                        </option>
                      ))}
                      <option value="new">
                        {getText(lang, '+ አዲስ ንብረት ይመዝገብ', '+ Register New Asset')}
                      </option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      placeholder={getText(lang, 'የወጪው ርዕስ (አማርኛ)', 'Expense Title (Amharic)')}
                      value={expTitleAm}
                      onChange={(e) => setExpTitleAm(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    />
                  )}
                  <input
                    type="number"
                    min={1}
                    required
                    placeholder={getText(lang, 'ጠቅላላ ዋጋ (ETB)', 'Total Cost (ETB)')}
                    value={expAmount || ''}
                    onChange={(e) => setExpAmount(Number(e.target.value))}
                    className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  />
                </div>

                {expCategory === 'asset_purchase' && expAssetId === 'new' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      required
                      placeholder={getText(lang, 'የአዲሱ ንብረት ስም (አማርኛ)', 'New Asset Name (Amharic)')}
                      value={expNewAssetAm}
                      onChange={(e) => setExpNewAssetAm(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    />
                    <input
                      type="text"
                      placeholder={getText(lang, 'የአዲሱ ንብረት ስም (English)', 'New Asset Name (English)')}
                      value={expNewAssetEn}
                      onChange={(e) => setExpNewAssetEn(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    />
                    <select
                      value={expAssetCat}
                      onChange={(e) =>
                        setExpAssetCat(e.target.value as EdirAsset['category'])
                      }
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="tent">{getText(lang, 'ድንኳን', 'Tent')}</option>
                      <option value="chair">{getText(lang, 'ወንበር', 'Chair')}</option>
                      <option value="utensil">{getText(lang, 'የምግብ እቃ', 'Utensil')}</option>
                      <option value="audio">{getText(lang, 'የድምጽ መሳሪያ', 'Audio')}</option>
                      <option value="other">{getText(lang, 'ሌላ', 'Other')}</option>
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center">
                  {expCategory === 'asset_purchase' ? (
                    <input
                      type="number"
                      min={1}
                      value={expAssetQty}
                      onChange={(e) =>
                        setExpAssetQty(Math.max(1, Number(e.target.value)))
                      }
                      placeholder={getText(lang, 'ብዛት', 'Quantity')}
                      className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                    />
                  ) : (
                    <input
                      type="text"
                      placeholder={getText(lang, 'የወጪው ርዕስ (English)', 'Expense Title (English)')}
                      value={expTitleEn}
                      onChange={(e) => setExpTitleEn(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    />
                  )}
                  <input
                    type="text"
                    placeholder={getText(lang, 'ዝርዝር ምክንያት / ሻጭ...', 'Reason / Vendor details...')}
                    value={expReason}
                    onChange={(e) => setExpReason(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    {COPY[lang].submit}
                  </button>
                </div>
              </form>
            )}

            {authorizedPayouts.length === 0 && (
              <p className="text-xs text-slate-500">
                {getText(
                  lang,
                  'ለክፍያ የተላለፈ ጥያቄ የለም።',
                  'No authorized payouts waiting.'
                )}
              </p>
            )}

            {openSingleDisb && authorizedPayouts[0] && (
              <div className="p-4 border border-[#064E3B]/20 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <span className="inline-block mb-1 px-2 py-0.5 text-[11px] font-bold rounded bg-[#D97706]/15 text-[#D97706]">
                    {authorizedPayouts[0].category === 'asset_purchase'
                      ? getText(lang, 'የንብረት ግዥ', 'Asset Purchase')
                      : authorizedPayouts[0].category === 'misc_expense'
                      ? getText(lang, 'የተለያዩ ወጪዎች', 'Misc Expense')
                      : getText(lang, 'ጥቅማጥቅም', 'Benefit')}
                  </span>
                  <p className="text-sm font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      authorizedPayouts[0].memberNameAm,
                      authorizedPayouts[0].memberNameEn
                    )}{' '}
                    ·{' '}
                    <span className="font-mono">
                      {formatETB(authorizedPayouts[0].amount, lang)}
                    </span>
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {getText(
                      lang,
                      authorizedPayouts[0].reasonAm,
                      authorizedPayouts[0].reasonEn
                    )}
                    {authorizedPayouts[0].assetQuantity
                      ? ` · ×${authorizedPayouts[0].assetQuantity}`
                      : ''}
                    {authorizedPayouts[0].category === 'asset_purchase'
                      ? ` — ${getText(
                          lang,
                          'ሲከፈል ወደ ዕድሩ ንብረት ጠቅላላ ዋጋ ይታከላል።',
                          'Adds to total Edir asset valuation upon payout.'
                        )}`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    type="text"
                    placeholder="Payout Ref (PAY-...)"
                    value={payoutRefMap[authorizedPayouts[0].id] || ''}
                    onChange={(e) =>
                      setPayoutRefMap((p) => ({
                        ...p,
                        [authorizedPayouts[0].id]: e.target.value,
                      }))
                    }
                    className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const ref =
                        payoutRefMap[authorizedPayouts[0].id]?.trim() ||
                        `PAY-${Date.now().toString().slice(-6)}`;
                      onExecuteDisbursement(authorizedPayouts[0].id, ref);
                      setFeedback(
                        getText(
                          lang,
                          `ክፍያ ተፈጽሟል (Ref: ${ref})።`,
                          `Payout executed (Ref: ${ref}).`
                        )
                      );
                    }}
                    className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    {COPY[lang].markPaid}
                  </button>
                </div>
              </div>
            )}

            {showDisbList && (
              <div className="divide-y divide-slate-100 pt-2">
                {authorizedPayouts.map((d) => (
                  <div
                    key={d.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <span className="inline-block mb-1 px-2 py-0.5 text-[11px] font-bold rounded bg-[#D97706]/15 text-[#D97706]">
                        {d.category === 'asset_purchase'
                          ? getText(lang, 'የንብረት ግዥ', 'Asset Purchase')
                          : d.category === 'misc_expense'
                          ? getText(lang, 'የተለያዩ ወጪዎች', 'Misc Expense')
                          : getText(lang, 'ጥቅማጥቅም', 'Benefit')}
                      </span>
                      <p className="text-sm font-bold text-slate-900">
                        {getText(lang, d.memberNameAm, d.memberNameEn)} ·{' '}
                        <span className="font-mono text-[#064E3B]">
                          {formatETB(d.amount, lang)}
                        </span>
                      </p>
                      <p className="text-xs text-slate-600">
                        {getText(lang, d.reasonAm, d.reasonEn)}
                        {d.assetQuantity ? ` · ×${d.assetQuantity}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="text"
                        placeholder="Payout Ref"
                        value={payoutRefMap[d.id] || ''}
                        onChange={(e) =>
                          setPayoutRefMap((p) => ({ ...p, [d.id]: e.target.value }))
                        }
                        className="w-32 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const ref =
                            payoutRefMap[d.id]?.trim() ||
                            `PAY-${Date.now().toString().slice(-6)}`;
                          onExecuteDisbursement(d.id, ref);
                          setFeedback(
                            getText(
                              lang,
                              `ክፍያ ተፈጽሟል (Ref: ${ref})።`,
                              `Payout executed (Ref: ${ref}).`
                            )
                          );
                        }}
                        className="px-3.5 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        {COPY[lang].markPaid}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 3. BANK BALANCE RECONCILIATION */}
      {tab === 'bank_reconciliation' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'የስርዓቱ የባንክ ባላንስ (ከመዝገብ ገቢ ጋር)', 'System Bank Balance (Incl. Ledger)')}
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#064E3B]">
                {formatETB(treasury.systemCalculatedCashBalance, lang)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {getText(lang, 'በመዝገብ የተሰበሰበ፡ ', 'Ledger: ')}
                {formatETB(treasury.totalLedgerContributionsPaid, lang)}
                {treasury.verifiedNonLedgerReceiptInflow > 0
                  ? ` + ${formatETB(treasury.verifiedNonLedgerReceiptInflow, lang)}`
                  : ''}
                {treasury.totalDisbursedOutflow > 0
                  ? ` − ${formatETB(treasury.totalDisbursedOutflow, lang)}`
                  : ''}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'የባንክ ሂሳብ መግለጫ', 'Bank Statement Balance')}
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {formatETB(effectiveBankBal, lang)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ልዩነት (Variance)', 'Variance')}
              </p>
              <p
                className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                  variance === 0 ? 'text-[#047857]' : 'text-red-700'
                }`}
              >
                {formatETB(variance, lang)}
              </p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#064E3B] pb-3 border-b border-slate-100">
              {getText(lang, 'የባንክ እና የካዝና ማስታረቂያ መመዝገቢያ', 'Log Bank Reconciliation')}
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSaveReconciliation({
                  reconciliationDate: new Date().toISOString().slice(0, 10),
                  periodLabel: reconPeriod,
                  systemCalculatedBalance: treasury.systemCalculatedCashBalance,
                  bankStatementBalance: effectiveBankBal,
                  variance,
                  bankName,
                  accountLast4: acctLast4,
                  notes:
                    reconNotes ||
                    (variance === 0 ? 'Matched cleanly' : 'Variance logged'),
                  reconciledBy: currentUser.fullNameEn,
                });
                setReconNotes('');
                setFeedback(
                  getText(
                    lang,
                    'የባንክ ማስታረቂያው ተመዝግቧል።',
                    'Bank reconciliation saved.'
                  )
                );
              }}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
            >
              <input
                type="text"
                value={reconPeriod}
                onChange={(e) => setReconPeriod(e.target.value)}
                placeholder="Period"
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Bank Name"
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                maxLength={4}
                value={acctLast4}
                onChange={(e) => setAcctLast4(e.target.value)}
                placeholder="Last 4"
                className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
              />
              <input
                type="number"
                value={effectiveBankBal}
                onChange={(e) => {
                  setBankBalEdited(true);
                  setBankBal(Number(e.target.value));
                }}
                className="px-3 py-2 text-xs font-mono font-bold border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                value={reconNotes}
                onChange={(e) => setReconNotes(e.target.value)}
                placeholder={getText(lang, 'ማስታወሻ...', 'Reconciliation notes...')}
                className="sm:col-span-2 lg:col-span-3 px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                {getText(lang, 'ማስታረቂያ መዝግብ', 'Save Reconciliation')}
              </button>
            </form>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowReconList((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
              >
                {showReconList ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>
                  {showReconList
                    ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                    : getText(lang, 'የቀድሞ ማስታረቂያዎች ዝርዝር አሳይ', 'View Reconciliation History')}
                </span>
              </button>

              {showReconList && (
                <div className="divide-y divide-slate-100 pt-3">
                  {state.reconciliations.map((rec) => (
                    <div
                      key={rec.id}
                      className="py-2.5 flex items-center justify-between text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {rec.periodLabel} · {rec.bankName} (••••{rec.accountLast4})
                        </p>
                        <p className="text-slate-500">{rec.notes}</p>
                      </div>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          rec.variance === 0 ? 'text-[#047857]' : 'text-red-700'
                        }`}
                      >
                        {formatETB(rec.bankStatementBalance, lang)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {inspectMember && (
        <EditMemberModal
          lang={lang}
          member={inspectMember}
          canEditRoleAndAccess={false}
          readOnly
          billingConfig={state.billingConfig}
          onClose={() => setInspectMember(null)}
          onSave={() => setInspectMember(null)}
        />
      )}
    </div>
  );
};
