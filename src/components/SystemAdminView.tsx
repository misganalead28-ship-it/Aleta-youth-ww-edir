import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  LockOpen,
  Rocket,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCog,
  UserX,
  X,
} from 'lucide-react';
import {
  BenefitRule,
  BillingConfig,
  ClearTestDataOptions,
  ContributionLedger,
  EdirState,
  ExcelMigrationResult,
  ExcelMigrationRowInput,
  Language,
  MemberRecord,
  MonthlyRatePeriod,
  Role,
} from '../types';
import { COPY, ROLE_LABELS, formatETB, formatMonthLabel, getText } from '../i18n';
import { DEFAULT_TEMP_PASSWORD } from '../utils/password';
import { COMMITTEE_MEMBER_IDS } from '../services/edirStore';
import {
  compareEcMonthKeys,
  computeContributionBreakdown,
  computeMemberFinancials,
  getEffectiveBillingConfig,
} from '../utils/billing';
import {
  formatEthiopianDate,
  getCurrentEthiopianDate,
} from '../utils/ethiopianCalendar';
import { EditMemberModal } from './EditMemberModal';
import { ExcelMigrationTool } from './ExcelMigrationTool';
import { ClearTestDataModal } from './ClearTestDataModal';
import { ContributionBulkGrid } from './ContributionBulkGrid';

interface SystemAdminViewProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  firebaseStatus: { connected: boolean; note?: string };
  onManageAccess: (
    memberId: string,
    accessStatus: MemberRecord['accessStatus'],
    role?: Role,
    tempPassword?: string
  ) => void;
  onResetPasswordAndUnlock: (
    memberId: string,
    mode: 'reset' | 'unlock',
    tempPassword?: string
  ) => void;
  onUpdateBillingConfig: (config: BillingConfig) => void;
  onUpdateBenefitRule: (rule: BenefitRule) => void;
  onUpdateMember: (updatedMember: MemberRecord, changeSummary: string) => void;
  onDeleteMember: (memberId: string, reason?: string) => void;
  onRestoreMember: (memberId: string) => void;
  onPermanentDeleteMember: (memberId: string) => void;
  onBulkSaveContributions: (
    updates: { memberId: string; contributions: ContributionLedger }[]
  ) => void;
  onClearTestData: (
    options: ClearTestDataOptions
  ) => Promise<{ ok: boolean; error?: string }>;
  onMigrateExcelMembers: (
    rows: ExcelMigrationRowInput[],
    duplicateMode: 'skip' | 'update'
  ) => ExcelMigrationResult;
  onActivateGoLive: () => void;
  onSyncFirebase: () => Promise<{ ok: boolean; error?: string }>;
}

