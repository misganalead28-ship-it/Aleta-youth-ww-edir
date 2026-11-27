import React, { useState } from 'react';
import {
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
  FamilyMember,
  Language,
  MemberApprovalStatus,
  MemberRecord,
  ResidenceZone,
  Role,
} from '../types';
import { COPY, ROLE_LABELS, formatETB, getText } from '../i18n';

interface EditMemberModalProps {
  lang: Language;
  member: MemberRecord;
  canEditRoleAndAccess: boolean;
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

export const EditMemberModal: React.FC<EditMemberModalProps> = ({
  lang,
  member,
  canEditRoleAndAccess,
  billingConfig,
  onClose,
  onSave,
}) => {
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

  const [paidMonths, setPaidMonths] = useState<string[]>(member.paidMonths || []);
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

  const togglePaidMonth = (month: string) => {
    setPaidMonths((prev) =>
      prev.includes(month) ? prev.filter((m) => m !== month) : [...prev, month].sort()
    );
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
    if (!fullNameAm.trim() && !fullNameEn.trim()) {
      setFormError(
        getText(lang, 'እባክዎ የአባሉን ስም ያስገቡ።', 'Please provide the member full name.')
      );
      return;
    }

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
      paidMonths,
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

    const changes: string[] = [];
    if (
      updated.fullNameAm !== member.fullNameAm ||
      updated.fullNameEn !== member.fullNameEn
    ) {
      changes.push(`name=${updated.fullNameEn}`);
    }
    if (updated.phone !== member.phone) changes.push(`phone=${updated.phone}`);
    if (updated.email !== member.email) changes.push(`email=${updated.email}`);
    if (updated.residenceZone !== member.residenceZone) {
      changes.push(`zone=${updated.residenceZone}`);
    }
    if (updated.familyMembers.length !== (member.familyMembers || []).length) {
      changes.push(`familyCount=${updated.familyMembers.length}`);
    }
    if (
      (updated.legacyPaidBalance || 0) !== (member.legacyPaidBalance || 0) ||
      (updated.legacyBalanceDueAdjustment || 0) !==
        (member.legacyBalanceDueAdjustment || 0) ||
      updated.paidMonths.length !== member.paidMonths.length
    ) {
      changes.push(
        `balances(paidMonths=${updated.paidMonths.length}, legacyPaid=${updated.legacyPaidBalance || 0}, legacyDue=${updated.legacyBalanceDueAdjustment || 0})`
      );
    }
    if (
      canEditRoleAndAccess &&
      (updated.role !== member.role ||
        updated.accessStatus !== member.accessStatus ||
        updated.approvalStatus !== member.approvalStatus)
    ) {
      changes.push(
        `status(role=${updated.role}, access=${updated.accessStatus}, approval=${updated.approvalStatus})`
      );
    }

    const summary =
      changes.length > 0
        ? `Updated ${updated.memberCode} (${updated.fullNameEn}): ${changes.join(', ')}`
        : `Saved record review for ${updated.memberCode} (${updated.fullNameEn}).`;

    onSave(updated, summary);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="bg-[#064E3B] text-white px-5 py-4 border-b-2 border-[#D97706] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <UserCog className="w-5 h-5 text-[#F59E0B] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                {getText(lang, 'የአባል መረጃ ማስተካከያ', 'Edit Member Record')} —{' '}
                <span className="font-mono text-[#F59E0B]">{member.memberCode}</span>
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
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-semibold text-red-700">
              {formError}
            </div>
          )}

          {/* 1. Identity & Contact */}
          <section className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#064E3B] border-b border-slate-100 pb-1.5">
              {getText(lang, '1. የግል እና የአድራሻ መረጃ', '1. Personal & Contact Details')}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  {getText(lang, 'ከተማ / ሀገር (አማርኛ)', 'City / Location (Amharic)')}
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
                  {getText(lang, 'ከተማ / ሀገር (English)', 'City / Location (English)')}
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
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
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
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 2. Role & Status (IT System Admin Only for Role/Access overrides) */}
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

          {/* 3. Balances & Historical Contributions */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-1.5">
              <Wallet className="w-4 h-4 text-[#D97706]" />
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#064E3B]">
                {getText(
                  lang,
                  '3. የክፍያ ወራት እና የቀድሞ ሂሳብ ሚዛን (Balances)',
                  '3. Paid Months & Historical Balances'
                )}
              </h4>
            </div>

            <div>
              <p className="text-[11px] font-semibold text-slate-700 mb-1.5">
                {getText(
                  lang,
                  'የተከፈሉ ወርሃዊ መዋጮዎች (ለማስተካከል ይጫኑ):',
                  'Paid Billing Cycles (Click to toggle):'
                )}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {billingConfig.activeBillingMonths.map((month) => {
                  const isPaid = paidMonths.includes(month);
                  return (
                    <button
                      key={month}
                      type="button"
                      onClick={() => togglePaidMonth(month)}
                      className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md border cursor-pointer transition-colors ${
                        isPaid
                          ? 'bg-[#064E3B] text-white border-[#064E3B]'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {month} {isPaid ? '✓' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(
                    lang,
                    'የቀድሞ የተከፈለ ሂሳብ (ETB)',
                    'Legacy Paid Balance (ETB)'
                  )}
                </label>
                <input
                  type="number"
                  min={0}
                  value={legacyPaidBalance}
                  onChange={(e) => setLegacyPaidBalance(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {formatETB(legacyPaidBalance || 0, lang)}
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(
                    lang,
                    'የቀድሞ ውዝፍ / የሚፈለግበት (ETB)',
                    'Legacy Arrears / Due Balance (ETB)'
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
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {formatETB(legacyBalanceDueAdjustment || 0, lang)}
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {getText(lang, 'የመዝገብ ማስታወሻ', 'Ledger / Migration Note')}
                </label>
                <input
                  type="text"
                  value={legacyImportNote}
                  onChange={(e) => setLegacyImportNote(e.target.value)}
                  placeholder={getText(lang, 'ምሳሌ፡ ከ2018 መዝገብ...', 'e.g. Book #2 p.14')}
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

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              {COPY[lang].cancel}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#064E3B] hover:bg-[#047857] rounded-lg cursor-pointer"
            >
              <Save className="w-4 h-4 text-[#F59E0B]" />
              <span>{getText(lang, 'ለውጦችን አስቀምጥ', 'Save Member Changes')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
