import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  Save,
  Trash2,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  AccessStatus,
  BillingConfig,
  ContributionLedger,
  ContributionStatus,
  FamilyMember,
  Language,
  MemberApprovalStatus,
  MemberRecord,
  ResidenceZone,
  Role,
} from '../types';
import { COPY, ROLE_LABELS, formatETB, formatMonthLabel, getText } from '../i18n';
import {
  allocateMonthlyPayments,
  compareEcMonthKeys,
  computeCategorySummary,
  derivePaidMonthsFromLedger,
  getEffectiveBillingConfig,
  getMemberContributionLedger,
  getMonthlyRateForEcMonth,
} from '../utils/billing';

interface EditMemberModalProps {
  lang: Language;
  member: MemberRecord;
  canEditRoleAndAccess: boolean;
  readOnly?: boolean;
  billingConfig: BillingConfig;
  onClose: () => void;
  onSave: (updatedMember: MemberRecord, changeSummary: string) => void;
}

const RELATIONSHIP_LABELS: Record<
  FamilyMember['relationship'],
  { am: string; en: string }
> = {
  spouse: { am: 'ባለቤት (Spouse)', en: 'Spouse' },
  child: { am: 'ልጅ (Child)', en: 'Child' },
  parent: { am: 'ወላጅ (Parent)', en: 'Parent' },
  sibling: { am: 'እህት / ወንድም (Sibling)', en: 'Sibling' },
  dependent: { am: 'ተረጂ / ቤተሰብ (Dependent)', en: 'Dependent' },
};

function statusLabel(status: ContributionStatus, lang: Language): string {
  if (status === 'paid_full') return COPY[lang].paidFull;
  if (status === 'partial') return COPY[lang].partial;
  return COPY[lang].unpaid;
}