export const SystemAdminView: React.FC<SystemAdminViewProps> = ({
  lang,
  currentUser,
  state,
  firebaseStatus,
  onManageAccess,
  onResetPasswordAndUnlock,
  onUpdateBillingConfig,
  onUpdateBenefitRule,
  onUpdateMember,
  onDeleteMember,
  onRestoreMember,
  onPermanentDeleteMember,
  onBulkSaveContributions,
  onClearTestData,
  onMigrateExcelMembers,
  onActivateGoLive,
  onSyncFirebase,
}) => {
  const effectiveConfig = getEffectiveBillingConfig(state.billingConfig);
  const [search, setSearch] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [tempPasswordInput, setTempPasswordInput] = useState(DEFAULT_TEMP_PASSWORD);
  const [issuedCredentials, setIssuedCredentials] = useState<{
    memberName: string;
    memberCode: string;
    loginId: string;
    phone: string;
    tempPassword: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [editingMember, setEditingMember] = useState<MemberRecord | null>(null);
  const [showClearModal, setShowClearModal] = useState(false);

  // Technical billing & contribution schedule settings state
  const [monthlyFee, setMonthlyFee] = useState(effectiveConfig.monthlyFee);
  const [latePenaltyFee, setLatePenaltyFee] = useState(
    effectiveConfig.latePenaltyFee
  );
  const [autoPenaltyEnabled, setAutoPenaltyEnabled] = useState(
    effectiveConfig.autoPenaltyEnabled !== false
  );
  const [penaltyStartMonthKey, setPenaltyStartMonthKey] = useState(
    effectiveConfig.penaltyStartMonthKey || 'EC-2019-01'
  );
  const [openingBalance, setOpeningBalance] = useState(
    effectiveConfig.openingBalance
  );
  useEffect(() => {
    setOpeningBalance(effectiveConfig.openingBalance);
  }, [effectiveConfig.openingBalance]);
  const [foundingTarget, setFoundingTarget] = useState(
    effectiveConfig.contributionTargets?.foundingFee ?? 1000
  );
  const [tentTarget, setTentTarget] = useState(
    effectiveConfig.contributionTargets?.tentFee ?? 3000
  );
  const [chairTarget, setChairTarget] = useState(
    effectiveConfig.contributionTargets?.chairFee ?? 1300
  );
  const [rateStartMonth, setRateStartMonth] = useState('EC-2019-04');
  const [rateAmount, setRateAmount] = useState(200);
  const [rateLabelAm, setRateLabelAm] = useState('');
  const [rateLabelEn, setRateLabelEn] = useState('');
  const [cbeAccountNumber, setCbeAccountNumber] = useState(
    effectiveConfig.cbeAccountNumber || '1000772333898'
  );
  const [coopAccountNumber, setCoopAccountNumber] = useState(
    effectiveConfig.coopAccountNumber || '1062700129895'
  );
  const [newEcYear, setNewEcYear] = useState('2019');
  const [newEcMonth, setNewEcMonth] = useState('04');

  // Benefit schedule draft amounts
  const [benefitDrafts, setBenefitDrafts] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    state.benefitRules.forEach((b) => {
      map[b.id] = b.amount;
    });
    return map;
  });

  const [syncing, setSyncing] = useState(false);
  const [showUserList, setShowUserList] = useState(false);
  const [showDeletedMembers, setShowDeletedMembers] = useState(false);
  const [deletedSearch, setDeletedSearch] = useState('');
  const [deleteConfirmMember, setDeleteConfirmMember] =
    useState<MemberRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [permDeleteId, setPermDeleteId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showPenaltyInspector, setShowPenaltyInspector] = useState(false);
  const [inspectorSearch, setInspectorSearch] = useState('');
  const [inspectorMemberId, setInspectorMemberId] = useState(
    state.members[0]?.id || ''
  );

  const ethToday = getCurrentEthiopianDate();

  // Strict UI-level guard: only Misgana Tesfaye (Auditor + IT System Admin)
  const isAuthorizedItAdmin =
    currentUser.role === 'auditor' || Boolean(currentUser.isItAdmin);

  if (!isAuthorizedItAdmin) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-8 text-center space-y-2">
        <ShieldCheck className="w-8 h-8 text-red-700 mx-auto" />
        <h2 className="text-base font-bold text-red-900">
          {getText(lang, 'ያልተፈቀደ መዳረሻ', 'Restricted System Admin Area')}
        </h2>
        <p className="text-xs text-slate-600">
          {getText(
            lang,
            'ይህ የሲስተም እና የፈቃድ አስተዳደር ክፍል ለምስጋና ተስፋዬ (ኦዲተር እና የሲስተም አስተዳዳሪ) ብቻ የተወሰነ ነው።',
            'User Access, Role Management, and System Settings are strictly restricted to Misgana Tesfaye (Auditor & IT System Admin).'
          )}
        </p>
      </div>
    );
  }

  const filteredMembers = state.members.filter((m) => {
    const q = search.toLowerCase();
    return (
      !q ||
      m.fullNameAm.toLowerCase().includes(q) ||
      m.fullNameEn.toLowerCase().includes(q) ||
      m.memberCode.toLowerCase().includes(q) ||
      m.email.toLowerCase().includes(q) ||
      m.phone.toLowerCase().includes(q)
    );
  });

  const deletedMembersList = state.deletedMembers || [];
  const filteredDeletedMembers = deletedMembersList.filter((m) => {
    const q = deletedSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.fullNameAm.toLowerCase().includes(q) ||
      m.fullNameEn.toLowerCase().includes(q) ||
      m.memberCode.toLowerCase().includes(q) ||
      m.phone.toLowerCase().includes(q) ||
      (m.deleteReason || '').toLowerCase().includes(q)
    );
  });

  const effectiveTempPassword = tempPasswordInput.trim() || DEFAULT_TEMP_PASSWORD;

  const showCredentialsCard = (member: MemberRecord, pwd: string) => {
    setIssuedCredentials({
      memberName: getText(lang, member.fullNameAm, member.fullNameEn),
      memberCode: member.memberCode,
      loginId: member.email,
      phone: member.phone,
      tempPassword: pwd,
    });
    setCopiedCreds(false);
  };

  const handleSilentPasswordReset = (member: MemberRecord) => {
    setActionNotice('');
    onResetPasswordAndUnlock(member.id, 'reset', effectiveTempPassword);
    showCredentialsCard(member, effectiveTempPassword);
    setActionNotice(
      getText(
        lang,
        `ለ ${member.fullNameAm} (${member.memberCode}) ጊዜያዊ የይለፍ ቃል ተሰጥቷል (ምንም ኢሜይል አልተላከም)።`,
        `Temporary password assigned silently for ${member.fullNameEn} (${member.memberCode}) — no email sent.`
      )
    );
  };

  const handleDownloadBackup = () => {
    const json = JSON.stringify(state, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aleta_wondo_edir_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setActionNotice(
      getText(
        lang,
        'የሙሉ ሲስተሙ JSON ምትኬ (Backup) ተወርዷል።',
        'Full JSON system backup downloaded.'
      )
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-[#064E3B] text-white rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F59E0B]">
            <UserCog className="w-4 h-4" />
            <span>
              {getText(
                lang,
                'ልዩ የሲስተም አስተዳዳሪ እና የኦዲት ቁጥጥር ፓነል',
                'Exclusive IT System Admin Control Panel'
              )}
            </span>
          </div>
          <h2 className="text-lg font-bold">
            {getText(
              lang,
              'ምስጋና ተስፋዬ — ኦዲተር እና የሲስተም አስተዳዳሪ',
              'Misgana Tesfaye — Auditor & IT System Admin'
            )}
          </h2>
          <p className="text-xs text-white/85">
            {getText(
              lang,
              'ፈቃድ መስጠት፣ ሚና መቀየር እና ጊዜያዊ የይለፍ ቃል ማዘጋጀት (ያለ ኢሜይል መልዕክት) በዚህ ክፍል ብቻ ይከናወናል።',
              'Grant access, assign roles, and issue silent default/temporary passwords directly on screen (zero automated emails).'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#047857] hover:bg-[#047857]/80 text-white text-xs font-semibold rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{getText(lang, 'ምትኬ (JSON Backup)', 'Download Backup')}</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              const res = await onSyncFirebase();
              setActionNotice(
                res.ok
                  ? getText(
                      lang,
                      'Firebase (performance-tracker-fcd90) በተሳካ ሁኔታ ተመሳስሏል።',
                      'Firebase (performance-tracker-fcd90) synced successfully.'
                    )
                  : res.error || 'Sync failed'
              );
              setSyncing(false);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Database className="w-3.5 h-3.5" />
            <span>
              {syncing
                ? getText(lang, 'በማመሳሰል ላይ...', 'Syncing...')
                : getText(lang, 'Firebase አመሳስል', 'Sync Firebase')}
            </span>
          </button>
        </div>
      </section>

      {/* Handover Card for Newly Assigned / Reset Default Credentials */}
      {issuedCredentials && (
        <section className="bg-white border-2 border-[#D97706] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-bold text-[#D97706]">
              {getText(
                lang,
                'ለአባሉ የሚሰጥ የመግቢያ መረጃ (ኢሜይል አልተላከም)',
                'Silent Login Credentials Ready for Handover (No Email Sent)'
              )}
            </p>
            <p className="text-sm font-bold text-[#064E3B]">
              {issuedCredentials.memberName} ({issuedCredentials.memberCode})
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-800 pt-0.5">
              <span>
                {getText(lang, 'መግቢያ ID:', 'Login ID:')} {issuedCredentials.memberCode} /{' '}
                {issuedCredentials.phone} / {issuedCredentials.loginId}
              </span>
              <span className="font-bold text-[#064E3B]">
                {getText(lang, 'ጊዜያዊ የይለፍ ቃል:', 'Temp Password:')} {issuedCredentials.tempPassword}
              </span>
            </div>
            <p className="text-[11px] text-slate-600">
              {getText(
                lang,
                'ተጠቃሚው ለመጀመሪያ ጊዜ ሲገባ የራሱን የግል የይለፍ ቃል እንዲቀይር ስርዓቱ ይጠይቀዋል።',
                'User will be prompted to replace this temporary password with a personal password upon first sign-in.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const txt = `Aleta Wondo Edir Login\nName: ${issuedCredentials.memberName}\nID: ${issuedCredentials.memberCode}\nPhone: ${issuedCredentials.phone}\nEmail: ${issuedCredentials.loginId}\nTemporary Password: ${issuedCredentials.tempPassword}`;
              navigator.clipboard?.writeText(txt).catch(() => {});
              setCopiedCreds(true);
              setTimeout(() => setCopiedCreds(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
          >
            {copiedCreds ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>
              {copiedCreds
                ? COPY[lang].copied
                : getText(lang, 'መረጃውን ቅዳ', 'Copy Credentials')}
            </span>
          </button>
        </section>
      )}

      {actionNotice && (
        <div className="p-3.5 bg-[#047857]/10 border border-[#047857]/30 rounded-lg text-xs text-[#064E3B] font-semibold">
          {actionNotice}
        </div>
      )}

      {/* Go-Live Readiness & Production Status Banner */}
      {(() => {
        const goLive = state.billingConfig.goLiveMeta;
        const isLive = Boolean(goLive?.isLive);
        const realMembersCount = state.members.filter(
          (m) => !COMMITTEE_MEMBER_IDS.has(m.id)
        ).length;
        const testCleared =
          Boolean(goLive?.testDataClearedAt) ||
          (state.paymentReceipts.length === 0 &&
            state.disbursements.length === 0 &&
            state.requests.length === 0);
        const migrated = Boolean(goLive?.legacyMigratedAt) || realMembersCount > 0;

        return (
          <section
            className={`rounded-xl p-5 border space-y-4 ${
              isLive
                ? 'bg-[#047857]/5 border-[#047857]/30'
                : 'bg-amber-50/70 border-[#D97706]/40'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Rocket
                    className={`w-4 h-4 ${
                      isLive ? 'text-[#047857]' : 'text-[#D97706]'
                    }`}
                  />
                  <h3 className="text-sm font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      'የቀጥታ ስራ ዝግጁነት ሁኔታ (Go-Live Readiness)',
                      'Go-Live Readiness & Production Cutover'
                    )}
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 text-[11px] font-bold rounded ${
                      isLive
                        ? 'bg-[#047857] text-white'
                        : 'bg-[#D97706] text-white'
                    }`}
                  >
                    {isLive
                      ? getText(lang, 'ቀጥታ ስራ (LIVE)', 'LIVE PRODUCTION')
                      : getText(lang, 'ቅድመ-ዝግጅት (PRE-LIVE)', 'PRE-LIVE SETUP')}
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  {isLive
                    ? getText(
                        lang,
                        `ሲስተሙ በ ${goLive?.wentLiveAt || ''} በ ${goLive?.wentLiveBy || 'ምስጋና ተስፋዬ'} ወደ ቀጥታ ስራ ገብቷል።`,
                        `System certified LIVE at ${goLive?.wentLiveAt || ''} by ${goLive?.wentLiveBy || 'Misgana Tesfaye'}.`
                      )
                    : getText(
                        lang,
                        'የሙከራ ዳታ ካጸዱ እና የቀድሞ አባላትን ከExcel ካስገቡ በኋላ "ወደ ቀጥታ ስራ አስገባ" የሚለውን ይጫኑ።',
                        'Clear any pre-launch test records, migrate legacy members via Excel/CSV, then mark the system LIVE.'
                      )}
                </p>
              </div>

              {!isLive && (
                <button
                  type="button"
                  onClick={() => {
                    onActivateGoLive();
                    setActionNotice(
                      getText(
                        lang,
                        'ሲስተሙ በይፋ ወደ ቀጥታ ስራ (LIVE) ተሸጋግሯል!',
                        'System is now officially marked LIVE for Edir operations!'
                      )
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer shrink-0"
                >
                  <Rocket className="w-4 h-4 text-[#F59E0B]" />
                  <span>{getText(lang, 'ወደ ቀጥታ ስራ አስገባ (Go Live)', 'Activate Go-Live')}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-white border border-slate-200 rounded-lg p-3 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-slate-900">
                    {getText(lang, '1. የውሸት አባላት ተቆልፈዋል', '1. Dummy Seed Locked')}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {getText(
                      lang,
                      '7ቱ የኮሚቴ አባላት ብቻ (እድሳት ዳታ አይጨምርም)',
                      'Only 7 official committee accounts initialized'
                    )}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3 flex items-start gap-2">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    testCleared ? 'text-[#047857]' : 'text-slate-300'
                  }`}
                />
                <div>
                  <p className="font-bold text-slate-900">
                    {getText(lang, '2. የሙከራ ዳታ ጽዳት', '2. Test Transactions Cleared')}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {goLive?.testDataClearedAt
                      ? `${getText(lang, 'ጸድቷል:', 'Cleared:')} ${goLive.testDataClearedAt}`
                      : testCleared
                      ? getText(lang, 'ንጹህ ነው (0 የሙከራ ግብይት)', 'Clean (0 pending test tx)')
                      : getText(lang, 'ከታች ባለው መሣሪያ ማጽዳት ይችላሉ', 'Clear test data below before launch')}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3 flex items-start gap-2">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    migrated ? 'text-[#047857]' : 'text-slate-300'
                  }`}
                />
                <div>
                  <p className="font-bold text-slate-900">
                    {getText(lang, '3. የExcel / ነባር አባላት ሽግግር', '3. Legacy Records Migrated')}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {getText(
                      lang,
                      `አጠቃላይ አባላት፡ ${state.members.length} (${realMembersCount} ነባር/አዲስ)`,
                      `Total members: ${state.members.length} (${realMembersCount} non-committee)`
                    )}
                  </p>
                </div>
              </div>
            </div>
          </section>
        );
      })()}

      {/* 1. User Access, Role & Silent Credential Management */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-[#064E3B]">
              {getText(
                lang,
                'የተጠቃሚ መግቢያ ፈቃድ፣ የስራ ድርሻ እና ጊዜያዊ የይለፍ ቃል አስተዳደር',
                'User Access, Role Assignment & Silent Default Passwords'
              )}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {getText(
                lang,
                'ፈቃድ ሲሰጡ ወይም የይለፍ ቃል ዳግም ሲያስጀምሩ ከታች ያለው ጊዜያዊ የይለፍ ቃል በስክሪን ላይ ይታያል፤ ሁሉም በኦዲት መዝገብ ይመዘገባል።',
                'Assigning or resetting access silently applies the temporary password below and logs every action in the immutable Audit Trail.'
              )}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 shrink-0">
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
              <span className="text-[11px] font-semibold text-[#064E3B] whitespace-nowrap">
                {getText(lang, 'ነባሪ ቃል፡', 'Default Pass:')}
              </span>
              <input
                type="text"
                value={tempPasswordInput}
                onChange={(e) => setTempPasswordInput(e.target.value)}
                className="w-28 text-xs font-mono font-semibold text-slate-900 bg-transparent focus:outline-none"
              />
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={COPY[lang].searchPlaceholder}
                className="w-full sm:w-64 pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowUserList((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
            >
              {showUserList ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>
                {showUserList
                  ? getText(lang, 'ዝርዝር ደብቅ', 'Hide User List')
                  : getText(lang, 'የተጠቃሚዎች ዝርዝር አሳይ', 'View User List')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowDeletedMembers((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 border text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                showDeletedMembers
                  ? 'bg-red-700 text-white border-red-700'
                  : 'border-red-200 bg-red-50/70 hover:bg-red-100 text-red-800'
              }`}
            >
              <UserX className="w-3.5 h-3.5" />
              <span>
                {getText(
                  lang,
                  `የተሰረዙ አባላት (${deletedMembersList.length})`,
                  `Deleted Members (${deletedMembersList.length})`
                )}
              </span>
            </button>
          </div>
        </div>

        {/* Summary Counters (Shown by Default) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-xs text-slate-500">{getText(lang, 'ንቁ መለያዎች', 'Active Accounts')}</p>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#064E3B]">
              {state.members.filter((m) => m.accessStatus === 'active' && !m.locked).length}
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-xs text-slate-500">{getText(lang, 'ፈቃድ የሚጠብቁ', 'Pending Access')}</p>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#D97706]">
              {state.members.filter((m) => m.accessStatus === 'pending').length}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowDeletedMembers((v) => !v)}
            className={`p-4 border rounded-lg text-left transition-colors cursor-pointer ${
              showDeletedMembers
                ? 'bg-red-50 border-red-300'
                : 'bg-slate-50 border-slate-200 hover:border-red-300 hover:bg-red-50/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-600 font-semibold">
                {getText(lang, 'የተሰረዙ አባላት', 'Deleted Members')}
              </p>
              <span className="text-[11px] font-semibold text-red-700">
                {showDeletedMembers
                  ? getText(lang, 'ደብቅ', 'Hide')
                  : getText(lang, 'ተመልከት', 'View')}
              </span>
            </div>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums text-red-700">
              {deletedMembersList.length}
            </p>
          </button>
        </div>

        {(showUserList || search.trim().length > 0) && (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[#064E3B] font-bold bg-slate-50">
                <th className="py-3 px-3">{getText(lang, 'መለያ', 'ID')}</th>
                <th className="py-3 px-3">{getText(lang, 'ተጠቃሚ', 'User')}</th>
                <th className="py-3 px-3">{getText(lang, 'የስራ ድርሻ (Role)', 'Role')}</th>
                <th className="py-3 px-3">{getText(lang, 'ሁኔታ', 'Access State')}</th>
                <th className="py-3 px-3 text-right">
                  {getText(lang, 'የሲስተም አስተዳዳሪ እርምጃዎች', 'IT Admin Actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMembers.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-3 font-mono font-bold text-[#064E3B] tabular-nums">
                    {m.memberCode}
                  </td>
                  <td className="py-3 px-3">
                    <p className="font-semibold text-slate-900">
                      {getText(lang, m.fullNameAm, m.fullNameEn)}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {[m.phone, m.email].filter(Boolean).join(' · ') || '—'}
                      {m.googleEmail && m.googleEmail !== m.email
                        ? ` · G: ${m.googleEmail}`
                        : ''}
                    </p>
                  </td>
                  <td className="py-3 px-3">
                    <select
                      value={m.role}
                      disabled={m.id === currentUser.id}
                      onChange={(e) => {
                        const newRole = e.target.value as Role;
                        onManageAccess(m.id, m.accessStatus, newRole);
                        setActionNotice(
                          getText(
                            lang,
                            `የ ${m.fullNameAm} የስራ ድርሻ ወደ ${ROLE_LABELS[newRole].am} ተቀይሯል።`,
                            `Updated ${m.fullNameEn}'s role to ${ROLE_LABELS[newRole].en}.`
                          )
                        );
                      }}
                      className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white disabled:opacity-60"
                    >
                      {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r][lang]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3 px-3">
                    <span
                      className={`font-bold ${
                        m.accessStatus === 'active'
                          ? 'text-[#047857]'
                          : m.accessStatus === 'suspended'
                          ? 'text-red-700'
                          : 'text-[#D97706]'
                      }`}
                    >
                      {COPY[lang][m.accessStatus]}
                    </span>
                    {m.locked && (
                      <span className="ml-1.5 text-red-700 font-semibold">
                        ({getText(lang, 'የተቆለፈ', 'Locked')})
                      </span>
                    )}
                    {m.mustChangePassword && (
                      <p className="text-[11px] font-mono text-[#D97706] mt-0.5">
                        {getText(lang, 'ጊዜያዊ ቃል:', 'Temp:')}{' '}
                        {m.defaultTempPassword || DEFAULT_TEMP_PASSWORD}
                      </p>
                    )}
                    {m.lastPasswordResetAt && !m.mustChangePassword && (
                      <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                        Reset: {m.lastPasswordResetAt}
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      {m.accessStatus !== 'active' ? (
                        <button
                          type="button"
                          onClick={() => {
                            onManageAccess(m.id, 'active', undefined, effectiveTempPassword);
                            showCredentialsCard(m, effectiveTempPassword);
                            setActionNotice(
                              getText(
                                lang,
                                `ለ ${m.fullNameAm} የመግቢያ ፈቃድ እና ጊዜያዊ የይለፍ ቃል ተሰጥቷል።`,
                                `Activated access and assigned temporary password for ${m.fullNameEn}.`
                              )
                            );
                          }}
                          className="px-3 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white rounded-lg cursor-pointer font-semibold"
                        >
                          {getText(lang, 'ፈቃድ ስጥ', 'Grant / Activate')}
                        </button>
                      ) : (
                        m.id !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => {
                              onManageAccess(m.id, 'suspended');
                              setActionNotice(
                                getText(
                                  lang,
                                  `የ ${m.fullNameAm} መለያ ታግዷል።`,
                                  `Suspended access for ${m.fullNameEn}.`
                                )
                              );
                            }}
                            className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 rounded-lg cursor-pointer font-semibold"
                          >
                            {getText(lang, 'አግድ / አንሳ', 'Suspend / Revoke')}
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => setEditingMember(m)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-[#064E3B] rounded-lg cursor-pointer font-semibold"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{getText(lang, 'አርትዕ', 'Edit')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSilentPasswordReset(m)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#064E3B] border border-[#D97706]/30 rounded-lg cursor-pointer font-semibold"
                      >
                        <KeyRound className="w-3 h-3 text-[#D97706]" />
                        <span>{getText(lang, 'ጊዜያዊ ቃል ስጥ', 'Assign Temp Password')}</span>
                      </button>

                      {(m.locked || m.accessStatus === 'suspended') && (
                        <button
                          type="button"
                          onClick={() => {
                            onResetPasswordAndUnlock(m.id, 'unlock');
                            setActionNotice(
                              getText(
                                lang,
                                `የ ${m.fullNameAm} መለያ ተከፍቷል።`,
                                `Unlocked account for ${m.fullNameEn}.`
                              )
                            );
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-white hover:bg-slate-50 text-[#064E3B] border border-[#064E3B]/30 rounded-lg cursor-pointer font-semibold"
                        >
                          <LockOpen className="w-3 h-3" />
                          <span>{getText(lang, 'ክፈት', 'Unlock')}</span>
                        </button>
                      )}

                      {m.id !== currentUser.id && m.id !== 'mem-auditor' && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteConfirmMember(m);
                            setDeleteReason('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg cursor-pointer font-semibold"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{getText(lang, 'ሰርዝ', 'Delete')}</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {/* Deleted Members Viewer (የተሰረዙ አባላት መመልከቻ) */}
        {showDeletedMembers && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-red-800 flex items-center gap-1.5">
                  <UserX className="w-4 h-4" />
                  <span>
                    {getText(
                      lang,
                      `የተሰረዙ አባላት ዝርዝር (${deletedMembersList.length})`,
                      `Deleted Members Archive (${deletedMembersList.length})`
                    )}
                  </span>
                </h4>
                <p className="text-[11px] text-slate-500">
                  {getText(
                    lang,
                    'የተሰረዙ አባላት መረጃ እና የክፍያ ታሪክ እዚህ ይታያል፤ ከፈለጉ ወደ ንቁ አባላት መመለስ ይችላሉ።',
                    'View deleted members with their historical payment totals, restore them to active status, or remove permanently.'
                  )}
                </p>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={deletedSearch}
                  onChange={(e) => setDeletedSearch(e.target.value)}
                  placeholder={getText(
                    lang,
                    'የተሰረዘ አባል ፈልግ...',
                    'Search deleted members...'
                  )}
                  className="w-full sm:w-60 pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            {filteredDeletedMembers.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg">
                {getText(
                  lang,
                  'ምንም የተሰረዘ አባል የለም።',
                  'No deleted members found.'
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-red-200 bg-red-50/70 text-red-900 font-bold">
                      <th className="py-2.5 px-3">{getText(lang, 'መለያ', 'ID')}</th>
                      <th className="py-2.5 px-3">{getText(lang, 'የተሰረዘ አባል', 'Member')}</th>
                      <th className="py-2.5 px-3">{getText(lang, 'የተከፈለ ጠቅላላ', 'Total Paid')}</th>
                      <th className="py-2.5 px-3">{getText(lang, 'የተሰረዘበት መረጃ', 'Deletion Info')}</th>
                      <th className="py-2.5 px-3 text-right">{getText(lang, 'እርምጃዎች', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDeletedMembers.map((dm) => {
                      const breakdown = computeContributionBreakdown(dm, effectiveConfig);
                      const confirmingPerm = permDeleteId === dm.id;
                      return (
                        <tr key={dm.id} className="hover:bg-red-50/30">
                          <td className="py-2.5 px-3 font-mono font-bold text-slate-700 tabular-nums">
                            {dm.memberCode}
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-semibold text-slate-900">
                              {getText(lang, dm.fullNameAm, dm.fullNameEn)}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {dm.phone || '—'}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-[#064E3B] tabular-nums">
                            {formatETB(breakdown.totalPaid, lang)}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600">
                            <p className="font-mono text-slate-700">{dm.deletedAt}</p>
                            <p className="text-slate-500">
                              {getText(lang, 'በ:', 'By:')} {dm.deletedBy}
                            </p>
                            {dm.deleteReason && (
                              <p className="text-red-700 font-medium mt-0.5">
                                {getText(lang, 'ምክንያት:', 'Reason:')} {dm.deleteReason}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onRestoreMember(dm.id);
                                  setPermDeleteId(null);
                                  setActionNotice(
                                    getText(
                                      lang,
                                      `የ ${dm.fullNameAm} (${dm.memberCode}) መዝገብ ወደ ንቁ አባላት ተመልሷል።`,
                                      `Restored ${dm.fullNameEn} (${dm.memberCode}) to active members.`
                                    )
                                  );
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white rounded-lg cursor-pointer font-semibold"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{getText(lang, 'መልስ', 'Restore')}</span>
                              </button>

                              {!confirmingPerm ? (
                                <button
                                  type="button"
                                  onClick={() => setPermDeleteId(dm.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg cursor-pointer font-semibold"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{getText(lang, 'በቋሚነት አጥፋ', 'Purge')}</span>
                                </button>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onPermanentDeleteMember(dm.id);
                                      setPermDeleteId(null);
                                      setActionNotice(
                                        getText(
                                          lang,
                                          `የ ${dm.fullNameAm} መዝገብ በቋሚነት ተሰርዟል።`,
                                          `Permanently deleted ${dm.fullNameEn}.`
                                        )
                                      );
                                    }}
                                    className="px-2.5 py-1.5 bg-red-700 hover:bg-red-800 text-white rounded-lg cursor-pointer font-bold"
                                  >
                                    {getText(lang, 'አረጋግጥ', 'Confirm')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPermDeleteId(null)}
                                    className="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
                                  >
                                    {getText(lang, 'ተው', 'Cancel')}
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Technical System Settings & Benefit Payout Schedule Config */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-[#064E3B]">
            {getText(
              lang,
              'የክፍያ ተመን፣ የቅጣት እና የጥቅማጥቅም ቅንብሮች',
              'Dues, Late Penalty & Benefit Payout Settings'
            )}
          </h3>
          <p className="text-xs text-slate-500">
            {getText(
              lang,
              'ሲፈለግ ብቻ ለማስተካከል ክፈትን ይጫኑ።',
              'Open technical billing and benefit schedule configuration when needed.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowSettings((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
        >
          {showSettings ? <EyeOff className="w-3.5 h-3.5" /> : <Settings className="w-3.5 h-3.5" />}
          <span>
            {showSettings
              ? getText(lang, 'ቅንብር ደብቅ', 'Hide Settings')
              : getText(lang, 'ቅንብሮችን አሳይ', 'Open Settings')}
          </span>
        </button>
      </div>

      {showSettings && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Settings className="w-5 h-5 text-[#064E3B]" />
            <h3 className="text-base font-bold text-[#064E3B]">
              {getText(
                lang,
                'የወርሃዊ ክፍያ እና ቅጣት ቅንብር',
                'Monthly Dues & Auto-Penalty Config'
              )}
            </h3>
          </div>

          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg text-xs flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#064E3B]">
              <Calendar className="w-4 h-4 text-[#047857]" />
              <span>{getText(lang, 'የዛሬ የኢትዮጵያ ቀን፡', 'Today (Ethiopian Calendar):')}</span>
            </span>
            <span className="font-mono font-bold text-[#064E3B]">
              {formatEthiopianDate(ethToday, lang)}
            </span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateBillingConfig({
                ...effectiveConfig,
                monthlyFee,
                latePenaltyFee,
                autoPenaltyEnabled,
                penaltyStartMonthKey:
                  penaltyStartMonthKey.trim().toUpperCase() || 'EC-2019-01',
                openingBalance,
                contributionTargets: {
                  foundingFee: Math.max(0, Number(foundingTarget) || 0),
                  tentFee: Math.max(0, Number(tentTarget) || 0),
                  chairFee: Math.max(0, Number(chairTarget) || 0),
                },
                cbeAccountNumber: cbeAccountNumber.trim(),
                coopAccountNumber: coopAccountNumber.trim(),
              });
              setActionNotice(
                getText(
                  lang,
                  'የመዋጮ ተመን፣ የቅጣት እና የባንክ መለያ ቅንብሮች ተቀምጠዋል።',
                  'Contribution targets, billing rates, EC auto-penalty rules & payment accounts updated.'
                )
              );
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'መመስረቻ (ብር)', 'Founding (ETB)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={foundingTarget}
                  onChange={(e) => setFoundingTarget(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ድንኳን (ብር)', 'Tent (ETB)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={tentTarget}
                  onChange={(e) => setTentTarget(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ወንበር (ብር)', 'Chair (ETB)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={chairTarget}
                  onChange={(e) => setChairTarget(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ነባሪ ወርሃዊ (ETB)', 'Default Monthly (ETB)')}
                </label>
                <input
                  type="number"
                  min={10}
                  value={monthlyFee}
                  onChange={(e) => setMonthlyFee(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'የዘገየ ቅጣት (ETB/ወር)', 'Late Penalty (ETB/mo)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={latePenaltyFee}
                  onChange={(e) => setLatePenaltyFee(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="p-3 bg-amber-50/70 border border-[#D97706]/30 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#064E3B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPenaltyEnabled}
                    onChange={(e) => setAutoPenaltyEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-[#064E3B]"
                  />
                  <span>
                    {getText(
                      lang,
                      'በኢትዮጵያ ቀን አቆጣጠር ራስ-ሰር ቅጣት አንቃ',
                      'Enable Ethiopian Calendar Auto-Penalty'
                    )}
                  </span>
                </label>
                <input
                  type="text"
                  value={penaltyStartMonthKey}
                  onChange={(e) => setPenaltyStartMonthKey(e.target.value)}
                  placeholder="EC-2019-01"
                  title="Penalty Start Month (e.g. EC-2019-01)"
                  className="w-28 px-2 py-1 text-xs font-mono font-bold border border-slate-200 rounded bg-white text-center"
                />
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                {getText(
                  lang,
                  `እስከ ነሀሴ 2018 ዓ.ም (EC-2018-12) ቅጣት 0 ብር ነው። ከ ${formatMonthLabel(penaltyStartMonthKey || 'EC-2019-01', 'am')} ጀምሮ ወሩ ካለቀ በኋላ ከቀጣዩ ወር ቀን 1 ጀምሮ ላልተከፈለ እያንዳንዱ ወር ቅጣት በራስ-ሰር ይሰላል።`,
                  `0 ETB through Nehase 2018 E.C. Starting ${formatMonthLabel(penaltyStartMonthKey || 'EC-2019-01', 'en')}, each unpaid month accrues late penalty from Day 1 of the following Ethiopian month.`
                )}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {getText(lang, 'መነሻ የባንክ ሂሳብ (ETB)', 'Treasury Opening Balance (ETB)')}
              </label>
              <input
                type="number"
                min={0}
                value={openingBalance}
                onChange={(e) => setOpeningBalance(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <p className="text-xs font-bold text-[#064E3B]">
                {getText(lang, 'የዕድሩ ይፋዊ የክፍያ አካውንቶች', 'Official Edir Payment Accounts')}
              </p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {getText(lang, 'CBE ሂሳብ ቁጥር', 'CBE Account Number')}
                </label>
                <input
                  type="text"
                  value={cbeAccountNumber}
                  onChange={(e) => setCbeAccountNumber(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {getText(lang, 'Coop ባንክ ሂሳብ ቁጥር', 'Coop Bank Account Number')}
                </label>
                <input
                  type="text"
                  value={coopAccountNumber}
                  onChange={(e) => setCoopAccountNumber(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {getText(lang, 'የክፍያ ቅንብር አስቀምጥ', 'Save Billing Configuration')}
            </button>
          </form>

          {/* Dynamic Rate Timeline Periods (Preserves Historical Rates) */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <p className="text-xs font-bold text-[#064E3B]">
              {getText(
                lang,
                'የወርሃዊ መዋጮ የጊዜ ሰሌዳ (Historical & Future Rates)',
                'Monthly Rate Timeline (Past Rates Preserved)'
              )}
            </p>
            <div className="space-y-1.5">
              {(effectiveConfig.rateTimeline || []).map((rp) => (
                <div
                  key={rp.id}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-[11px]"
                >
                  <span className="font-semibold text-slate-800">
                    {getText(lang, rp.labelAm, rp.labelEn)}
                  </span>
                  <span className="font-mono font-bold text-[#064E3B]">
                    {formatETB(rp.monthlyRate, lang)}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <input
                type="text"
                value={rateStartMonth}
                onChange={(e) => setRateStartMonth(e.target.value)}
                placeholder="EC-2019-04"
                className="px-2 py-1 text-xs font-mono border border-slate-200 rounded"
              />
              <input
                type="number"
                min={10}
                value={rateAmount}
                onChange={(e) => setRateAmount(Number(e.target.value))}
                placeholder="New ETB/mo"
                className="px-2 py-1 text-xs font-mono border border-slate-200 rounded"
              />
              <input
                type="text"
                value={rateLabelAm}
                onChange={(e) => setRateLabelAm(e.target.value)}
                placeholder={getText(lang, 'መግለጫ (አማርኛ)', 'Label (Amharic)')}
                className="px-2 py-1 text-xs border border-slate-200 rounded"
              />
              <button
                type="button"
                onClick={() => {
                  if (!/^EC-\d{4}-\d{2}$/i.test(rateStartMonth.trim())) return;
                  const cleanStart = rateStartMonth.trim().toUpperCase();
                  const newPeriod: MonthlyRatePeriod = {
                    id: `rate-${Date.now()}`,
                    labelAm:
                      rateLabelAm.trim() ||
                      `${formatMonthLabel(cleanStart, 'am')} ጀምሮ (${rateAmount} ብር/ወር)`,
                    labelEn:
                      rateLabelEn.trim() ||
                      `${formatMonthLabel(cleanStart, 'en')} onwards (${rateAmount} ETB/mo)`,
                    startMonthKey: cleanStart,
                    monthlyRate: Math.max(10, Number(rateAmount) || 200),
                  };
                  onUpdateBillingConfig({
                    ...effectiveConfig,
                    rateTimeline: [
                      ...(effectiveConfig.rateTimeline || []),
                      newPeriod,
                    ],
                  });
                  setRateLabelAm('');
                  setRateLabelEn('');
                  setActionNotice(
                    getText(
                      lang,
                      `አዲስ ወርሃዊ ተመን ከ ${cleanStart} ጀምሮ ታክሏል።`,
                      `Added new monthly rate starting ${cleanStart}.`
                    )
                  );
                }}
                className="px-3 py-1 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded cursor-pointer"
              >
                {getText(lang, '+ አዲስ ተመን ጨምር', '+ Add Rate Period')}
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              {getText(lang, 'ንቁ የኢትዮጵያ ወር ጨምር (EC Month)', 'Add Active Ethiopian Calendar Month')}
            </label>
            <div className="flex gap-2">
              <input
                type="number"
                min={2017}
                max={2030}
                value={newEcYear}
                onChange={(e) => setNewEcYear(e.target.value)}
                className="w-20 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
              />
              <select
                value={newEcMonth}
                onChange={(e) => setNewEcMonth(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                {[
                  '01',
                  '02',
                  '03',
                  '04',
                  '05',
                  '06',
                  '07',
                  '08',
                  '09',
                  '10',
                  '11',
                  '12',
                ].map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(`EC-${newEcYear}-${m}`, lang)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const key = `EC-${newEcYear}-${newEcMonth}`;
                  if (effectiveConfig.activeBillingMonths.includes(key)) return;
                  onUpdateBillingConfig({
                    ...effectiveConfig,
                    activeBillingMonths: [
                      ...effectiveConfig.activeBillingMonths,
                      key,
                    ].sort(compareEcMonthKeys),
                  });
                  setActionNotice(
                    getText(
                      lang,
                      `አዲስ የክፍያ ወር ${formatMonthLabel(key, 'am')} ታክሏል።`,
                      `Added billing month ${formatMonthLabel(key, 'en')}.`
                    )
                  );
                }}
                className="px-3.5 py-1.5 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {getText(lang, 'ጨምር', 'Add Cycle')}
              </button>
            </div>
            <p className="text-[11px] font-mono text-slate-500">
              {effectiveConfig.activeBillingMonths
                .map((m) => formatMonthLabel(m, lang))
                .join(' · ')}
            </p>
          </div>

          <p className="text-[11px] text-slate-500 pt-2">
            Firebase (`performance-tracker-fcd90`):{' '}
            <span
              className={
                firebaseStatus.connected ? 'text-[#047857] font-semibold' : 'text-[#D97706]'
              }
            >
              {firebaseStatus.connected ? 'Connected' : firebaseStatus.note || 'Cached'}
            </span>
          </p>
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Sliders className="w-5 h-5 text-[#D97706]" />
            <h3 className="text-base font-bold text-[#064E3B]">
              {getText(
                lang,
                'የመረዳጃ ክፍያ መጠኖች ማስተካከያ (Benefit Payout Schedule)',
                'Benefit Payout Schedule Configuration'
              )}
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {state.benefitRules.map((rule) => (
              <div
                key={rule.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900">
                    {getText(lang, rule.categoryAm, rule.categoryEn)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {getText(lang, rule.descriptionAm, rule.descriptionEn)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={0}
                    value={benefitDrafts[rule.id] ?? rule.amount}
                    onChange={(e) =>
                      setBenefitDrafts((prev) => ({
                        ...prev,
                        [rule.id]: Number(e.target.value),
                      }))
                    }
                    className="w-28 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg text-right"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const nextAmt = benefitDrafts[rule.id] ?? rule.amount;
                      onUpdateBenefitRule({ ...rule, amount: nextAmt });
                      setActionNotice(
                        getText(
                          lang,
                          `የ ${rule.categoryAm} ክፍያ ወደ ${formatETB(nextAmt, lang)} ተቀይሯል።`,
                          `Updated ${rule.categoryEn} payout to ${formatETB(nextAmt, lang)}.`
                        )
                      );
                    }}
                    className="px-3.5 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    {COPY[lang].save}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      )}

      {/* 2B. On-Demand Ethiopian Calendar Penalty Inspector */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#D97706]" />
              <h3 className="text-sm font-bold text-[#064E3B]">
                {getText(
                  lang,
                  'የኢትዮጵያ ቀን አቆጣጠር የቅጣት ስሌት መመርመሪያ (Meskerem 2019+)',
                  'Ethiopian Calendar Penalty Inspector (Meskerem 2019+)'
                )}
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {getText(
                lang,
                `ዛሬ: ${ethToday.formattedAm} · እስከ ነሀሴ 2018 ዓ.ም (0 ብር ቅጣት) · ከመስከረም 2019 ጀምሮ የቀጣዩ ወር ቀን 1 ሲገባ ${effectiveConfig.latePenaltyFee} ብር/ወር`,
                `Today: ${ethToday.formattedEn} · Grace through Nehase 2018 (0 ETB) · ${effectiveConfig.latePenaltyFee} ETB/mo from Day 1 of next EC month starting Meskerem 2019`
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPenaltyInspector((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-bold rounded-lg cursor-pointer shrink-0"
          >
            {showPenaltyInspector ? (
              <EyeOff className="w-3.5 h-3.5 text-[#D97706]" />
            ) : (
              <Eye className="w-3.5 h-3.5 text-[#047857]" />
            )}
            <span>
              {showPenaltyInspector
                ? getText(lang, 'መመርመሪያ ደብቅ', 'Hide Inspector')
                : getText(lang, 'የአባል ቅጣት ስሌት መርምር', 'Inspect Member Penalty')}
            </span>
          </button>
        </div>

        {showPenaltyInspector && (() => {
          const matchingMembers = state.members.filter((m) => {
            const q = inspectorSearch.trim().toLowerCase();
            if (!q) return true;
            return (
              m.fullNameAm.toLowerCase().includes(q) ||
              m.fullNameEn.toLowerCase().includes(q) ||
              m.memberCode.toLowerCase().includes(q)
            );
          });
          const inspectedMember =
            matchingMembers.find((m) => m.id === inspectorMemberId) ||
            matchingMembers[0] ||
            state.members[0];
          if (!inspectedMember) return null;
          const fin = computeMemberFinancials(inspectedMember, state);

          return (
            <div className="pt-4 border-t border-slate-100 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={inspectorSearch}
                    onChange={(e) => setInspectorSearch(e.target.value)}
                    placeholder={COPY[lang].searchPlaceholder}
                    className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <select
                  value={inspectedMember.id}
                  onChange={(e) => setInspectorMemberId(e.target.value)}
                  className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white"
                >
                  {matchingMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.memberCode} — {getText(lang, m.fullNameAm, m.fullNameEn)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-[11px] text-slate-500">
                    {getText(lang, 'የኢትዮጵያ ቀን', 'Current EC Date')}
                  </p>
                  <p className="font-bold text-[#064E3B] mt-0.5">
                    {formatEthiopianDate(fin.ethToday, lang)}
                  </p>
                </div>
                <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg">
                  <p className="text-[11px] text-emerald-800">
                    {getText(lang, 'ከቅጣት ነፃ (እስከ ነሀሴ 2018)', 'Grace Unpaid (≤2018-12)')}
                  </p>
                  <p className="font-mono font-bold text-emerald-900 mt-0.5">
                    {fin.graceUnpaidMonths.length} {getText(lang, 'ወራት (0 ብር)', 'mos (0 ETB)')}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-[11px] text-slate-500">
                    {getText(lang, 'የአሁኑ ወር ሁኔታ', 'Current EC Month')}
                  </p>
                  <p className="font-bold text-slate-800 mt-0.5">
                    {fin.currentMonthUnpaid
                      ? getText(
                          lang,
                          `${fin.ethToday.monthNameAm} (ገና ቅጣት የለም)`,
                          `${fin.ethToday.monthNameEn} (0 penalty yet)`
                        )
                      : getText(lang, 'ተከፍሏል', 'Settled')}
                  </p>
                </div>
                <div className="p-3 bg-amber-50/80 border border-[#D97706]/40 rounded-lg">
                  <p className="text-[11px] text-[#D97706]">
                    {getText(lang, 'ጠቅላላ የ2019+ ራስ-ሰር ቅጣት', 'Total Auto-Penalty (2019+)')}
                  </p>
                  <p className="font-mono font-bold text-red-700 text-sm mt-0.5">
                    {formatETB(fin.autoPenaltyDue, lang)} ({fin.penalizedMonths.length} ×{' '}
                    {fin.penaltyPerMonth})
                  </p>
                </div>
              </div>

              {fin.penaltyBreakdownItems.length > 0 ? (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[#064E3B] font-bold">
                        <th className="py-2 px-3">{getText(lang, 'የኢትዮጵያ ወር', 'EC Month')}</th>
                        <th className="py-2 px-3 text-right">{getText(lang, 'ተመን', 'Rate')}</th>
                        <th className="py-2 px-3 text-right">{getText(lang, 'የተከፈለ', 'Paid')}</th>
                        <th className="py-2 px-3 text-right">{getText(lang, 'ቀሪ', 'Remaining')}</th>
                        <th className="py-2 px-3 text-right">{getText(lang, 'ቅጣት', 'Penalty')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fin.penaltyBreakdownItems.map((it) => (
                        <tr key={it.monthKey}>
                          <td className="py-2 px-3 font-semibold text-slate-900">
                            {formatMonthLabel(it.monthKey, lang)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{it.rate}</td>
                          <td className="py-2 px-3 text-right font-mono text-[#047857]">{it.paid}</td>
                          <td className="py-2 px-3 text-right font-mono text-[#D97706]">{it.remaining}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-red-700">
                            +{formatETB(it.penalty, lang)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-[#047857] font-semibold">
                  {getText(
                    lang,
                    'ለዚህ አባል ከመስከረም 2019 ጀምሮ በቀን 1+ የዘገየ ወርሃዊ ቅጣት የለም (0 ብር)።',
                    'Zero late penalties accrued from Meskerem 2019 onwards for this member (0 ETB).'
                  )}
                </p>
              )}
            </div>
          );
        })()}
      </section>

      {/* 3. Fast Contribution Ledger Bulk Grid */}
      <ContributionBulkGrid
        lang={lang}
        state={state}
        onBulkSaveContributions={onBulkSaveContributions}
        onOpenMemberEdit={(m) => setEditingMember(m)}
        onNotice={setActionNotice}
      />

      {/* 4. Historical Excel / CSV Data Migration Tool */}
      <ExcelMigrationTool
        lang={lang}
        existingMembers={state.members}
        onMigrate={onMigrateExcelMembers}
        onNotice={setActionNotice}
      />

      {/* 4. Pre-Go-Live Test Data Reset (Strict Safety Warning) */}
      <section className="bg-white border-2 border-red-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-bold">
                {getText(
                  lang,
                  'የሙከራ ዳታ አጽዳ (Clear Test Data — ከቀጥታ ስራ በፊት ብቻ)',
                  'Clear Test Data (Pre-Go-Live Reset Only)'
                )}
              </h3>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed max-w-2xl">
              {getText(
                lang,
                'ማስጠንቀቂያ፡ ዕድሩ መደበኛ የቀጥታ ስራ ከጀመረ በኋላ የአባላትን እውነተኛ ክፍያዎች፣ ደረሰኞችና መዛግብት በስህተት እንዳያጠፉ ይህን መሣሪያ ከቀጥታ ስራ በፊት ብቻ ይጠቀሙ። የ7ቱ ኮሚቴ አባላት መለያዎች በራስ-ሰር ተጠብቀው ይቆያሉ።',
                'SAFETY WARNING: Use this reset ONLY before Go-Live to wipe test receipts, test payouts, test attendance, and test entries. Never run this once live Edir operations have started. The 7 Executive Committee accounts remain intact.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowClearModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-lg cursor-pointer shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>{getText(lang, 'የሙከራ ዳታ አጽዳ', 'Clear Test Data')}</span>
          </button>
        </div>
      </section>

      {editingMember && (
        <EditMemberModal
          lang={lang}
          member={editingMember}
          canEditRoleAndAccess
          billingConfig={state.billingConfig}
          onClose={() => setEditingMember(null)}
          onSave={(updated, summary) => {
            onUpdateMember(updated, summary);
            setEditingMember(null);
            setActionNotice(
              getText(
                lang,
                `የ ${updated.fullNameAm} (${updated.memberCode}) መረጃ ተስተካክሎ ተቀምጧል።`,
                `Updated member record for ${updated.fullNameEn} (${updated.memberCode}).`
              )
            );
          }}
        />
      )}

      {deleteConfirmMember && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-red-700">
                <Trash2 className="w-5 h-5 shrink-0" />
                <h3 className="text-base font-bold">
                  {getText(lang, 'አባል መሰረዣ ማረጋገጫ', 'Confirm Member Deletion')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConfirmMember(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {getText(
                lang,
                `${deleteConfirmMember.fullNameAm} (${deleteConfirmMember.memberCode}) ከንቁ አባላት ዝርዝር ተሰርዞ ወደ "የተሰረዙ አባላት" መዝገብ እንዲዘዋወር ይፈልጋሉ? አስፈላጊ ከሆነ በኋላ መልሰው ማስገባት ይችላሉ።`,
                `Move ${deleteConfirmMember.fullNameEn} (${deleteConfirmMember.memberCode}) out of active members into Deleted Members? You can inspect or restore their record later.`
              )}
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {getText(
                  lang,
                  'የተሰረዘበት ምክንያት (አማራጭ)',
                  'Deletion Reason (Optional)'
                )}
              </label>
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder={getText(
                  lang,
                  'ለምሳሌ፡ ዕድሩን ለቀዋል / የተደጋገመ መዝገብ',
                  'e.g., Left Edir / Duplicate entry'
                )}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmMember(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                {getText(lang, 'ተው', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = deleteConfirmMember;
                  onDeleteMember(target.id, deleteReason);
                  setDeleteConfirmMember(null);
                  setDeleteReason('');
                  setShowDeletedMembers(true);
                  setActionNotice(
                    getText(
                      lang,
                      `${target.fullNameAm} (${target.memberCode}) ወደ የተሰረዙ አባላት ዝርዝር ተዛውሯል።`,
                      `Moved ${target.fullNameEn} (${target.memberCode}) to Deleted Members.`
                    )
                  );
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{getText(lang, 'አዎ፣ ሰርዝ', 'Yes, Delete Member')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showClearModal && (
        <ClearTestDataModal
          lang={lang}
          state={state}
          onClose={() => setShowClearModal(false)}
          onConfirmClear={async (options) => {
            const res = await onClearTestData(options);
            if (res.ok) {
              setActionNotice(
                getText(
                  lang,
                  'የሙከራ ዳታ በሙሉ ጸድቶ ስርዓቱ ለቀጥታ ስራ ዝግጁ ሆኗል።',
                  'Test operational data cleared cleanly and synced to Firestore.'
                )
              );
            }
            return res;
          }}
        />
      )}
    </div>
  );
};
