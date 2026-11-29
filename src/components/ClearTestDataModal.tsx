import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { ClearTestDataOptions, EdirState, Language } from '../types';
import { COPY, getText } from '../i18n';
import { COMMITTEE_MEMBER_IDS } from '../services/edirStore';

interface ClearTestDataModalProps {
  lang: Language;
  state: EdirState;
  onClose: () => void;
  onConfirmClear: (
    options: ClearTestDataOptions
  ) => Promise<{ ok: boolean; error?: string }>;
}

const CONFIRM_PHRASE = 'CLEAR TEST DATA';

export const ClearTestDataModal: React.FC<ClearTestDataModalProps> = ({
  lang,
  state,
  onClose,
  onConfirmClear,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [ackBackup, setAckBackup] = useState(false);
  const [ackIrreversible, setAckIrreversible] = useState(false);
  const [removeNonCommitteeMembers, setRemoveNonCommitteeMembers] =
    useState(false);
  const [openingBalanceInput, setOpeningBalanceInput] = useState<number>(
    state.billingConfig.openingBalance
  );
  useEffect(() => {
    setOpeningBalanceInput(state.billingConfig.openingBalance);
  }, [state.billingConfig.openingBalance]);
  const [typedPhrase, setTypedPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const isLive = Boolean(state.billingConfig.goLiveMeta?.isLive);
  const nonCommitteeCount = state.members.filter(
    (m) => !COMMITTEE_MEMBER_IDS.has(m.id)
  ).length;
  const totalTxCount =
    state.paymentReceipts.length +
    state.disbursements.length +
    state.requests.length +
    state.assetLogs.length +
    state.meetings.length +
    state.attendance.length +
    state.emergencies.length +
    state.reconciliations.length +
    state.specialContributions.length +
    state.announcements.length +
    state.directives.length +
    state.polls.length;

  const canProceedStep1 = ackBackup && ackIrreversible;
  const canExecuteStep2 = typedPhrase.trim() === CONFIRM_PHRASE && !busy;

  const handleExecute = async () => {
    if (!canExecuteStep2) return;
    setBusy(true);
    setErrorMsg('');
    const res = await onConfirmClear({
      removeNonCommitteeMembers,
      resetOpeningBalance: Number(openingBalanceInput) || 0,
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(
        res.error ||
          getText(
            lang,
            'ውሂቡን በማጽዳት ላይ ስህተት ተፈጥሯል።',
            'Failed to clear test data.'
          )
      );
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border-2 border-red-300 rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden">
        {/* Header */}
        <div className="bg-red-800 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertOctagon className="w-5 h-5 text-amber-300 shrink-0" />
            <div>
              <h3 className="text-sm sm:text-base font-bold">
                {getText(
                  lang,
                  'የሙከራ ዳታ ማጽጃ (ከቀጥታ ስራ በፊት ብቻ)',
                  'Clear Test Data (Pre-Go-Live Reset)'
                )}
              </h3>
              <p className="text-[11px] text-red-100">
                {getText(
                  lang,
                  `ደረጃ ${step} ከ 2 — ጥብቅ የጥንቃቄ ማረጋገጫ`,
                  `Step ${step} of 2 — Strict Safety Confirmation`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            aria-label={getText(lang, 'ዝጋ', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {isLive && (
            <div className="p-3.5 bg-red-100 border-2 border-red-500 rounded-xl flex items-start gap-2.5 text-xs text-red-900">
              <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {getText(
                    lang,
                    'አደጋ! ሲስተሙ በአሁኑ ጊዜ ቀጥታ (LIVE) ስራ ላይ ነው!',
                    'CRITICAL WARNING: SYSTEM IS ALREADY MARKED LIVE!'
                  )}
                </p>
                <p className="mt-0.5">
                  {getText(
                    lang,
                    'ዕድሩ መደበኛ ስራ ከጀመረ በኋላ ይህን ማጽጃ መጠቀም የአባላትን እውነተኛ የክፍያ ደረሰኞችና የስራ መዛግብት ያጠፋል!',
                    'Running this reset after the Edir has begun active operations will permanently erase live operational transactions and receipts!'
                  )}
                </p>
              </div>
            </div>
          )}

          {step === 1 ? (
            <>
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 space-y-1.5">
                <p className="font-bold text-amber-900">
                  {getText(
                    lang,
                    'የሚጸዱ የሙከራ መዛግብት ማጠቃለያ:',
                    'Operational Records Scheduled for Deletion:'
                  )}
                </p>
                <p className="font-mono text-[11px]">
                  {getText(lang, 'ጠቅላላ የሙከራ እንቅስቃሴዎች:', 'Total operational entries:')}{' '}
                  <strong>{totalTxCount}</strong> (
                  {state.paymentReceipts.length} receipts, {state.disbursements.length}{' '}
                  payouts, {state.requests.length} requests, {state.meetings.length}{' '}
                  meetings, {state.attendance.length} attendance, {state.announcements.length}{' '}
                  announcements, {state.polls.length} polls)
                </p>
                <p className="text-[11px] text-[#064E3B] font-semibold">
                  {getText(
                    lang,
                    'የ7ቱ የስራ አስፈጻሚ ኮሚቴ አባላት መለያ፣ የዕድሩ መተዳደሪያ ደንብ፣ የጥቅማጥቅም ተመን እና የንብረት ዝርዝር ተጠብቀው ይቆያሉ።',
                    'Preserved safely: All 7 Executive Committee accounts, Official Bylaws, Benefit Payout Rules, and Edir Assets (restored to 100% available).'
                  )}
                </p>
              </div>

              <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={removeNonCommitteeMembers}
                    onChange={(e) =>
                      setRemoveNonCommitteeMembers(e.target.checked)
                    }
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>
                    <strong>
                      {getText(
                        lang,
                        `ከኮሚቴ ውጪ ያሉ ${nonCommitteeCount} የሙከራ አባላትንም አጥፋ`,
                        `Also remove ${nonCommitteeCount} non-committee member accounts`
                      )}
                    </strong>
                    <span className="block text-[11px] text-slate-500">
                      {getText(
                        lang,
                        'ከExcel የጫኗቸው እውነተኛ አባላት እንዳይጠፉ ከፈለጉ ይህን ሳይመርጡ ይተዉት።',
                        'Leave unchecked if you already imported real members and only want to clear test transactions.'
                      )}
                    </span>
                  </span>
                </label>

                <div className="pt-2 border-t border-slate-200">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {getText(
                      lang,
                      'ከቀጥታ ስራ በፊት የመነሻ ባንክ ሂሳብ (Opening Balance ETB)',
                      'Starting Treasury Opening Balance (ETB)'
                    )}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={openingBalanceInput}
                    onChange={(e) =>
                      setOpeningBalanceInput(Number(e.target.value))
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ackBackup}
                    onChange={(e) => setAckBackup(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {getText(
                      lang,
                      'ይህ ዳታ የሙከራ እንጂ የቀጥታ የዕድሩ ስራ እንዳልሆነ አረጋግጫለሁ፤ አስፈላጊ ከሆነ JSON Backup አውርጃለሁ።',
                      'I verified these records are pre-launch test data (NOT active live operations) and downloaded a JSON backup if needed.'
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ackIrreversible}
                    onChange={(e) => setAckIrreversible(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {getText(
                      lang,
                      'የተጸዳው የሙከራ ዳታ ከDatabase እና ከBrowser Cache በቋሚነት እንደሚጠፋ ተረድቻለሁ።',
                      'I understand this permanently removes the selected test records from Firestore and local storage.'
                    )}
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  {COPY[lang].cancel}
                </button>
                <button
                  type="button"
                  disabled={!canProceedStep1}
                  onClick={() => setStep(2)}
                  className="px-4 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {getText(lang, 'ወደ ደረጃ 2 ቀጥል →', 'Continue to Final Confirmation →')}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-700 leading-relaxed">
                {getText(
                  lang,
                  `ማጽዳቱን ለማረጋገጥ ከታች ባለው ሳጥን ውስጥ "${CONFIRM_PHRASE}" ብለው በትክክል ይጻፉ፦`,
                  `To finalize test data deletion, type "${CONFIRM_PHRASE}" exactly in the box below:`
                )}
              </p>

              <input
                type="text"
                value={typedPhrase}
                onChange={(e) => setTypedPhrase(e.target.value)}
                placeholder={CONFIRM_PHRASE}
                className="w-full px-3.5 py-2.5 text-sm font-mono font-bold border-2 border-red-300 rounded-lg focus:outline-none focus:border-red-600"
              />

              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-semibold">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{getText(lang, 'ተመለስ', 'Back')}</span>
                </button>
                <button
                  type="button"
                  disabled={!canExecuteStep2}
                  onClick={handleExecute}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>
                    {busy
                      ? getText(lang, 'በማጽዳት ላይ...', 'Clearing...')
                      : getText(lang, 'አረጋግጥ እና የሙከራ ዳታ አጽዳ', 'Confirm & Clear Test Data')}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