function statusBadgeClass(status: ContributionStatus): string {
  if (status === 'paid_full')
    return 'bg-[#047857]/10 text-[#047857] border-[#047857]/30';
  if (status === 'partial')
    return 'bg-[#F59E0B]/15 text-[#D97706] border-[#D97706]/30';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export const EditMemberModal: React.FC<EditMemberModalProps> = ({
  lang,
  member,
  canEditRoleAndAccess,
  readOnly = false,
  billingConfig,
  onClose,
  onSave,
}) => {
  const effectiveConfig = useMemo(
    () => getEffectiveBillingConfig(billingConfig),
    [billingConfig]
  );
  const targets = effectiveConfig.contributionTargets!;

  const [fullNameAm, setFullNameAm] = useState(member.fullNameAm);
  const [fullNameEn, setFullNameEn] = useState(member.fullNameEn);
  const [phone, setPhone] = useState(member.phone);
  const [email, setEmail] = useState(member.email);
  const [residenceZone, setResidenceZone] = useState<ResidenceZone>(
    member.residenceZone
  );
  const [residenceCityAm, setResidenceCityAm] = useState(member.residenceCityAm);
  const [residenceCityEn, setResidenceCityEn] = useState(member.residenceCityEn);
  const [kebele, setKebele] = useState(member.kebele || '');
  const [joinedDate, setJoinedDate] = useState(member.joinedDate);

  const [role, setRole] = useState<Role>(member.role);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>(
    member.accessStatus
  );
  const [approvalStatus, setApprovalStatus] = useState<MemberApprovalStatus>(
    member.approvalStatus
  );

  // Contribution Ledger state (zero assumed full payments)
  const initialLedger = useMemo(
    () => getMemberContributionLedger(member, effectiveConfig),
    [member, effectiveConfig]
  );
  const [foundingPaid, setFoundingPaid] = useState<number>(
    initialLedger.foundingPaid
  );
  const [tentPaid, setTentPaid] = useState<number>(initialLedger.tentPaid);
  const [chairPaid, setChairPaid] = useState<number>(initialLedger.chairPaid);
  const [monthlyPayments, setMonthlyPayments] = useState<Record<string, number>>(
    initialLedger.monthlyPayments
  );

  const [legacyPaidBalance, setLegacyPaidBalance] = useState<number>(
    member.legacyPaidBalance || 0
  );
  const [legacyBalanceDueAdjustment, setLegacyBalanceDueAdjustment] =
    useState<number>(member.legacyBalanceDueAdjustment || 0);
  const [legacyImportNote, setLegacyImportNote] = useState(
    member.legacyImportNote || ''
  );

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>(
    member.familyMembers || []
  );
  const [newFamNameAm, setNewFamNameAm] = useState('');
  const [newFamNameEn, setNewFamNameEn] = useState('');
  const [newFamRel, setNewFamRel] =
    useState<FamilyMember['relationship']>('child');
  const [newFamAge, setNewFamAge] = useState<number>(10);
  const [formError, setFormError] = useState('');

  const sortedActiveMonths = useMemo(
    () => [...effectiveConfig.activeBillingMonths].sort(compareEcMonthKeys),
    [effectiveConfig.activeBillingMonths]
  );
  const advancePaidMonths = useMemo(() => {
    const activeSet = new Set(sortedActiveMonths);
    return Object.keys(monthlyPayments)
      .filter(
        (k) =>
          /^EC-/i.test(k) &&
          !activeSet.has(k) &&
          Math.max(0, Number(monthlyPayments[k]) || 0) > 0
      )
      .sort(compareEcMonthKeys);
  }, [sortedActiveMonths, monthlyPayments]);
  const months2017 = useMemo(
    () => sortedActiveMonths.filter((m) => /^EC-2017-/i.test(m)),
    [sortedActiveMonths]
  );
  const months2018Plus = useMemo(
    () => sortedActiveMonths.filter((m) => !/^EC-2017-/i.test(m)),
    [sortedActiveMonths]
  );

  const ledgerSummary = useMemo(() => {
    const founding = computeCategorySummary(foundingPaid, targets.foundingFee);
    const tent = computeCategorySummary(
      tentPaid,
      initialLedger.tentTargetOverride ?? targets.tentFee
    );
    const chair = computeCategorySummary(
      chairPaid,
      initialLedger.chairTargetOverride ?? targets.chairFee
    );

    const sumMonths = (keys: string[], extraKeys: string[] = []) => {
      let target = 0;
      let activePaid = 0;
      keys.forEach((k) => {
        target += getMonthlyRateForEcMonth(k, effectiveConfig);
        activePaid += Math.max(0, Number(monthlyPayments[k]) || 0);
      });
      const advancePaid = extraKeys.reduce(
        (sum, k) => sum + Math.max(0, Number(monthlyPayments[k]) || 0),
        0
      );
      const base = computeCategorySummary(activePaid, target);
      return {
        ...base,
        paid: Math.round((activePaid + advancePaid) * 100) / 100,
        credit: Math.round((base.credit + advancePaid) * 100) / 100,
        status:
          activePaid + advancePaid <= 0
            ? ('unpaid' as const)
            : base.remaining <= 0
            ? ('paid_full' as const)
            : ('partial' as const),
      };
    };

    const m2017 = sumMonths(months2017);
    const m2018Plus = sumMonths(months2018Plus, advancePaidMonths);

    const totalTarget =
      founding.target + tent.target + chair.target + m2017.target + m2018Plus.target;
    const totalPaid =
      founding.paid + tent.paid + chair.paid + m2017.paid + m2018Plus.paid;
    const totalRemaining =
      founding.remaining +
      tent.remaining +
      chair.remaining +
      m2017.remaining +
      m2018Plus.remaining;
    const totalCredit =
      founding.credit + tent.credit + chair.credit + m2017.credit + m2018Plus.credit;

    return {
      founding,
      tent,
      chair,
      m2017,
      m2018Plus,
      totalTarget,
      totalPaid,
      totalRemaining,
      totalCredit,
    };
  }, [
    foundingPaid,
    tentPaid,
    chairPaid,
    monthlyPayments,
    targets,
    months2017,
    months2018Plus,
    advancePaidMonths,
    effectiveConfig,
  ]);

  const setMonthPaidValue = (monthKey: string, value: number) => {
    const clean = Math.max(0, Number(value) || 0);
    setMonthlyPayments((prev) => ({ ...prev, [monthKey]: clean }));
  };

  const applyPeriodBulkAmount = (keys: string[], totalAmount: number) => {
    setMonthlyPayments((prev) =>
      allocateMonthlyPayments(keys, effectiveConfig, totalAmount, prev)
    );
  };

  const fillPeriodFull = (keys: string[]) => {
    setMonthlyPayments((prev) => {
      const next = { ...prev };
      keys.forEach((k) => {
        next[k] = getMonthlyRateForEcMonth(k, effectiveConfig);
      });
      return next;
    });
  };

  const clearPeriodUnpaid = (keys: string[]) => {
    setMonthlyPayments((prev) => {
      const next = { ...prev };
      keys.forEach((k) => {
        next[k] = 0;
      });
      return next;
    });
  };

  const handleAddFamily = () => {
    if (!newFamNameAm.trim() && !newFamNameEn.trim()) return;
    const item: FamilyMember = {
      id: `fam-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      fullNameAm: newFamNameAm.trim() || newFamNameEn.trim(),
      fullNameEn: newFamNameEn.trim() || newFamNameAm.trim(),
      relationship: newFamRel,
      age: Math.max(0, Number(newFamAge) || 0),
    };
    setFamilyMembers((prev) => [...prev, item]);
    setNewFamNameAm('');
    setNewFamNameEn('');
    setNewFamAge(10);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    if (!fullNameAm.trim() && !fullNameEn.trim()) {
      setFormError(
        getText(lang, 'እባክዎ የአባሉን ስም ያስገቡ።', 'Please provide the member full name.')
      );
      return;
    }

    const normalizedContributions: ContributionLedger = {
      foundingPaid: Math.max(0, Number(foundingPaid) || 0),
      tentPaid: Math.max(0, Number(tentPaid) || 0),
      chairPaid: Math.max(0, Number(chairPaid) || 0),
      ...(initialLedger.tentTargetOverride !== undefined
        ? { tentTargetOverride: initialLedger.tentTargetOverride }
        : {}),
      ...(initialLedger.chairTargetOverride !== undefined
        ? { chairTargetOverride: initialLedger.chairTargetOverride }
        : {}),
      monthlyPayments: Object.fromEntries(
        Object.entries(monthlyPayments).map(([k, v]) => [
          k,
          Math.max(0, Number(v) || 0),
        ])
      ),
      lastUpdatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };

    const derivedPaidMonths = derivePaidMonthsFromLedger(
      normalizedContributions,
      effectiveConfig
    );

    const updated: MemberRecord = {
      ...member,
      fullNameAm: fullNameAm.trim() || fullNameEn.trim(),
      fullNameEn: fullNameEn.trim() || fullNameAm.trim(),
      phone: phone.trim(),
      email: email.trim(),
      residenceZone,
      residenceCityAm:
        residenceCityAm.trim() ||
        (residenceZone === 'aleta_wondo' ? 'አለታ ወንዶ' : 'ውጪ'),
      residenceCityEn:
        residenceCityEn.trim() ||
        (residenceZone === 'aleta_wondo' ? 'Aleta Wondo' : 'Outside Aleta Wondo'),
      kebele: kebele.trim() || undefined,
      joinedDate: joinedDate || member.joinedDate,
      paidMonths: derivedPaidMonths,
      contributions: normalizedContributions,
      familyMembers,
      legacyPaidBalance: Math.max(0, Number(legacyPaidBalance) || 0),
      legacyBalanceDueAdjustment: Math.max(
        0,
        Number(legacyBalanceDueAdjustment) || 0
      ),
      legacyImportNote: legacyImportNote.trim() || undefined,
      ...(canEditRoleAndAccess
        ? {
            role,
            accessStatus,
            approvalStatus,
            isItAdmin: role === 'auditor' ? true : member.isItAdmin,
          }
        : {}),
    };

    const summary = `Updated ${updated.memberCode} (${updated.fullNameEn}): paid=${ledgerSummary.totalPaid} ETB, remaining=${ledgerSummary.totalRemaining} ETB, credit=${ledgerSummary.totalCredit} ETB`;
    onSave(updated, summary);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="bg-[#064E3B] text-white px-5 py-4 border-b-2 border-[#D97706] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <UserCog className="w-5 h-5 text-[#F59E0B] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                {getText(lang, 'የአባል መረጃ እና የመዋጮ መዝገብ', 'Member Record & Contribution Matrix')} —{' '}
                <span className="font-mono text-[#F59E0B]">{member.memberCode}</span>
                {readOnly && (
                  <span className="ml-2 inline-block px-2 py-0.5 text-[10px] font-bold bg-white/15 text-[#F59E0B] rounded">
                    {getText(lang, 'ለዕይታ ብቻ (የተጠበቀ)', 'Read-Only')}
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-white/80 truncate">
                {getText(lang, member.fullNameAm, member.fullNameEn)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            aria-label={getText(lang, 'ዝጋ', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6 space-y-6">
          {readOnly && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs font-semibold text-amber-900">
              {getText(
                lang,
                'ለደህንነት ሲባል ይህ የአባል ክፍያ ዝርዝር ለዕይታ ብቻ የቀረበ ነው — የተከፈሉ ክፍያዎችን መቀየር ወይም መሰረዝ አይቻልም።',
                'Read-only security mode: paid contributions cannot be modified or deleted from this view.'
              )}
            </div>
          )}
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-semibold text-red-700">
              {formError}
            </div>
          )}

          <fieldset disabled={readOnly} className="space-y-6">

          {/* 1. Identity & Contact */}
          <section className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#064E3B] border-b border-slate-100 pb-1.5">
              {getText(lang, '1. የግል እና የአድራሻ መረጃ', '1. Personal & Contact Details')}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ሙሉ ስም (አማርኛ)', 'Full Name (Amharic)')}
                </label>
                <input
                  type="text"
                  required
                  value={fullNameAm}
                  onChange={(e) => setFullNameAm(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ሙሉ ስም (English)', 'Full Name (English)')}
                </label>
                <input
                  type="text"
                  required
                  value={fullNameEn}
                  onChange={(e) => setFullNameEn(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ስልክ ቁጥር', 'Phone Number')}
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ኢሜይል', 'Email Address')}
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'የመኖሪያ ክልል / ዞን', 'Residence Zone')}
                </label>
                <select
                  value={residenceZone}
                  onChange={(e) => {
                    const z = e.target.value as ResidenceZone;
                    setResidenceZone(z);
                    if (z === 'aleta_wondo' && residenceCityEn.toLowerCase().includes('out')) {
                      setResidenceCityAm('አለታ ወንዶ');
                      setResidenceCityEn('Aleta Wondo');
                    }
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="aleta_wondo">{COPY[lang].aletaWondo}</option>
                  <option value="outside">{COPY[lang].outsideAletaWondo}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ከተማ / አድራሻ (አማርኛ)', 'City / Address (Am)')}
                </label>
                <input
                  type="text"
                  value={residenceCityAm}
                  onChange={(e) => setResidenceCityAm(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'ከተማ / አድራሻ (English)', 'City / Address (En)')}
                </label>
                <input
                  type="text"
                  value={residenceCityEn}
                  onChange={(e) => setResidenceCityEn(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {getText(lang, 'ቀበሌ', 'Kebele')}
                  </label>
                  <input
                    type="text"
                    value={kebele}
                    onChange={(e) => setKebele(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {getText(lang, 'የተመዘገበበት ቀን', 'Joined Date')}
                  </label>
                  <input
                    type="date"
                    value={joinedDate}
                    onChange={(e) => setJoinedDate(e.target.value)}
                    className="w-full px-2 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 2. Role & Status (IT System Admin Only) */}
          {canEditRoleAndAccess && (
            <section className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#064E3B] border-b border-slate-100 pb-1.5">
                {getText(
                  lang,
                  '2. የአባልነት ሁኔታ እና የስራ ድርሻ (IT አስተዳዳሪ)',
                  '2. Membership Status & Role (IT Admin)'
                )}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {getText(lang, 'የስራ ድርሻ (Role)', 'Role')}
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as Role)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r][lang]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {getText(lang, 'የመግቢያ ሁኔታ', 'Access Status')}
                  </label>
                  <select
                    value={accessStatus}
                    onChange={(e) => setAccessStatus(e.target.value as AccessStatus)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="active">{COPY[lang].active}</option>
                    <option value="pending">{COPY[lang].pending}</option>
                    <option value="suspended">{COPY[lang].suspended}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {getText(lang, 'የሰብሳቢ ማጽደቂያ', 'Approval Status')}
                  </label>
                  <select
                    value={approvalStatus}
                    onChange={(e) =>
                      setApprovalStatus(e.target.value as MemberApprovalStatus)
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="approved">{COPY[lang].approved}</option>
                    <option value="pending_chairman">{COPY[lang].pending}</option>
                    <option value="rejected">{COPY[lang].rejected}</option>
                  </select>
                </div>
              </div>
            </section>
          )}

          {/* 3. Contribution Matrix Editor (Founding, Tent, Chair, Monthly 2017 & 2018+) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#D97706]" />
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#064E3B]">
                  {getText(
                    lang,
                    '3. የመዋጮ መዝገብ — በሙሉ / በከፊል / ያልተከፈለ',
                    '3. Contribution Ledger — Full / Partial / Unpaid'
                  )}
                </h4>
              </div>
              <p className="text-[11px] text-slate-500">
                {getText(
                  lang,
                  'ለእያንዳንዱ መዋጮ በሙሉ ወይም የከፊል መጠን (ብር) በቀጥታ ያስገቡ።',
                  'Enter exact paid ETB (supports partial, full, or overpayment credit).'
                )}
              </p>
            </div>

            {/* Live Member Balance Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <p className="text-[10px] font-semibold text-slate-500">
                  {getText(lang, 'ጠቅላላ የሚጠበቅ መዋጮ', 'Total Target Due')}
                </p>
                <p className="text-sm font-bold font-mono text-slate-900 mt-0.5">
                  {formatETB(ledgerSummary.totalTarget, lang)}
                </p>
              </div>
              <div className="p-3 bg-[#047857]/10 border border-[#047857]/25 rounded-xl">
                <p className="text-[10px] font-semibold text-[#047857]">
                  {getText(lang, 'ጠቅላላ የተከፈለ', 'Total Paid')}
                </p>
                <p className="text-sm font-bold font-mono text-[#064E3B] mt-0.5">
                  {formatETB(ledgerSummary.totalPaid, lang)}
                </p>
              </div>
              <div className="p-3 bg-amber-50 border border-[#D97706]/30 rounded-xl">
                <p className="text-[10px] font-semibold text-[#D97706]">
                  {getText(lang, 'ቀሪ / ዕዳ (Remaining)', 'Remaining Arrears')}
                </p>
                <p className="text-sm font-bold font-mono text-[#D97706] mt-0.5">
                  {formatETB(ledgerSummary.totalRemaining, lang)}
                </p>
              </div>
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                <p className="text-[10px] font-semibold text-emerald-700">
                  {getText(lang, 'ትርፍ ክፍያ (Credit)', 'Overpayment Credit')}
                </p>
                <p className="text-sm font-bold font-mono text-emerald-800 mt-0.5">
                  {formatETB(ledgerSummary.totalCredit, lang)}
                </p>
              </div>
            </div>

            {/* Category Table: Founding, Tent, Chair */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[#064E3B] font-bold">
                    <th className="py-2.5 px-3">{getText(lang, 'የመዋጮ አይነት', 'Contribution Type')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'ታሳቢ መጠን', 'Target')}</th>
                    <th className="py-2.5 px-3">{getText(lang, 'የተከፈለ (ETB)', 'Amount Paid (ETB)')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'ቀሪ / ትርፍ', 'Remaining / Credit')}</th>
                    <th className="py-2.5 px-3">{getText(lang, 'ሁኔታ', 'Status')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'ፈጣን ሙሌት', 'Quick Fill')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(
                    [
                      {
                        key: 'founding',
                        labelAm: 'የመመስረቻ ክፍያ',
                        labelEn: 'Founding / Registration Fee',
                        value: foundingPaid,
                        setter: setFoundingPaid,
                        summary: ledgerSummary.founding,
                      },
                      {
                        key: 'tent',
                        labelAm: 'የድንኳን መዋጮ',
                        labelEn: 'Tent Contribution',
                        value: tentPaid,
                        setter: setTentPaid,
                        summary: ledgerSummary.tent,
                      },
                      {
                        key: 'chair',
                        labelAm: 'የወንበር መዋጮ',
                        labelEn: 'Chair Contribution',
                        value: chairPaid,
                        setter: setChairPaid,
                        summary: ledgerSummary.chair,
                      },
                    ] as const
                  ).map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        {getText(lang, row.labelAm, row.labelEn)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                        {formatETB(row.summary.target, lang)}
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.value}
                          onChange={(e) =>
                            row.setter(Math.max(0, Number(e.target.value) || 0))
                          }
                          className="w-28 px-2.5 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-lg bg-white text-[#064E3B]"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {row.summary.credit > 0 ? (
                          <span className="text-emerald-700 font-bold">
                            +{formatETB(row.summary.credit, lang)}
                          </span>
                        ) : (
                          <span
                            className={
                              row.summary.remaining > 0
                                ? 'text-[#D97706] font-semibold'
                                : 'text-[#047857]'
                            }
                          >
                            {formatETB(row.summary.remaining, lang)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-bold rounded border ${statusBadgeClass(
                            row.summary.status
                          )}`}
                        >
                          {statusLabel(row.summary.status, lang)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => row.setter(row.summary.target)}
                          className="px-2.5 py-1 text-[11px] font-bold bg-[#064E3B] hover:bg-[#047857] text-white rounded cursor-pointer"
                        >
                          {getText(lang, 'በሙሉ', 'Full')}
                        </button>
                        <button
                          type="button"
                          onClick={() => row.setter(0)}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded cursor-pointer"
                        >
                          {getText(lang, '0 (ያልተከፈለ)', 'Unpaid')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Period 1: Monthly Dues 2017 (Tahsas - Nehase, 9 months @ 100 ETB/mo) */}
            {months2017.length > 0 && (
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-bold text-[#064E3B]">
                        {getText(
                          lang,
                          'ወርሃዊ መዋጮ (ታህሳስ 2017 – ነሀሴ 2017 · 100 ብር/ወር)',
                          'Monthly Dues (Tahsas 2017 – Nehase 2017 · 100 ETB/mo)'
                        )}
                      </p>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold rounded border ${statusBadgeClass(
                          ledgerSummary.m2017.status
                        )}`}
                      >
                        {statusLabel(ledgerSummary.m2017.status, lang)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 font-mono mt-0.5">
                      {getText(lang, 'የተከፈለ፡', 'Paid:')} {formatETB(ledgerSummary.m2017.paid, lang)} /{' '}
                      {formatETB(ledgerSummary.m2017.target, lang)} ·{' '}
                      {getText(lang, 'ቀሪ፡', 'Remaining:')} {formatETB(ledgerSummary.m2017.remaining, lang)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      placeholder={getText(lang, 'ጠቅላላ መጠን', 'Bulk ETB')}
                      onChange={(e) => {
                        if (e.target.value !== '') {
                          applyPeriodBulkAmount(months2017, Number(e.target.value));
                        }
                      }}
                      className="w-24 px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                      title={getText(
                        lang,
                        'ለ9ኙ ወራት በቅደም ተከተል ለመክፈል ጠቅላላ ብር ያስገቡ',
                        'Enter lump-sum ETB to allocate sequentially across 2017 months'
                      )}
                    />
                    <button
                      type="button"
                      onClick={() => fillPeriodFull(months2017)}
                      className="px-2.5 py-1 text-[11px] font-bold bg-[#064E3B] text-white rounded cursor-pointer"
                    >
                      {getText(lang, 'ሁሉንም በሙሉ (900)', 'Fill All Full')}
                    </button>
                    <button
                      type="button"
                      onClick={() => clearPeriodUnpaid(months2017)}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-slate-200 text-slate-700 rounded cursor-pointer"
                    >
                      {getText(lang, 'ሁሉንም 0', 'Clear All')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {months2017.map((mKey) => {
                    const rate = getMonthlyRateForEcMonth(mKey, effectiveConfig);
                    const paid = Math.max(0, Number(monthlyPayments[mKey]) || 0);
                    const cat = computeCategorySummary(paid, rate);
                    return (
                      <div
                        key={mKey}
                        className={`p-2.5 rounded-lg border bg-white flex items-center justify-between gap-2 ${
                          cat.status === 'paid_full'
                            ? 'border-[#047857]/40'
                            : cat.status === 'partial'
                            ? 'border-[#D97706]/50 bg-amber-50/30'
                            : 'border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-900 truncate">
                            {formatMonthLabel(mKey, lang)}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {getText(lang, 'ተመን:', 'Rate:')} {rate}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={paid}
                            onChange={(e) =>
                              setMonthPaidValue(mKey, Number(e.target.value))
                            }
                            className="w-16 px-2 py-1 text-xs font-mono font-bold border border-slate-300 rounded text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setMonthPaidValue(mKey, paid >= rate ? 0 : rate)
                            }
                            title={
                              paid >= rate
                                ? getText(lang, 'ወደ 0 መልስ', 'Set Unpaid (0)')
                                : getText(lang, 'በሙሉ ሙላ', 'Mark Full')
                            }
                            className={`p-1 rounded cursor-pointer ${
                              cat.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Period 2: Monthly Dues Meskerem 2018+ (@ 200 ETB/mo or dynamic timeline rates) */}
            {months2018Plus.length > 0 && (
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-bold text-[#064E3B]">
                        {getText(
                          lang,
                          'ወርሃዊ መዋጮ (መስከረም 2018 ጀምሮ · 200 ብር/ወር)',
                          'Monthly Dues (Meskerem 2018 onwards · 200 ETB/mo)'
                        )}
                      </p>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold rounded border ${statusBadgeClass(
                          ledgerSummary.m2018Plus.status
                        )}`}
                      >
                        {statusLabel(ledgerSummary.m2018Plus.status, lang)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 font-mono mt-0.5">
                      {getText(lang, 'የተከፈለ፡', 'Paid:')}{' '}
                      {formatETB(ledgerSummary.m2018Plus.paid, lang)} /{' '}
                      {formatETB(ledgerSummary.m2018Plus.target, lang)} ·{' '}
                      {getText(lang, 'ቀሪ፡', 'Remaining:')}{' '}
                      {formatETB(ledgerSummary.m2018Plus.remaining, lang)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      placeholder={getText(lang, 'ጠቅላላ መጠን', 'Bulk ETB')}
                      onChange={(e) => {
                        if (e.target.value !== '') {
                          applyPeriodBulkAmount(months2018Plus, Number(e.target.value));
                        }
                      }}
                      className="w-24 px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                      title={getText(
                        lang,
                        'ከመስከረም 2018 ጀምሮ በቅደም ተከተል ለመክፈል ጠቅላላ ብር ያስገቡ',
                        'Enter lump-sum ETB to allocate sequentially across 2018+ months'
                      )}
                    />
                    <button
                      type="button"
                      onClick={() => fillPeriodFull(months2018Plus)}
                      className="px-2.5 py-1 text-[11px] font-bold bg-[#064E3B] text-white rounded cursor-pointer"
                    >
                      {getText(lang, 'ሁሉንም በሙሉ', 'Fill All Full')}
                    </button>
                    <button
                      type="button"
                      onClick={() => clearPeriodUnpaid(months2018Plus)}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-slate-200 text-slate-700 rounded cursor-pointer"
                    >
                      {getText(lang, 'ሁሉንም 0', 'Clear All')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {months2018Plus.map((mKey) => {
                    const rate = getMonthlyRateForEcMonth(mKey, effectiveConfig);
                    const paid = Math.max(0, Number(monthlyPayments[mKey]) || 0);
                    const cat = computeCategorySummary(paid, rate);
                    return (
                      <div
                        key={mKey}
                        className={`p-2.5 rounded-lg border bg-white flex items-center justify-between gap-2 ${
                          cat.status === 'paid_full'
                            ? 'border-[#047857]/40'
                            : cat.status === 'partial'
                            ? 'border-[#D97706]/50 bg-amber-50/30'
                            : 'border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-900 truncate">
                            {formatMonthLabel(mKey, lang)}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {getText(lang, 'ተመን:', 'Rate:')} {rate}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={paid}
                            onChange={(e) =>
                              setMonthPaidValue(mKey, Number(e.target.value))
                            }
                            className="w-16 px-2 py-1 text-xs font-mono font-bold border border-slate-300 rounded text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setMonthPaidValue(mKey, paid >= rate ? 0 : rate)
                            }
                            title={
                              paid >= rate
                                ? getText(lang, 'ወደ 0 መልስ', 'Set Unpaid (0)')
                                : getText(lang, 'በሙሉ ሙላ', 'Mark Full')
                            }
                            className={`p-1 rounded cursor-pointer ${
                              cat.status === 'paid_full'
                                ? 'bg-[#047857] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-[#064E3B] hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {advancePaidMonths.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <p className="text-[11px] font-bold text-[#047857]">
                      {getText(
                        lang,
                        'ቀድመው የተከፈሉ የወደፊት ወራት (Advance Payments)',
                        'Advance Paid Future Months'
                      )}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {advancePaidMonths.map((mKey) => {
                        const rate = getMonthlyRateForEcMonth(mKey, effectiveConfig);
                        const paid = Math.max(0, Number(monthlyPayments[mKey]) || 0);
                        return (
                          <div
                            key={mKey}
                            className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] font-bold text-slate-900 truncate">
                                {formatMonthLabel(mKey, lang)}
                              </p>
                              <p className="text-[10px] font-mono text-emerald-700">
                                {getText(lang, 'ቅድመ ክፍያ · ተመን:', 'Advance · Rate:')} {rate}
                              </p>
                            </div>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={paid}
                              onChange={(e) =>
                                setMonthPaidValue(mKey, Number(e.target.value))
                              }
                              className="w-16 px-2 py-1 text-xs font-mono font-bold border border-slate-300 rounded text-right bg-white"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Legacy / Extra Adjustments */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(
                    lang,
                    'ሌላ የቀድሞ የተከፈለ ሂሳብ (ETB)',
                    'Additional Legacy Paid (ETB)'
                  )}
                </label>
                <input
                  type="number"
                  min={0}
                  value={legacyPaidBalance}
                  onChange={(e) => setLegacyPaidBalance(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(
                    lang,
                    'ተጨማሪ የቀድሞ ውዝፍ (ETB)',
                    'Additional Legacy Arrears (ETB)'
                  )}
                </label>
                <input
                  type="number"
                  min={0}
                  value={legacyBalanceDueAdjustment}
                  onChange={(e) =>
                    setLegacyBalanceDueAdjustment(Number(e.target.value))
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'የመዝገብ ማስታወሻ', 'Ledger / Migration Note')}
                </label>
                <input
                  type="text"
                  value={legacyImportNote}
                  onChange={(e) => setLegacyImportNote(e.target.value)}
                  placeholder={getText(lang, 'ምሳሌ፡ መዝገብ ገጽ 14...', 'e.g. Ledger Book p.14')}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </section>

          {/* 4. Family Registry */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-1.5">
              <Users className="w-4 h-4 text-[#064E3B]" />
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#064E3B]">
                {getText(lang, '4. የቤተሰብ መዝገብ', '4. Family Registry')} ({familyMembers.length})
              </h4>
            </div>

            {familyMembers.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {familyMembers.map((fam, idx) => (
                  <div
                    key={fam.id}
                    className="p-2.5 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex-1 min-w-[180px] grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={fam.fullNameAm}
                        onChange={(e) => {
                          const v = e.target.value;
                          setFamilyMembers((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, fullNameAm: v } : item
                            )
                          );
                        }}
                        className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                      />
                      <select
                        value={fam.relationship}
                        onChange={(e) => {
                          const rel = e.target.value as FamilyMember['relationship'];
                          setFamilyMembers((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, relationship: rel } : item
                            )
                          );
                        }}
                        className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                      >
                        {(
                          Object.keys(
                            RELATIONSHIP_LABELS
                          ) as FamilyMember['relationship'][]
                        ).map((r) => (
                          <option key={r} value={r}>
                            {RELATIONSHIP_LABELS[r][lang]}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={0}
                        value={fam.age}
                        onChange={(e) => {
                          const age = Number(e.target.value) || 0;
                          setFamilyMembers((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, age } : item
                            )
                          );
                        }}
                        className="px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setFamilyMembers((prev) =>
                          prev.filter((item) => item.id !== fam.id)
                        )
                      }
                      className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                      aria-label="Remove family member"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center bg-slate-50 p-3 rounded-lg border border-slate-200">
              <input
                type="text"
                value={newFamNameAm}
                onChange={(e) => setNewFamNameAm(e.target.value)}
                placeholder={getText(lang, 'የቤተሰብ ስም (አማርኛ)', 'Dependent Name (Am)')}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded bg-white"
              />
              <input
                type="text"
                value={newFamNameEn}
                onChange={(e) => setNewFamNameEn(e.target.value)}
                placeholder={getText(lang, 'ስም (English)', 'Name (En)')}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded bg-white"
              />
              <select
                value={newFamRel}
                onChange={(e) =>
                  setNewFamRel(e.target.value as FamilyMember['relationship'])
                }
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded bg-white"
              >
                {(
                  Object.keys(
                    RELATIONSHIP_LABELS
                  ) as FamilyMember['relationship'][]
                ).map((r) => (
                  <option key={r} value={r}>
                    {RELATIONSHIP_LABELS[r][lang]}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                value={newFamAge}
                onChange={(e) => setNewFamAge(Number(e.target.value))}
                placeholder={getText(lang, 'ዕድሜ', 'Age')}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded bg-white"
              />
              <button
                type="button"
                onClick={handleAddFamily}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-semibold rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{getText(lang, 'ቤተሰብ ጨምር', 'Add')}</span>
              </button>
            </div>
          </section>

          </fieldset>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              {readOnly ? getText(lang, 'ዝጋ', 'Close') : COPY[lang].cancel}
            </button>
            {!readOnly && (
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#064E3B] hover:bg-[#047857] rounded-lg cursor-pointer"
              >
                <Save className="w-4 h-4 text-[#F59E0B]" />
                <span>{getText(lang, 'ለውጦችን አስቀምጥ', 'Save Member & Contributions')}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
