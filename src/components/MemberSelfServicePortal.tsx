import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  HeartHandshake,
  IdCard,
  PhoneCall,
  Plus,
  Send,
  Star,
  Trash2,
  Upload,
  Users,
  Vote,
} from 'lucide-react';
import {
  ContributionStatus,
  EdirRequest,
  EdirState,
  EmergencyAlert,
  FamilyMember,
  Language,
  MemberRecord,
  PaymentReceipt,
} from '../types';
import { COPY, ROLE_LABELS, formatETB, formatMonthLabel, getText } from '../i18n';
import { computeMemberFinancials, computeTreasurySummary } from '../utils/billing';
import { formatEthiopianDate } from '../utils/ethiopianCalendar';
import { ApprovalStepper, StepItem } from './ApprovalStepper';
import { uploadFileToStorage } from '../services/edirStore';
import { DigitalIdCard, QrAttendanceScanner } from './DigitalIdAndScanner';

export type PortalTab = 'status_id' | 'pay_receipt' | 'family_requests' | 'records_alerts';

interface MemberSelfServicePortalProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  onSubmitReceipt: (
    receipt: Omit<PaymentReceipt, 'id' | 'status' | 'submittedAt'>
  ) => void;
  onSubmitEmergency: (
    alert: Omit<EmergencyAlert, 'id' | 'status' | 'createdAt'>
  ) => void;
  onSubmitRequest: (
    req: Omit<EdirRequest, 'id' | 'status' | 'createdAt'>
  ) => void;
  onUpdateFamily: (memberId: string, familyMembers: FamilyMember[]) => void;
  onUpdatePhoto: (memberId: string, photoUrl: string) => void;
  onScanAttendance: (
    scannedValue: string
  ) => { ok: boolean; messageAm: string; messageEn: string };
  onCastVote?: (pollId: string, optionId: string) => void;
  activeTab?: PortalTab;
  onTabChange?: (tab: PortalTab) => void;
  hideTabNav?: boolean;
}

export const MemberSelfServicePortal: React.FC<MemberSelfServicePortalProps> = ({
  lang,
  currentUser,
  state,
  onSubmitReceipt,
  onSubmitEmergency,
  onSubmitRequest,
  onUpdateFamily,
  onUpdatePhoto,
  onScanAttendance,
  onCastVote,
  activeTab,
  onTabChange,
  hideTabNav = false,
}) => {
  const [internalTab, setInternalTab] = useState<PortalTab>('status_id');
  const tab = activeTab ?? internalTab;
  const setTab = (next: PortalTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const fin = computeMemberFinancials(currentUser, state);
  const treasury = computeTreasurySummary(state);
  const activeMeeting = state.meetings.find((m) => m.status === 'active');

  // --- Payments form state ---
  const [payType, setPayType] = useState<
    'monthly' | 'penalty_settlement' | 'founding' | 'tent' | 'chair' | 'special'
  >('monthly');
  const [includePenaltyInMonthly, setIncludePenaltyInMonthly] = useState(true);
  const [selectedMonths, setSelectedMonths] = useState<string[]>(() => {
    const unpaid = fin.breakdown.monthlyAll.items
      .filter((it) => it.remaining > 0)
      .map((it) => it.monthKey);
    return unpaid.slice(0, 1);
  });
  const [selectedSpecialId, setSelectedSpecialId] = useState<string>(
    fin.unpaidSpecialContributions[0]?.id || ''
  );
  const [customAmount, setCustomAmount] = useState<string>('');
  const [channel, setChannel] = useState<PaymentReceipt['channel']>('CBE');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [payError, setPayError] = useState('');
  const [payFeedback, setPayFeedback] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyValue = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const cbeAccount = state.billingConfig.cbeAccountNumber || '1000772333898';
  const cbeAccountName =
    state.billingConfig.cbeAccountName || 'Aleta Wondo Youth Mutual Aid Edir';
  const coopAccount = state.billingConfig.coopAccountNumber || '1062700129895';

  // --- Emergency form state ---
  const [emgType, setEmgType] =
    useState<EmergencyAlert['emergencyType']>('bereavement');
  const [relationAffected, setRelationAffected] = useState('');
  const [emgLocation, setEmgLocation] = useState(
    getText(lang, currentUser.residenceCityAm, currentUser.residenceCityEn)
  );
  const [emgMessage, setEmgMessage] = useState('');
  const [emgSent, setEmgSent] = useState(false);

  // --- Request form state ---
  const [reqType, setReqType] =
    useState<EdirRequest['requestType']>('property');
  const [reqAssetId, setReqAssetId] = useState(state.assets[0]?.id || '');
  const [reqQty, setReqQty] = useState(1);
  const [reqFrom, setReqFrom] = useState('2026-12-05');
  const [reqUntil, setReqUntil] = useState('2026-12-07');
  const [reqSubject, setReqSubject] = useState('');
  const [reqDetails, setReqDetails] = useState('');
  const [reqSent, setReqSent] = useState(false);

  // --- Family form state ---
  const [famNameAm, setFamNameAm] = useState('');
  const [famNameEn, setFamNameEn] = useState('');
  const [famRel, setFamRel] = useState<FamilyMember['relationship']>('spouse');
  const [famAge, setFamAge] = useState(25);

  // --- On-demand visibility toggles (Hide Lists Until Requested) ---
  const [showBenefitRates, setShowBenefitRates] = useState(false);
  const [showReceiptsList, setShowReceiptsList] = useState(false);
  const [showFamilyList, setShowFamilyList] = useState(false);
  const [showRequestsList, setShowRequestsList] = useState(false);
  const [showMessagesList, setShowMessagesList] = useState(false);
  const [showDocsList, setShowDocsList] = useState(false);
  const [showMonthlyCycles, setShowMonthlyCycles] = useState(false);

  // --- Voting state ---
  const [pollSelections, setPollSelections] = useState<Record<string, string>>({});
  const [voteFeedback, setVoteFeedback] = useState('');
  const unvotedOpenPolls = state.polls.filter(
    (p) =>
      p.status === 'open' &&
      !p.options.some((o) => o.voterIds.includes(currentUser.id))
  );

  // --- Records filter ---
  const [docSearch, setDocSearch] = useState('');
  const [docFilter, setDocFilter] = useState('all');
  const [previewDocId, setPreviewDocId] = useState<string | null>(
    state.documents[0]?.id || null
  );

  // Calculations for payment form
  const unpaidMonthItems = fin.breakdown.monthlyAll.items.filter(
    (it) => it.remaining > 0
  );
  const unpaidMonthsAll = unpaidMonthItems.map((it) => it.monthKey);
  const selectedPenaltyItems = fin.penaltyBreakdownItems.filter((it) =>
    selectedMonths.includes(it.monthKey)
  );
  const selectedMonthsPenalty = selectedPenaltyItems.reduce(
    (sum, it) => sum + it.penalty,
    0
  );
  const effectiveMonthlyPenalty = includePenaltyInMonthly
    ? selectedMonthsPenalty
    : 0;
  const selectedSpecial = state.specialContributions.find(
    (s) => s.id === selectedSpecialId
  );
  const selectedMonthsBaseRemaining = selectedMonths.reduce((sum, mKey) => {
    const item = fin.breakdown.monthlyAll.items.find((it) => it.monthKey === mKey);
    return sum + (item ? item.remaining : 0);
  }, 0);
  const defaultSuggestedAmount =
    payType === 'monthly'
      ? selectedMonthsBaseRemaining + effectiveMonthlyPenalty
      : payType === 'penalty_settlement'
      ? fin.autoPenaltyDue
      : payType === 'founding'
      ? fin.breakdown.founding.remaining
      : payType === 'tent'
      ? fin.breakdown.tent.remaining
      : payType === 'chair'
      ? fin.breakdown.chair.remaining
      : selectedSpecial?.amount || 0;
  const parsedCustom = Number(customAmount);
  const computedPayAmount =
    customAmount.trim() !== '' && Number.isFinite(parsedCustom) && parsedCustom >= 0
      ? parsedCustom
      : defaultSuggestedAmount;

  const handleReceiptFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPayError('');
    setPayFeedback('');
    setUploadingReceipt(true);
    setReceiptFileName(file.name);
    setReceiptDataUrl('');
    try {
      const { url } = await uploadFileToStorage('receipts', file);
      if (!url) {
        setReceiptFileName('');
        setPayError(
          getText(
            lang,
            'ደረሰኙን ማንበብ አልተቻለም፤ እባክዎ እንደገና ይምረጡ።',
            'Unable to read the selected file. Please choose an image or PDF again.'
          )
        );
        return;
      }
      setReceiptDataUrl(url);
    } catch {
      setReceiptFileName('');
      setPayError(
        getText(
          lang,
          'ደረሰኙን መጫን አልተቻለም፤ እባክዎ እንደገና ይሞክሩ።',
          'Could not attach receipt file. Please try again.'
        )
      );
    } finally {
      setUploadingReceipt(false);
    }
  };

  const submitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');
    if (payType === 'monthly' && selectedMonths.length === 0 && computedPayAmount <= 0)
      return;
    if (payType === 'special' && !selectedSpecial) return;
    if (computedPayAmount <= 0) return;
    if (uploadingReceipt) return;
    if (!receiptFileName || !receiptDataUrl) {
      setPayError(
        getText(
          lang,
          'እባክዎ መጀመሪያ የክፍያ ደረሰኝ ፋይል (Image / PDF) አታች ያድርጉ (ግዴታ ነው)።',
          'Attaching a payment receipt (Image / PDF) is mandatory before submitting.'
        )
      );
      return;
    }

    const generatedReceiptCode = `${channel.toUpperCase()}-${currentUser.memberCode}-${Date.now()
      .toString()
      .slice(-6)}`;

    onSubmitReceipt({
      memberId: currentUser.id,
      memberCode: currentUser.memberCode,
      memberNameAm: currentUser.fullNameAm,
      memberNameEn: currentUser.fullNameEn,
      paymentType: payType,
      targetMonths:
        payType === 'monthly'
          ? selectedMonths
          : payType === 'penalty_settlement'
          ? fin.penalizedMonths
          : undefined,
      specialContributionId:
        payType === 'special' ? selectedSpecial?.id : undefined,
      amount: computedPayAmount,
      penaltyIncluded:
        payType === 'monthly'
          ? Math.min(computedPayAmount, effectiveMonthlyPenalty)
          : payType === 'penalty_settlement'
          ? computedPayAmount
          : 0,
      channel,
      referenceNumber: generatedReceiptCode,
      paymentDate: payDate,
      receiptFileName,
      receiptDataUrl,
    });
    setReceiptFileName('');
    setReceiptDataUrl('');
    setCustomAmount('');
    setPayFeedback(
      getText(
        lang,
        'የክፍያ ደረሰኝዎ በተሳካ ሁኔታ ተልኳል፤ የገንዘብ ያዥ ማረጋገጫ በመጠባበቅ ላይ ነው።',
        'Payment receipt submitted successfully. Awaiting Cashier verification.'
      )
    );
  };

  const submitEmergency = (e: React.FormEvent) => {
    e.preventDefault();
    if (!relationAffected.trim() || !emgMessage.trim()) return;
    onSubmitEmergency({
      memberId: currentUser.id,
      memberCode: currentUser.memberCode,
      memberNameAm: currentUser.fullNameAm,
      memberNameEn: currentUser.fullNameEn,
      phone: currentUser.phone,
      emergencyType: emgType,
      relationAffected: relationAffected.trim(),
      location: emgLocation.trim(),
      message: emgMessage.trim(),
    });
    setRelationAffected('');
    setEmgMessage('');
    setEmgSent(true);
  };

  const submitRequest = (e: React.FormEvent) => {
    e.preventDefault();
    const asset = state.assets.find((a) => a.id === reqAssetId);
    const subj =
      reqSubject.trim() ||
      (reqType === 'property' && asset
        ? `${asset.nameEn} (${reqQty})`
        : getText(lang, 'አጠቃላይ ጥያቄ', 'General Request'));
    onSubmitRequest({
      memberId: currentUser.id,
      memberCode: currentUser.memberCode,
      memberNameAm: currentUser.fullNameAm,
      memberNameEn: currentUser.fullNameEn,
      requestType: reqType,
      assetId: reqType === 'property' ? asset?.id : undefined,
      assetNameAm: reqType === 'property' ? asset?.nameAm : undefined,
      assetNameEn: reqType === 'property' ? asset?.nameEn : undefined,
      quantity: reqType === 'property' ? reqQty : undefined,
      neededFrom: reqType === 'property' ? reqFrom : undefined,
      neededUntil: reqType === 'property' ? reqUntil : undefined,
      subjectAm: subj,
      subjectEn: subj,
      details: reqDetails.trim() || subj,
    });
    setReqSubject('');
    setReqDetails('');
    setReqSent(true);
  };

  const addFamilyMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!famNameAm.trim() && !famNameEn.trim()) return;
    const next: FamilyMember = {
      id: `fam-${Date.now()}`,
      fullNameAm: famNameAm.trim() || famNameEn.trim(),
      fullNameEn: famNameEn.trim() || famNameAm.trim(),
      relationship: famRel,
      age: famAge,
    };
    onUpdateFamily(currentUser.id, [...currentUser.familyMembers, next]);
    setFamNameAm('');
    setFamNameEn('');
  };

  const getRequestStepper = (req: EdirRequest): StepItem[] => {
    if (req.requestType !== 'property') {
      return [
        {
          labelAm: 'ጥያቄ ቀርቧል',
          labelEn: 'Submitted',
          actorAm: req.createdAt,
          actorEn: req.createdAt,
          state: 'completed',
        },
        {
          labelAm: 'የኮሚቴ ግምገማ',
          labelEn: 'Committee Review',
          state:
            req.status === 'submitted'
              ? 'current'
              : req.status === 'rejected'
              ? 'rejected'
              : 'completed',
        },
        {
          labelAm: 'ውሳኔ ተሰጥቷል',
          labelEn: 'Resolved',
          state:
            req.status === 'chairman_approved' || req.status === 'returned'
              ? 'completed'
              : 'upcoming',
        },
      ];
    }

    return [
      {
        labelAm: 'ጥያቄ ቀርቧል',
        labelEn: 'Submitted',
        actorAm: req.createdAt,
        actorEn: req.createdAt,
        state: 'completed',
      },
      {
        labelAm: 'ምክትል ሰብሳቢ ግምገማ',
        labelEn: 'Vice Chairman Review',
        actorAm: req.reviewedByVc || 'ሙሉቀን ዮናስ',
        actorEn: req.reviewedByVc || 'Muluken Yonas',
        state:
          req.status === 'submitted'
            ? 'current'
            : req.status === 'rejected'
            ? 'rejected'
            : 'completed',
      },
      {
        labelAm: 'ዋና ሰብሳቢ ማጽደቂያ',
        labelEn: 'Chairman Approval',
        actorAm: req.approvedByChairman || 'አሚን ነጋሽ',
        actorEn: req.approvedByChairman || 'Amin Negash',
        state:
          req.status === 'vice_chairman_reviewed'
            ? 'current'
            : req.status === 'chairman_approved' ||
              req.status === 'issued' ||
              req.status === 'returned'
            ? 'completed'
            : req.status === 'rejected'
            ? 'rejected'
            : 'upcoming',
      },
      {
        labelAm: 'ንብረት ወጪ / ተመላሽ',
        labelEn: 'Issued / Returned',
        state:
          req.status === 'issued' || req.status === 'returned'
            ? 'completed'
            : req.status === 'chairman_approved'
            ? 'current'
            : 'upcoming',
      },
    ];
  };

  const myReceipts = state.paymentReceipts.filter(
    (r) => r.memberId === currentUser.id
  );
  const myRequests = state.requests.filter((r) => r.memberId === currentUser.id);
  const filteredDocs = state.documents.filter((d) => {
    const matchesType = docFilter === 'all' || d.docType === docFilter;
    const q = docSearch.toLowerCase();
    const matchesQuery =
      !q ||
      d.titleAm.toLowerCase().includes(q) ||
      d.titleEn.toLowerCase().includes(q) ||
      d.fileName.toLowerCase().includes(q);
    return matchesType && matchesQuery;
  });
  const activeDoc =
    filteredDocs.find((d) => d.id === previewDocId) || filteredDocs[0] || null;

  const downloadDoc = (docItem: typeof activeDoc) => {
    if (!docItem) return;
    if (docItem.fileDataUrl) {
      const a = document.createElement('a');
      a.href = docItem.fileDataUrl;
      a.download = docItem.fileName;
      a.click();
      return;
    }
    const blob = new Blob([docItem.textPreview || docItem.titleEn], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docItem.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const portalButtons: { id: PortalTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'status_id',
      label: getText(lang, '1. ዳሽቦርድ (ሁኔታ እና መታወቂያ)', '1. Dashboard & ID'),
      icon: <IdCard className="w-4 h-4" />,
    },
    {
      id: 'pay_receipt',
      label: getText(lang, '2. ክፍያ እና ደረሰኝ', '2. Payments'),
      icon: <CreditCard className="w-4 h-4" />,
    },
    {
      id: 'family_requests',
      label: getText(lang, '3. አገልግሎት (ቤተሰብ እና ጥያቄ)', '3. Services'),
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: 'records_alerts',
      label: getText(lang, '4. መረጃ (መዛግብት እና QR)', '4. Info & Records'),
      icon: <BookOpen className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Clean 4-Button Sub-Navigation Bar (hidden when controlled from Top Header) */}
      {!hideTabNav && (
        <nav
          aria-label="Member Self-Service"
          className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 shadow-xs no-print"
        >
          {portalButtons.map((btn) => {
            const active = tab === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => setTab(btn.id)}
                className={`inline-flex items-center justify-center gap-2 px-4 py-3 text-xs sm:text-sm font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#064E3B] text-white shadow-xs'
                    : 'bg-white text-[#064E3B] border border-slate-200 hover:bg-[#064E3B]/5'
                }`}
              >
                <span className={active ? 'text-[#F59E0B]' : 'text-[#047857]'}>
                  {btn.icon}
                </span>
                <span>{btn.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* TAB 1: MY STATUS & DIGITAL ID */}
      {tab === 'status_id' && (
        <div className="space-y-6">
          {activeMeeting && (
            <div className="bg-[#064E3B] text-white rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs text-[#F59E0B] font-bold">
                  <Calendar className="w-4 h-4" />
                  <span>{getText(lang, 'ንቁ የስብሰባ ጥሪ', 'Active Meeting Call')}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{activeMeeting.date}</span>
                </div>
                <h2 className="text-base sm:text-lg font-bold">
                  {getText(lang, activeMeeting.titleAm, activeMeeting.titleEn)}
                </h2>
                <p className="text-xs text-white/85">
                  {getText(lang, activeMeeting.venueAm, activeMeeting.venueEn)} ·{' '}
                  {activeMeeting.time}
                </p>
                {currentUser.residenceZone === 'outside' && (
                  <p className="text-xs text-[#F59E0B] pt-1">
                    {getText(
                      lang,
                      'ማሳሰቢያ፡ ከአለታ ወንዶ ውጪ ስለሚኖሩ ከአካላዊ ስብሰባ ቅጣት በራስ-ሰር ነፃ ነዎት።',
                      'Note: Residing outside Aleta Wondo — automatically exempt from physical attendance.'
                    )}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTab('pay_receipt')}
                className="px-4 py-2.5 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {getText(lang, 'ክፍያ / ደረሰኝ ይላኩ', 'Pay & Upload Receipt')}
              </button>
            </div>
          )}

          {unvotedOpenPolls.length > 0 && (
            <div className="bg-amber-50 border border-[#D97706]/40 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-lg bg-[#064E3B] text-[#F59E0B] flex items-center justify-center shrink-0">
                  <Vote className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-xs sm:text-sm font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      `ንቁ የአባላት ድምጽ መስጫ እና ምርጫ (${unvotedOpenPolls.length})`,
                      `Open Member Polls & Elections (${unvotedOpenPolls.length} awaiting your vote)`
                    )}
                  </p>
                  <p className="text-xs text-slate-600">
                    {getText(
                      lang,
                      'በዕድሩ ውሳኔዎች እና ምርጫዎች ላይ ድምጽዎን ይስጡ።',
                      'Cast your vote on active Edir decisions and committee elections.'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTab('records_alerts')}
                className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {getText(lang, 'ድምጽ ለመስጠት ይግቡ', 'Go Vote Now')}
              </button>
            </div>
          )}

          {/* 4 Personal KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
            {(() => {
              const tierMeta =
                fin.standingTier === 'superstar'
                  ? {
                      borderTop: 'border-t-[#064E3B]',
                      badgeCls:
                        'bg-[#064E3B] text-[#F59E0B] border border-[#D97706]',
                      icon: (
                        <Star className="w-4 h-4 fill-[#F59E0B] text-[#F59E0B] shrink-0" />
                      ),
                      label: getText(lang, 'ሱፐር ስታር', 'Superstar'),
                      note: getText(
                        lang,
                        'ሱፐር ስታር — ወር ጠብቆ በትክክል የሚከፍል',
                        'Superstar — Pays on time every month (0 delayed)'
                      ),
                      noteColor: 'text-[#047857]',
                    }
                  : fin.standingTier === 'minor_delay'
                  ? {
                      borderTop: 'border-t-[#D97706]',
                      badgeCls:
                        'bg-amber-100 text-amber-900 border border-amber-300',
                      icon: <Clock className="w-4 h-4 text-[#D97706] shrink-0" />,
                      label: getText(lang, 'አነስተኛ መዘግየት', '1–2 Months Delay'),
                      note: getText(
                        lang,
                        `አነስተኛ መዘግየት — እስከ 2 ወር የዘገየ (${fin.delayedMonthsCount} ወር)`,
                        `Minor Delay — ${fin.delayedMonthsCount} month(s) delayed`
                      ),
                      noteColor: 'text-amber-800',
                    }
                  : fin.standingTier === 'overdue_warning'
                  ? {
                      borderTop: 'border-t-orange-500',
                      badgeCls:
                        'bg-orange-100 text-orange-900 border border-orange-300',
                      icon: (
                        <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0" />
                      ),
                      label: getText(lang, 'የክፍያ ማስጠንቀቂያ', '3–5 Months Unpaid'),
                      note: getText(
                        lang,
                        `የክፍያ ማስጠንቀቂያ — ከ3 እስከ 5 ወር ያልከፈለ (${fin.delayedMonthsCount} ወር)`,
                        `Overdue Warning — ${fin.delayedMonthsCount} months unpaid`
                      ),
                      noteColor: 'text-orange-800',
                    }
                  : fin.standingTier === 'long_overdue'
                  ? {
                      borderTop: 'border-t-red-600',
                      badgeCls: 'bg-red-100 text-red-800 border border-red-300',
                      icon: <AlertOctagon className="w-4 h-4 text-red-600 shrink-0" />,
                      label: getText(
                        lang,
                        'ከፍተኛ ውዝፍ / ብዙ ወር የቆየ',
                        '5+ Months Unpaid'
                      ),
                      note: getText(
                        lang,
                        `ከፍተኛ ውዝፍ — ብዙ ወር ያልከፈለ (${fin.delayedMonthsCount} ወር)`,
                        `Long Overdue — ${fin.delayedMonthsCount} months unpaid`
                      ),
                      noteColor: 'text-red-700',
                    }
                  : {
                      borderTop: 'border-t-slate-400',
                      badgeCls:
                        'bg-slate-100 text-slate-700 border border-slate-300',
                      icon: <AlertCircle className="w-4 h-4 text-slate-500 shrink-0" />,
                      label: getText(lang, 'ማረጋገጫ የሚጠብቅ', 'Pending Approval'),
                      note: getText(
                        lang,
                        'የኮሚቴ ማረጋገጫ በመጠባበቅ ላይ',
                        'Awaiting Chairman approval'
                      ),
                      noteColor: 'text-slate-600',
                    };

              return (
                <div
                  className={`bg-white border border-slate-200 border-t-4 ${tierMeta.borderTop} rounded-xl p-5 shadow-xs`}
                >
                  <p className="text-xs text-slate-500 font-medium">
                    {getText(lang, 'የአባልነት ሁኔታ / ደረጃ', 'Membership Status')}
                  </p>
                  <div className="mt-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold ${tierMeta.badgeCls}`}
                    >
                      {tierMeta.icon}
                      <span>{tierMeta.label}</span>
                    </span>
                  </div>
                  <p className={`text-[11px] font-semibold mt-2 leading-snug ${tierMeta.noteColor}`}>
                    {tierMeta.note}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1 font-mono">
                    {currentUser.memberCode} · {ROLE_LABELS[currentUser.role][lang]}
                  </p>
                </div>
              );
            })()}

            <div className="bg-white border border-slate-200 border-t-4 border-t-[#047857] rounded-xl p-5 shadow-xs">
              <p className="text-xs text-slate-500 font-medium">
                {getText(lang, 'ጠቅላላ የተከፈለ መዋጮ', 'Total Paid')}
              </p>
              <p className="mt-2 text-2xl font-bold text-[#064E3B] font-mono tabular-nums">
                {formatETB(fin.totalPaidEstimated, lang)}
              </p>
              <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {fin.paidMonths.length}/{fin.breakdown.monthlyAll.items.length}{' '}
                {getText(lang, 'ወራት', 'months settled')}
                {fin.totalCredit > 0
                  ? ` · +${formatETB(fin.totalCredit, lang)} ${getText(lang, 'ትርፍ', 'credit')}`
                  : ''}
              </p>
            </div>

            <div className="bg-white border border-slate-200 border-t-4 border-t-[#D97706] rounded-xl p-5 shadow-xs">
              <p className="text-xs text-slate-500 font-medium">
                {getText(lang, 'ቀሪ የሚከፈል ሂሳብ', 'Balance Due')}
              </p>
              <p
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  fin.totalDue > 0 ? 'text-[#D97706]' : 'text-[#047857]'
                }`}
              >
                {formatETB(fin.totalDue, lang)}
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                {fin.autoPenaltyDue > 0
                  ? getText(
                      lang,
                      `ቅጣትን ጨምሮ (${formatETB(fin.autoPenaltyDue, lang)})`,
                      `Includes ${formatETB(fin.autoPenaltyDue, lang)} penalty`
                    )
                  : getText(lang, 'ምንም ቅጣት የለም', 'Zero penalties')}
              </p>
            </div>

            <div className="bg-white border border-slate-200 border-t-4 border-t-[#F59E0B] rounded-xl p-5 shadow-xs">
              <p className="text-xs text-slate-500 font-medium">
                {getText(lang, 'የተመዘገቡ ቤተሰቦች', 'Registered Family')}
              </p>
              <p className="mt-2 text-2xl font-bold text-[#064E3B] font-mono tabular-nums">
                {currentUser.familyMembers.length}
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                {getText(lang, currentUser.residenceCityAm, currentUser.residenceCityEn)}
              </p>
            </div>
          </div>

          {/* Ethiopian Calendar Penalty Policy & Live Breakdown Notice */}
          <div
            className={`rounded-xl p-4 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print ${
              fin.autoPenaltyDue > 0
                ? 'bg-red-50/70 border-red-200 text-red-900'
                : 'bg-emerald-50/70 border-emerald-200 text-[#064E3B]'
            }`}
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-bold">
                <Calendar className="w-4 h-4 shrink-0 text-[#D97706]" />
                <span>
                  {getText(lang, 'የኢትዮጵያ ቀን አቆጣጠር፡', 'Ethiopian Calendar:')}{' '}
                  {formatEthiopianDate(fin.ethToday, lang)}
                </span>
                {fin.autoPenaltyDue > 0 ? (
                  <span className="px-2 py-0.5 bg-red-600 text-white text-[10px] rounded font-mono">
                    {formatETB(fin.autoPenaltyDue, lang)} ({fin.penalizedMonths.length}{' '}
                    {getText(lang, 'ወር ቅጣት', 'mo penalty')})
                  </span>
                ) : (
                  <span className="px-2 py-0.5 bg-[#047857] text-white text-[10px] rounded font-mono">
                    0 {getText(lang, 'ብር ቅጣት', 'ETB Penalty')}
                  </span>
                )}
              </div>
              <p className="text-[11px] opacity-90 leading-relaxed">
                {fin.autoPenaltyDue > 0
                  ? getText(
                      lang,
                      `ከመስከረም 2019 ዓ.ም ጀምሮ ያልተከፈሉ ${fin.penalizedMonths.length} ወራት (${fin.penalizedMonths
                        .map((m) => formatMonthLabel(m, 'am'))
                        .join('፣ ')}) የቀጣዩ ወር ቀን 1 ስላለፈ በወር ${fin.penaltyPerMonth} ብር ቅጣት ተሰልቷል። ወሩን በሙሉ ሲከፍሉ ቅጣቱ ወደ 0 ብር ይወርዳል።${
                        fin.graceUnpaidMonths.length > 0
                          ? ` (እስከ ነሀሴ 2018 ያሉ ${fin.graceUnpaidMonths.length} ወራት ከቅጣት ነፃ / 0 ብር ናቸው)`
                          : ''
                      }`,
                      `${fin.penalizedMonths.length} unpaid month(s) from Meskerem 2019+ (${fin.penalizedMonths
                        .map((m) => formatMonthLabel(m, 'en'))
                        .join(', ')}) passed Day 1 of the next Ethiopian month (${fin.penaltyPerMonth} ETB/mo). Paying a month in full drops its penalty to 0 ETB.${
                        fin.graceUnpaidMonths.length > 0
                          ? ` (${fin.graceUnpaidMonths.length} unpaid grace month(s) through Nehase 2018 carry 0 ETB penalty.)`
                          : ''
                      }`
                    )
                  : getText(
                      lang,
                      `እስከ ነሀሴ 2018 ዓ.ም ድረስ ምንም ቅጣት የለም (0 ብር)። ከመስከረም 2019 ጀምሮ ወሩ ካለቀ እና የቀጣዩ ወር ቀን 1 ከገባ ${fin.penaltyPerMonth} ብር/ወር ይታሰባል።`,
                      `No penalty is charged through Nehase 2018 E.C. (0 ETB). From Meskerem 2019 onwards, unpaid months accrue ${fin.penaltyPerMonth} ETB/mo starting Day 1 of the following month.`
                    )}
              </p>
            </div>
            {fin.autoPenaltyDue > 0 && (
              <button
                type="button"
                onClick={() => setTab('pay_receipt')}
                className="px-3.5 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {getText(lang, 'ውዝፍ እና ቅጣት ክፈል', 'Settle Dues Now')}
              </button>
            )}
          </div>

          {/* Personal Contribution Breakdown Matrix */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xs no-print">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-[#064E3B]">
                  {getText(
                    lang,
                    'የግል የመዋጮ መዝገብ እና ቀሪ ዝርዝር',
                    'Personal Contribution Breakdown & Balance'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {getText(
                    lang,
                    'መመስረቻ፣ የ2017/2018+ ወርሃዊ፣ ድንኳን እና ወንበር መዋጮ ዝርዝር',
                    'Founding fee, 2017 & 2018+ monthly dues, Tent, and Chair contributions'
                  )}
                </p>
              </div>
              <span
                className={`px-2.5 py-1 text-xs font-bold rounded border ${
                  fin.breakdown.overallStatus === 'paid_full'
                    ? 'bg-[#047857]/10 text-[#047857] border-[#047857]/30'
                    : fin.breakdown.overallStatus === 'partial'
                    ? 'bg-[#F59E0B]/15 text-[#D97706] border-[#D97706]/30'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {fin.breakdown.overallStatus === 'paid_full'
                  ? COPY[lang].paidFull
                  : fin.breakdown.overallStatus === 'partial'
                  ? COPY[lang].partial
                  : COPY[lang].unpaid}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[#064E3B] font-bold">
                    <th className="py-2.5 px-3">{getText(lang, 'የመዋጮ አይነት', 'Category')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'መደበኛ መጠን', 'Target')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'የተከፈለ', 'Paid')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'ቀሪ / ዕዳ', 'Remaining')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'ትርፍ ክፍያ', 'Credit')}</th>
                    <th className="py-2.5 px-3 text-right">{getText(lang, 'ሁኔታ', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(
                    [
                      {
                        key: 'founding',
                        labelAm: '1. የመመስረቻ ክፍያ (1,000)',
                        labelEn: '1. Founding / Registration Fee',
                        cat: fin.breakdown.founding,
                      },
                      {
                        key: 'm2017',
                        labelAm: '2. ወርሃዊ 2017 (ታህሳስ–ነሀሴ · 100/ወር)',
                        labelEn: '2. Monthly 2017 (Tahsas–Nehase @ 100/mo)',
                        cat: fin.breakdown.monthly2017,
                      },
                      {
                        key: 'm2018',
                        labelAm: '3. ወርሃዊ 2018+ (መስከረም 2018+ · 200/ወር)',
                        labelEn: '3. Monthly 2018+ (Meskerem 2018+ @ 200/mo)',
                        cat: fin.breakdown.monthly2018Plus,
                      },
                      {
                        key: 'tent',
                        labelAm: '4. የድንኳን መዋጮ (3,000)',
                        labelEn: '4. Tent Contribution',
                        cat: fin.breakdown.tent,
                      },
                      {
                        key: 'chair',
                        labelAm: '5. የወንበር መዋጮ (1,300)',
                        labelEn: '5. Chair Contribution',
                        cat: fin.breakdown.chair,
                      },
                    ] as const
                  ).map((row) => {
                    const badgeLabel = (st: ContributionStatus) =>
                      st === 'paid_full'
                        ? COPY[lang].paidFull
                        : st === 'partial'
                        ? COPY[lang].partial
                        : COPY[lang].unpaid;
                    const badgeCls = (st: ContributionStatus) =>
                      st === 'paid_full'
                        ? 'bg-[#047857]/10 text-[#047857] border-[#047857]/30'
                        : st === 'partial'
                        ? 'bg-[#F59E0B]/15 text-[#D97706] border-[#D97706]/30'
                        : 'bg-slate-100 text-slate-600 border-slate-200';
                    return (
                      <tr key={row.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {getText(lang, row.labelAm, row.labelEn)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatETB(row.cat.target, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#047857]">
                          {formatETB(row.cat.paid, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#D97706]">
                          {formatETB(row.cat.remaining, lang)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {row.cat.credit > 0 ? `+${formatETB(row.cat.credit, lang)}` : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-bold rounded border ${badgeCls(
                              row.cat.status
                            )}`}
                          >
                            {badgeLabel(row.cat.status)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowMonthlyCycles((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
              >
                {showMonthlyCycles ? (
                  <EyeOff className="w-3.5 h-3.5 text-[#D97706]" />
                ) : (
                  <Eye className="w-3.5 h-3.5 text-[#047857]" />
                )}
                <span>
                  {showMonthlyCycles
                    ? getText(lang, 'የወራት ዝርዝር ደብቅ', 'Hide Monthly Cycles')
                    : getText(
                        lang,
                        `የእያንዳንዱን ወር ሁኔታ አሳይ (${fin.breakdown.monthlyAll.items.length})`,
                        `View All Monthly Cycles (${fin.breakdown.monthlyAll.items.length})`
                      )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTab('pay_receipt')}
                className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                {getText(lang, 'ክፍያ ይላኩ / Pay', 'Make a Payment')}
              </button>
            </div>

            {showMonthlyCycles && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 pt-2">
                {fin.breakdown.monthlyAll.items.map((item) => (
                  <div
                    key={item.monthKey}
                    className={`p-2.5 rounded-lg border text-xs ${
                      item.status === 'paid_full'
                        ? 'bg-[#047857]/5 border-[#047857]/30'
                        : item.status === 'partial'
                        ? 'bg-[#F59E0B]/10 border-[#D97706]/30'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <p className="font-bold text-[#064E3B] truncate">
                      {formatMonthLabel(item.monthKey, lang)}
                    </p>
                    <p className="font-mono text-[11px] text-slate-600 tabular-nums mt-0.5">
                      {item.paid}/{item.rate} {getText(lang, 'ብር', 'ETB')}
                    </p>
                    <p
                      className={`text-[10px] font-bold mt-0.5 ${
                        item.status === 'paid_full'
                          ? 'text-[#047857]'
                          : item.status === 'partial'
                          ? 'text-[#D97706]'
                          : 'text-slate-500'
                      }`}
                    >
                      {item.status === 'paid_full'
                        ? COPY[lang].paidFull
                        : item.status === 'partial'
                        ? `${COPY[lang].partial} (${item.remaining})`
                        : COPY[lang].unpaid}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <DigitalIdCard
            lang={lang}
            member={currentUser}
            allowPhotoUpload
            onUpdatePhoto={onUpdatePhoto}
          />
        </div>
      )}

      {/* TAB 2: CLEAR, EASY-TO-USE PAYMENT SCREEN */}
      {tab === 'pay_receipt' && (
        <div className="space-y-6">
          {/* 3 Large, Plain Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <p className="text-xs font-semibold text-slate-500">
                {getText(
                  lang,
                  '1. የመዋጮ ቀሪ (መመስረቻ፣ ወርሃዊ፣ ድንኳን፣ ወንበር)',
                  '1. Contribution Balance (Founding, Monthly, Tent, Chair)'
                )}
              </p>
              <p className="text-3xl font-bold font-mono tabular-nums text-[#064E3B]">
                {formatETB(fin.breakdown.totalRemaining, lang)}
              </p>
              <p className="text-xs text-slate-600 tabular-nums">
                {getText(
                  lang,
                  `የተከፈለ ${formatETB(fin.breakdown.totalPaid, lang)} / ${formatETB(fin.breakdown.totalTarget, lang)} · ${unpaidMonthsAll.length} ያልተጠናቀቁ ወራት`,
                  `Paid ${formatETB(fin.breakdown.totalPaid, lang)} / ${formatETB(fin.breakdown.totalTarget, lang)} · ${unpaidMonthsAll.length} unpaid/partial mos`
                )}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <p className="text-xs font-semibold text-slate-500">
                {getText(
                  lang,
                  '2. ልዩ መዋጮዎች እና ቅጣት',
                  '2. Special Levies & Late Penalties'
                )}
              </p>
              <p className="text-3xl font-bold font-mono tabular-nums text-[#D97706]">
                {formatETB(fin.specialDue + fin.autoPenaltyDue, lang)}
              </p>
              <p className="text-xs text-slate-600 tabular-nums">
                {getText(
                  lang,
                  `${fin.unpaidSpecialContributions.length} ልዩ መዋጮ · የ2019+ ቅጣት ${formatETB(fin.autoPenaltyDue, lang)} (እስከ 2018 ነፃ)`,
                  `${fin.unpaidSpecialContributions.length} special levies · EC 2019+ Penalty ${formatETB(fin.autoPenaltyDue, lang)} (≤2018 grace)`
                )}
              </p>
            </div>

            <div className="bg-[#064E3B] text-white rounded-xl p-6 space-y-2">
              <p className="text-xs font-semibold text-[#F59E0B]">
                {getText(lang, '3. ጠቅላላ የሚከፈል ቀሪ', '3. Total Remaining Due')}
              </p>
              <p className="text-3xl font-bold font-mono tabular-nums text-white">
                {formatETB(fin.totalDue, lang)}
              </p>
              <p className="text-xs text-white/80 tabular-nums">
                {fin.totalDue > 0
                  ? getText(
                      lang,
                      'በሙሉም ሆነ በከፊል (Partial) መክፈል ይችላሉ።',
                      'You can submit full or partial payments per category.'
                    )
                  : getText(lang, 'ሁሉም ክፍያዎች ተከፍለዋል!', 'All dues settled!')}
              </p>
            </div>
          </div>

          {/* Simple 3-Step Payment Flow: 1. Category & Amount -> 2. Bank -> 3. Pay */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-bold text-[#064E3B] pb-3 mb-5 border-b border-slate-100">
              {getText(
                lang,
                'ክፍያ መፈፀሚያ — የመዋጮ አይነት፣ መጠን እና ደረሰኝ',
                'Pay Dues — Category, Amount & Receipt'
              )}
            </h2>
            <form onSubmit={submitPayment} className="space-y-6">
              {/* 1. Category & Amount */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      '1. የመዋጮ አይነት እና የሚከፈል መጠን',
                      '1. Contribution Category & Payment Amount'
                    )}
                  </label>
                  <span className="text-sm font-bold font-mono text-[#D97706] tabular-nums">
                    {formatETB(computedPayAmount, lang)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {(
                    [
                      {
                        id: 'monthly',
                        am:
                          fin.autoPenaltyDue > 0
                            ? 'ወርሃዊ (+ ቅጣት)'
                            : 'ወርሃዊ መዋጮ',
                        en:
                          fin.autoPenaltyDue > 0
                            ? 'Monthly (+ Penalty)'
                            : 'Monthly Dues',
                        rem: fin.breakdown.monthlyAll.remaining + fin.autoPenaltyDue,
                      },
                      {
                        id: 'penalty_settlement',
                        am: 'ቅጣት ብቻ',
                        en: 'Penalty Only',
                        rem: fin.autoPenaltyDue,
                      },
                      {
                        id: 'founding',
                        am: 'መመስረቻ (1,000)',
                        en: 'Founding (1,000)',
                        rem: fin.breakdown.founding.remaining,
                      },
                      {
                        id: 'tent',
                        am: 'ድንኳን (3,000)',
                        en: 'Tent (3,000)',
                        rem: fin.breakdown.tent.remaining,
                      },
                      {
                        id: 'chair',
                        am: 'ወንበር (1,300)',
                        en: 'Chair (1,300)',
                        rem: fin.breakdown.chair.remaining,
                      },
                      {
                        id: 'special',
                        am: 'ልዩ መዋጮ',
                        en: 'Special Levy',
                        rem: fin.specialDue,
                      },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setPayType(cat.id);
                        setCustomAmount('');
                      }}
                      className={`px-3 py-2.5 text-left rounded-lg border cursor-pointer transition-colors ${
                        payType === cat.id
                          ? 'bg-[#064E3B] border-[#064E3B] text-white'
                          : 'bg-white border-slate-200 text-[#064E3B] hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-bold truncate">
                        {getText(lang, cat.am, cat.en)}
                      </p>
                      <p
                        className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                          payType === cat.id ? 'text-[#F59E0B]' : 'text-slate-500'
                        }`}
                      >
                        {getText(lang, 'ቀሪ፡', 'Due:')} {cat.rem.toLocaleString()}
                      </p>
                    </button>
                  ))}
                </div>

                {payType === 'monthly' && (
                  <div className="pt-1 space-y-3">
                    {unpaidMonthItems.length === 0 ? (
                      <p className="text-xs text-[#047857] font-semibold">
                        {getText(lang, 'ሁሉም ወርሃዊ ክፍያዎች ተከፍለዋል!', 'All active monthly dues are settled!')}
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-600">
                            {getText(
                              lang,
                              'የሚከፈሉ ወራትን ይምረጡ (ብዙ ወር በአንድ ላይ መምረጥ ይችላሉ)፡',
                              'Select monthly cycles to pay:'
                            )}
                          </span>
                          {unpaidMonthItems.length > 1 && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomAmount('');
                                  setSelectedMonths(unpaidMonthsAll);
                                }}
                                className="px-2.5 py-1 text-[11px] font-bold bg-[#064E3B]/10 hover:bg-[#064E3B]/20 text-[#064E3B] rounded cursor-pointer"
                              >
                                {getText(lang, 'ሁሉንም ያልተከፈሉ ምረጥ', 'Select All Unpaid')}
                              </button>
                              {selectedMonths.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCustomAmount('');
                                    setSelectedMonths([]);
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 rounded cursor-pointer"
                                >
                                  {getText(lang, 'አጽዳ', 'Clear')}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {unpaidMonthItems.map((item) => {
                            const m = item.monthKey;
                            const checked = selectedMonths.includes(m);
                            const penItem = fin.penaltyBreakdownItems.find(
                              (p) => p.monthKey === m
                            );
                            const isOverdue = Boolean(penItem);
                            return (
                              <button
                                key={m}
                                type="button"
                                onClick={() => {
                                  setCustomAmount('');
                                  setSelectedMonths((prev) =>
                                    prev.includes(m)
                                      ? prev.filter((x) => x !== m)
                                      : [...prev, m]
                                  );
                                }}
                                className={`px-3 py-2 text-xs rounded-lg border cursor-pointer font-semibold ${
                                  checked
                                    ? 'bg-[#064E3B] border-[#064E3B] text-white'
                                    : item.status === 'partial'
                                    ? 'bg-[#F59E0B]/10 border-[#D97706]/40 text-[#92400E]'
                                    : isOverdue
                                    ? 'bg-red-50 border-red-200 text-red-800'
                                    : 'bg-white border-slate-200 text-slate-700'
                                }`}
                              >
                                {formatMonthLabel(m, lang)} ({item.remaining} ETB
                                {penItem ? ` +${penItem.penalty}` : ''})
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {/* Combined Monthly Dues + Late Penalty Mode Toggle */}
                    {selectedMonthsPenalty > 0 && (
                      <div className="p-3 bg-amber-50/70 border border-[#D97706]/40 rounded-lg space-y-2">
                        <p className="text-[11px] font-bold text-[#064E3B]">
                          {getText(
                            lang,
                            'የክፍያ አማራጭ (ወርሃዊ እና ቅጣት በአንድ ደረሰኝ ወይም ለየብቻ)፡',
                            'Payment Option (Combined Monthly + Penalty or Dues Only):'
                          )}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setIncludePenaltyInMonthly(true);
                              setCustomAmount('');
                            }}
                            className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                              includePenaltyInMonthly
                                ? 'bg-[#064E3B] border-[#064E3B] text-white'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            {getText(
                              lang,
                              `ወርሃዊ + ቅጣት በአንድ ላይ (${(selectedMonthsBaseRemaining + selectedMonthsPenalty).toLocaleString()} ብር)`,
                              `Combined: Monthly + Penalty (${(selectedMonthsBaseRemaining + selectedMonthsPenalty).toLocaleString()} ETB)`
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIncludePenaltyInMonthly(false);
                              setCustomAmount('');
                            }}
                            className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                              !includePenaltyInMonthly
                                ? 'bg-[#064E3B] border-[#064E3B] text-white'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            {getText(
                              lang,
                              `ወርሃዊ ብቻ (${selectedMonthsBaseRemaining.toLocaleString()} ብር)`,
                              `Monthly Dues Only (${selectedMonthsBaseRemaining.toLocaleString()} ETB)`
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Itemized Breakdown Card before Uploading One Receipt */}
                    {selectedMonths.length > 0 && (
                      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs">
                        <div className="flex items-center justify-between text-slate-700">
                          <span>
                            {getText(
                              lang,
                              `የተመረጡ ወራት መዋጮ (${selectedMonths.length} ወር)፡`,
                              `Selected Monthly Dues (${selectedMonths.length} mo):`
                            )}
                          </span>
                          <span className="font-mono font-bold">
                            {formatETB(selectedMonthsBaseRemaining, lang)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-slate-700">
                          <span>
                            {getText(
                              lang,
                              'የዘገየ ክፍያ ቅጣት (EC 2019+)፡',
                              'Late Penalty Included (EC 2019+):'
                            )}
                          </span>
                          <span
                            className={`font-mono font-bold ${
                              effectiveMonthlyPenalty > 0
                                ? 'text-red-700'
                                : 'text-[#047857]'
                            }`}
                          >
                            {formatETB(effectiveMonthlyPenalty, lang)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 font-bold text-[#064E3B]">
                          <span>
                            {getText(
                              lang,
                              'ጠቅላላ በአንድ ደረሰኝ የሚከፈል ድምር፡',
                              'Combined Total (Single Receipt):'
                            )}
                          </span>
                          <span className="font-mono text-sm text-[#D97706]">
                            {formatETB(
                              selectedMonthsBaseRemaining + effectiveMonthlyPenalty,
                              lang
                            )}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {payType === 'penalty_settlement' && (
                  <div className="p-3.5 bg-red-50/60 border border-red-200 rounded-xl space-y-2 text-xs">
                    {fin.penaltyBreakdownItems.length === 0 ? (
                      <p className="text-[#047857] font-semibold">
                        {getText(
                          lang,
                          'ምንም የሚከፈል የዘገየ ቅጣት የለብዎትም (0 ብር)።',
                          'You currently have 0 ETB late penalty due!'
                        )}
                      </p>
                    ) : (
                      <>
                        <p className="font-bold text-red-900">
                          {getText(
                            lang,
                            'የዘገየ ክፍያ ቅጣት ዝርዝር (ከመስከረም 2019 ዓ.ም ጀምሮ)፡',
                            'Itemized Late Penalties (Meskerem 2019 E.C. onwards):'
                          )}
                        </p>
                        <div className="divide-y divide-red-100">
                          {fin.penaltyBreakdownItems.map((it) => (
                            <div
                              key={it.monthKey}
                              className="py-1 flex items-center justify-between"
                            >
                              <span>{formatMonthLabel(it.monthKey, lang)}</span>
                              <span className="font-mono font-bold text-red-700">
                                {formatETB(it.penalty, lang)}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="flex items-center justify-between pt-1.5 border-t border-red-200 font-bold text-red-900">
                          <span>{getText(lang, 'ጠቅላላ ቅጣት፡', 'Total Penalty Due:')}</span>
                          <span className="font-mono text-sm">
                            {formatETB(fin.autoPenaltyDue, lang)}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {payType === 'special' && (
                  <select
                    value={selectedSpecialId}
                    onChange={(e) => {
                      setSelectedSpecialId(e.target.value);
                      setCustomAmount('');
                    }}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {fin.unpaidSpecialContributions.length === 0 && (
                      <option value="">
                        {getText(lang, 'ያልተከፈለ ልዩ መዋጮ የለም', 'No unpaid special contributions')}
                      </option>
                    )}
                    {fin.unpaidSpecialContributions.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {getText(lang, sc.titleAm, sc.titleEn)} — {formatETB(sc.amount, lang)}
                      </option>
                    ))}
                  </select>
                )}

                {(payType === 'founding' || payType === 'tent' || payType === 'chair') && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {payType === 'founding'
                        ? getText(lang, 'የመመስረቻ ክፍያ', 'Founding Fee')
                        : payType === 'tent'
                        ? getText(lang, 'የድንኳን መዋጮ', 'Tent Contribution')
                        : getText(lang, 'የወንበር መዋጮ', 'Chair Contribution')}
                      :{' '}
                      <strong className="font-mono">
                        {formatETB(
                          payType === 'founding'
                            ? fin.breakdown.founding.paid
                            : payType === 'tent'
                            ? fin.breakdown.tent.paid
                            : fin.breakdown.chair.paid,
                          lang
                        )}
                      </strong>{' '}
                      /
                      <strong className="font-mono ml-1">
                        {formatETB(
                          payType === 'founding'
                            ? fin.breakdown.founding.target
                            : payType === 'tent'
                            ? fin.breakdown.tent.target
                            : fin.breakdown.chair.target,
                          lang
                        )}
                      </strong>
                    </span>
                    <span className="font-mono font-bold text-[#D97706]">
                      {getText(lang, 'ቀሪ፡', 'Remaining:')} {formatETB(defaultSuggestedAmount, lang)}
                    </span>
                  </div>
                )}

                {/* Flexible Partial / Full / Advance Amount Input */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {getText(
                        lang,
                        'የሚከፍሉት መጠን (ETB — በከፊል ወይም በሙሉ)',
                        'Payment Amount (ETB — Full or Partial)'
                      )}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={customAmount !== '' ? customAmount : defaultSuggestedAmount || ''}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      placeholder={String(defaultSuggestedAmount || 0)}
                      className="w-full px-3 py-2 text-sm font-mono font-bold text-[#064E3B] border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 pt-4">
                    {getText(
                      lang,
                      'በከፊል ከሆነ የሚከፍሉትን ብር ይጻፉ፤ ገንዘብ ያዥ ሲያረጋግጥ በቀሪው ላይ ይቀነሳል።',
                      'Enter a partial amount if paying in installments; verified payments credit your category balance.'
                    )}
                  </p>
                </div>
              </div>

              {/* 2. Bank Selection (CBE & Coop only) */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <label className="block text-xs font-bold text-[#064E3B]">
                  {getText(lang, '2. ባንክ ይምረጡ (Bank)', '2. Select Bank')}
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(
                    [
                      {
                        id: 'CBE',
                        titleAm: 'CBE (የኢትዮጵያ ንግድ ባንክ)',
                        titleEn: 'CBE (Commercial Bank of Ethiopia)',
                        account: cbeAccount,
                      },
                      {
                        id: 'Coop',
                        titleAm: 'Coop (ኮኦፕ ባንክ)',
                        titleEn: 'Coop (Cooperative Bank of Oromia)',
                        account: coopAccount,
                      },
                    ] as const
                  ).map((bank) => {
                    const active = channel === bank.id;
                    return (
                      <button
                        key={bank.id}
                        type="button"
                        onClick={() => setChannel(bank.id)}
                        className={`flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#064E3B] border-[#064E3B] text-white'
                            : 'bg-white border-slate-200 text-[#064E3B] hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Building2
                            className={`w-5 h-5 shrink-0 ${
                              active ? 'text-[#F59E0B]' : 'text-[#047857]'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-bold truncate">
                              {getText(lang, bank.titleAm, bank.titleEn)}
                            </p>
                            <p
                              className={`text-xs font-mono tabular-nums ${
                                active ? 'text-[#F59E0B]' : 'text-slate-600'
                              }`}
                            >
                              {bank.account}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Bank Payment Details */}
                <div className="p-5 bg-slate-50 border border-[#064E3B]/20 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-[#064E3B]">
                      {channel === 'CBE'
                        ? getText(
                            lang,
                            'የኢትዮጵያ ንግድ ባንክ (CBE)',
                            'Commercial Bank of Ethiopia (CBE)'
                          )
                        : getText(
                            lang,
                            'ኮኦፕ ባንክ (Coop Bank)',
                            'Cooperative Bank of Oromia (Coop)'
                          )}
                    </p>
                    <p className="text-xs text-slate-600">
                      {getText(lang, 'የተቀባይ ስም፡ ', 'Account Name: ')}
                      <strong className="text-slate-900">{cbeAccountName}</strong>
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-xs text-slate-600">
                        {getText(lang, 'የሂሳብ ቁጥር፡', 'Account No:')}
                      </span>
                      <code className="px-2.5 py-1 bg-white border border-slate-200 rounded-md text-sm font-mono font-bold text-[#064E3B] select-all">
                        {channel === 'CBE' ? cbeAccount : coopAccount}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          copyValue(
                            'account',
                            channel === 'CBE' ? cbeAccount : coopAccount
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-[#064E3B] rounded-md cursor-pointer"
                      >
                        {copiedKey === 'account' ? (
                          <Check className="w-3.5 h-3.5 text-[#047857]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedKey === 'account'
                            ? COPY[lang].copied
                            : getText(lang, 'ቁጥር ቅዳ', 'Copy')}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyValue('amount', String(computedPayAmount))}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white border border-slate-200 hover:bg-slate-100 text-xs font-bold text-[#064E3B] rounded-lg cursor-pointer"
                    >
                      {copiedKey === 'amount' ? (
                        <Check className="w-3.5 h-3.5 text-[#047857]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span className="font-mono tabular-nums">
                        {copiedKey === 'amount'
                          ? COPY[lang].copied
                          : formatETB(computedPayAmount, lang)}
                      </span>
                    </button>

                    <a
                      href={channel === 'CBE' ? 'tel:*889%23' : 'tel:*841%23'}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-bold rounded-lg whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>
                        {channel === 'CBE'
                          ? getText(lang, 'በCBE (*889#) ክፈል', 'Pay via *889#')
                          : getText(lang, 'በCoop (*841#) ክፈል', 'Pay via *841#')}
                      </span>
                    </a>
                  </div>
                </div>
              </div>

              {/* 3. Pay & Confirm (Receipt Required, No Ref No.) */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <label className="block text-xs font-bold text-[#064E3B]">
                  {getText(
                    lang,
                    '3. ደረሰኝ አታች ያድርጉ እና ክፍያ ይላኩ (Pay)',
                    '3. Attach Receipt & Pay'
                  )}
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {getText(lang, 'የክፍያ ቀን', 'Payment Date')}
                    </label>
                    <input
                      type="date"
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {getText(
                        lang,
                        'የክፍያ ደረሰኝ (ግዴታ / Required) *',
                        'Payment Receipt File (Mandatory) *'
                      )}
                    </label>
                    <input
                      ref={receiptInputRef}
                      type="file"
                      accept="image/*,.pdf"
                      onChange={handleReceiptFileChange}
                      className="sr-only"
                    />
                    <button
                      type="button"
                      onClick={() => receiptInputRef.current?.click()}
                      className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                        receiptDataUrl
                          ? 'bg-[#047857]/10 border-[#047857] text-[#064E3B]'
                          : 'bg-slate-50 hover:bg-slate-100 border-dashed border-[#D97706] text-[#064E3B]'
                      }`}
                    >
                      {receiptDataUrl ? (
                        <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0" />
                      ) : (
                        <Upload className="w-4 h-4 text-[#047857] shrink-0" />
                      )}
                      <span className="truncate">
                        {uploadingReceipt
                          ? getText(lang, 'በመጫን ላይ...', 'Attaching receipt...')
                          : receiptFileName && receiptDataUrl
                          ? `${receiptFileName} (${getText(lang, 'ተያይዟል', 'Attached')})`
                          : getText(
                              lang,
                              'ደረሰኝ አታች ያድርጉ (Image / PDF) *',
                              'Attach Receipt (Image / PDF) *'
                            )}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-100">
                  <div className="text-left">
                    <p className="text-[11px] text-slate-500">
                      {channel} · {getText(lang, 'የሚከፈል መጠን', 'Due Amount')}
                    </p>
                    <p className="text-lg font-bold font-mono text-[#064E3B] tabular-nums">
                      {formatETB(computedPayAmount, lang)}
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={computedPayAmount <= 0 || uploadingReceipt}
                    className="inline-flex items-center justify-center gap-2 px-7 py-3.5 bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-bold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-4 h-4 text-[#F59E0B]" />
                    <span>{getText(lang, 'ክፍያ ላክ / Pay', 'Pay & Submit')}</span>
                  </button>
                </div>

                {payError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-semibold">
                    {payError}
                  </div>
                )}

                {payFeedback && (
                  <div className="p-3 bg-[#047857]/10 border border-[#047857]/30 rounded-lg text-xs text-[#064E3B] font-semibold">
                    {payFeedback}
                  </div>
                )}
              </div>
            </form>
          </section>

          {/* On-Demand Action Buttons: View Benefit Payout Rates + View Submitted Receipts */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowBenefitRates((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs sm:text-sm font-bold rounded-lg cursor-pointer"
            >
              {showBenefitRates ? (
                <EyeOff className="w-4 h-4 text-[#D97706]" />
              ) : (
                <Eye className="w-4 h-4 text-[#047857]" />
              )}
              <span>
                {showBenefitRates
                  ? getText(lang, 'የጥቅማጥቅም ክፍያ መጠን ደብቅ', 'Hide Benefit Payout Rates')
                  : getText(
                      lang,
                      'የጥቅማጥቅም ክፍያ መጠን ይመልከቱ',
                      'View Benefit Payout Rates'
                    )}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowReceiptsList((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs sm:text-sm font-bold rounded-lg cursor-pointer"
            >
              {showReceiptsList ? (
                <EyeOff className="w-4 h-4 text-[#D97706]" />
              ) : (
                <Eye className="w-4 h-4 text-[#047857]" />
              )}
              <span>
                {showReceiptsList
                  ? getText(lang, 'የተላኩ ደረሰኞችን ደብቅ', 'Hide Submitted Receipts')
                  : getText(
                      lang,
                      `የተላኩ ደረሰኞች ዝርዝር አሳይ (${myReceipts.length})`,
                      `View Submitted Receipts (${myReceipts.length})`
                    )}
              </span>
            </button>
          </div>

          {/* On-Demand Benefit Payout Schedule (Hidden by default) */}
          {showBenefitRates && (
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <h3 className="text-base font-bold text-[#064E3B] pb-3 mb-4 border-b border-slate-100">
                {getText(
                  lang,
                  'ለእድሩ አባላት የሚፈፀሙ የመረዳጃ ክፍያዎች መርሃ-ግብር',
                  'Benefit Payout Schedule (Edir Entitlements)'
                )}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[#064E3B] font-bold">
                      <th className="py-2.5 px-3">{getText(lang, 'የክፍያ አይነት', 'Category')}</th>
                      <th className="py-2.5 px-3">{getText(lang, 'ዝርዝር', 'Description')}</th>
                      <th className="py-2.5 px-3 text-right">{getText(lang, 'መጠን', 'Payout Amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.benefitRules.map((b) => (
                      <tr key={b.id}>
                        <td className="py-3 px-3 font-bold text-slate-900">
                          {getText(lang, b.categoryAm, b.categoryEn)}
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          {getText(lang, b.descriptionAm, b.descriptionEn)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-[#047857] tabular-nums whitespace-nowrap">
                          {formatETB(b.amount, lang)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* On-Demand Receipt History (Hidden by default) */}
          {showReceiptsList && (
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <h3 className="text-base font-bold text-[#064E3B] pb-3 mb-4 border-b border-slate-100">
                {getText(lang, 'የእርስዎ የክፍያ ደረሰኞች ታሪክ', 'Your Submitted Payment Receipts')}
              </h3>
              {myReceipts.length === 0 ? (
                <p className="text-xs text-slate-500">{COPY[lang].noRecords}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[#064E3B] font-bold">
                        <th className="py-2.5 px-3">{getText(lang, 'ቀን', 'Date')}</th>
                        <th className="py-2.5 px-3">{getText(lang, 'መንገድ / Ref', 'Channel & Ref')}</th>
                        <th className="py-2.5 px-3 text-right">{getText(lang, 'መጠን', 'Amount')}</th>
                        <th className="py-2.5 px-3 text-right">{getText(lang, 'ሁኔታ', 'Status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {myReceipts.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-3 font-mono tabular-nums">{r.paymentDate}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold text-slate-800">{r.channel}</span> ·{' '}
                            <span className="font-mono text-slate-500">{r.referenceNumber}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                            {formatETB(r.amount, lang)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold">
                            <span
                              className={
                                r.status === 'verified'
                                  ? 'text-[#047857]'
                                  : r.status === 'rejected'
                                  ? 'text-red-700'
                                  : 'text-[#D97706]'
                              }
                            >
                              {COPY[lang][r.status]}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* TAB 3: FAMILY & REQUESTS (INCLUDES EMERGENCY BEREAVEMENT ALERT) */}
      {tab === 'family_requests' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Family Registry */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-base font-bold text-[#064E3B] pb-3 border-b border-slate-100">
                {getText(lang, 'የቤተሰብ አባላት ዝርዝር', 'Covered Family Dependents')}
              </h2>
              <form onSubmit={addFamilyMember} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder={getText(lang, 'ሙሉ ስም (አማርኛ)', 'Full Name (Amharic)')}
                  value={famNameAm}
                  onChange={(e) => setFamNameAm(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder={getText(lang, 'ሙሉ ስም (English)', 'Full Name (English)')}
                  value={famNameEn}
                  onChange={(e) => setFamNameEn(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <select
                  value={famRel}
                  onChange={(e) =>
                    setFamRel(e.target.value as FamilyMember['relationship'])
                  }
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                >
                  <option value="spouse">{getText(lang, 'የትዳር አጋር', 'Spouse')}</option>
                  <option value="child">{getText(lang, 'ልጅ', 'Child')}</option>
                  <option value="parent">{getText(lang, 'ወላጅ', 'Parent')}</option>
                  <option value="sibling">{getText(lang, 'እህት / ወንድም', 'Sibling')}</option>
                  <option value="dependent">{getText(lang, 'ተረጂ', 'Dependent')}</option>
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={famAge}
                    onChange={(e) => setFamAge(Number(e.target.value))}
                    className="w-20 px-2.5 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{getText(lang, 'ጨምር', 'Add')}</span>
                  </button>
                </div>
              </form>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <span className="text-xs text-slate-600 tabular-nums">
                  {getText(
                    lang,
                    `የተመዘገቡ ቤተሰቦች፡ ${currentUser.familyMembers.length}`,
                    `Registered dependents: ${currentUser.familyMembers.length}`
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setShowFamilyList((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {showFamilyList ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showFamilyList
                      ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                      : getText(lang, 'ዝርዝር አሳይ', 'View List')}
                  </span>
                </button>
              </div>

              {showFamilyList && (
                currentUser.familyMembers.length === 0 ? (
                  <p className="text-xs text-slate-500">{COPY[lang].noRecords}</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {currentUser.familyMembers.map((f) => (
                      <div key={f.id} className="py-2.5 flex items-center justify-between">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {getText(lang, f.fullNameAm, f.fullNameEn)}
                          </p>
                          <p className="text-slate-500 capitalize">
                            {f.relationship} · {getText(lang, 'ዕድሜ', 'Age')} {f.age}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateFamily(
                              currentUser.id,
                              currentUser.familyMembers.filter((x) => x.id !== f.id)
                            )
                          }
                          className="inline-flex items-center gap-1 text-red-700 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{getText(lang, 'አስወግድ', 'Remove')}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )
              )}
            </section>

            {/* Urgent Bereavement / Emergency Alert */}
            <section className="bg-white border border-red-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-red-100">
                <HeartHandshake className="w-5 h-5 text-red-700 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-red-900">
                    {getText(lang, 'ሀዘን ሲገጥም / አስቸኳይ ማሳወቂያ', 'Urgent Bereavement / Emergency Alert')}
                  </h2>
                  <p className="text-xs text-slate-600">
                    {getText(
                      lang,
                      'ወዲያውኑ ለዋና ሰብሳቢ፣ ለምክትል ሰብሳቢ እና ለኮሚቴ ይደርሳል።',
                      'Immediately alerts Executive Committee officers.'
                    )}
                  </p>
                </div>
              </div>
              <form onSubmit={submitEmergency} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={emgType}
                    onChange={(e) =>
                      setEmgType(e.target.value as EmergencyAlert['emergencyType'])
                    }
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  >
                    <option value="bereavement">{getText(lang, 'ሀዘን (Bereavement)', 'Bereavement')}</option>
                    <option value="medical">{getText(lang, 'አስቸኳይ ህክምና', 'Medical Emergency')}</option>
                    <option value="urgent_support">{getText(lang, 'ሌላ አስቸኳይ ድጋፍ', 'Other Support')}</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={relationAffected}
                    onChange={(e) => setRelationAffected(e.target.value)}
                    placeholder={getText(lang, 'ዝምድና (ለምሳሌ፡ አባት/እናት)', 'Affected Relative')}
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={emgLocation}
                  onChange={(e) => setEmgLocation(e.target.value)}
                  placeholder={getText(lang, 'ቦታ / አድራሻ', 'Exact Location')}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <textarea
                  rows={2}
                  required
                  value={emgMessage}
                  onChange={(e) => setEmgMessage(e.target.value)}
                  placeholder={getText(lang, 'ዝርዝር መልዕክት...', 'Ceremony schedule & needs...')}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-4 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{getText(lang, 'አስቸኳይ ማሳወቂያ ላክ', 'Send High-Priority Alert')}</span>
                </button>
                {emgSent && (
                  <p className="text-xs text-[#047857] font-semibold">
                    {getText(lang, 'ማሳወቂያው ለኮሚቴው ተልኳል።', 'Alert dispatched to Executive Committee.')}
                  </p>
                )}
              </form>
            </section>
          </div>

          {/* Property / Support Request & Tracker */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#064E3B] pb-3 border-b border-slate-100">
              {getText(lang, 'የድንኳን / ወንበር / ድጋፍ ጥያቄ ማቅረቢያ', 'Submit Property or Support Request')}
            </h3>
            <form onSubmit={submitRequest} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={reqType}
                  onChange={(e) =>
                    setReqType(e.target.value as EdirRequest['requestType'])
                  }
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                >
                  <option value="property">{getText(lang, 'የዕድር ንብረት (ድንኳን / ወንበር)', 'Edir Property (Tent / Chairs)')}</option>
                  <option value="support">{getText(lang, 'የገንዘብ ድጋፍ ጥያቄ', 'Financial Support')}</option>
                  <option value="inquiry">{getText(lang, 'አጠቃላይ ጥያቄ', 'General Inquiry')}</option>
                </select>
                {reqType === 'property' ? (
                  <>
                    <select
                      value={reqAssetId}
                      onChange={(e) => setReqAssetId(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    >
                      {state.assets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {getText(lang, a.nameAm, a.nameEn)} ({a.availableQuantity}{' '}
                          {getText(lang, 'ዝግጁ', 'avail')})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={reqQty}
                      onChange={(e) => setReqQty(Math.max(1, Number(e.target.value)))}
                      className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </>
                ) : (
                  <input
                    type="text"
                    required
                    value={reqSubject}
                    onChange={(e) => setReqSubject(e.target.value)}
                    placeholder={getText(lang, 'ርዕስ', 'Subject')}
                    className="sm:col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                )}
              </div>
              {reqType === 'property' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="date"
                    value={reqFrom}
                    onChange={(e) => setReqFrom(e.target.value)}
                    className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                  <input
                    type="date"
                    value={reqUntil}
                    onChange={(e) => setReqUntil(e.target.value)}
                    className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={reqDetails}
                  onChange={(e) => setReqDetails(e.target.value)}
                  placeholder={getText(lang, 'ዝርዝር ማብራሪያ...', 'Details / Purpose...')}
                  className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                >
                  {getText(lang, 'ጥያቄ አስገባ', 'Submit Request')}
                </button>
              </div>
              {reqSent && (
                <p className="text-xs text-[#047857] font-semibold">
                  {getText(lang, 'ጥያቄዎ ገብቷል!', 'Request submitted!')}
                </p>
              )}
            </form>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <span className="text-xs text-slate-600 tabular-nums">
                {getText(
                  lang,
                  `የቀረቡ ጥያቄዎች፡ ${myRequests.length}`,
                  `Submitted requests: ${myRequests.length}`
                )}
              </span>
              <button
                type="button"
                onClick={() => setShowRequestsList((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
              >
                {showRequestsList ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>
                  {showRequestsList
                    ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                    : getText(lang, 'የጥያቄዎች ዝርዝር አሳይ', 'View My Requests')}
                </span>
              </button>
            </div>

            {showRequestsList && (
              myRequests.length === 0 ? (
                <p className="text-xs text-slate-500">{COPY[lang].noRecords}</p>
              ) : (
                <div className="pt-2 divide-y divide-slate-200">
                  {myRequests.map((req) => (
                    <div key={req.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                      <p className="text-sm font-bold text-slate-900">
                        {getText(lang, req.subjectAm, req.subjectEn)}
                      </p>
                      <ApprovalStepper steps={getRequestStepper(req)} lang={lang} />
                    </div>
                  ))}
                </div>
              )
            )}
          </section>
        </div>
      )}

      {/* TAB 4: INFO, STANDING, MESSAGES, RECORDS & QR SCANNER */}
      {tab === 'records_alerts' && (
        <div className="space-y-6">
          {/* QR Attendance Check-In */}
          <QrAttendanceScanner
            lang={lang}
            currentUser={currentUser}
            state={state}
            onScanAttendance={onScanAttendance}
          />

          {/* Member Voting: Decisions & Elections */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-[#064E3B] text-[#F59E0B] flex items-center justify-center shrink-0">
                  <Vote className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      'የአባላት ድምጽ መስጫ (ውሳኔዎች እና ምርጫዎች)',
                      'Member Voting — Decisions & Elections'
                    )}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {getText(
                      lang,
                      'በዕድሩ ውሳኔዎች እና ምርጫዎች ላይ እያንዳንዱ አባል አንድ ድምጽ መስጠት ይችላል።',
                      'Active members cast one vote per decision poll or election.'
                    )}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 text-xs font-mono font-bold bg-[#F59E0B]/15 text-[#D97706] rounded-lg">
                {state.polls.filter((p) => p.status === 'open').length}{' '}
                {getText(lang, 'ንቁ', 'Open')}
              </span>
            </div>

            {voteFeedback && (
              <div className="p-3 bg-[#047857]/10 border border-[#047857]/30 rounded-lg text-xs font-semibold text-[#064E3B]">
                {voteFeedback}
              </div>
            )}

            {state.polls.length === 0 ? (
              <p className="text-xs text-slate-500">{COPY[lang].noRecords}</p>
            ) : (
              <div className="space-y-4">
                {state.polls.map((poll) => {
                  const totalVotes = poll.options.reduce(
                    (sum, o) => sum + o.voterIds.length,
                    0
                  );
                  const myVotedOption = poll.options.find((o) =>
                    o.voterIds.includes(currentUser.id)
                  );
                  const selectedOpt = pollSelections[poll.id] || '';
                  const canVote =
                    poll.status === 'open' && !myVotedOption && Boolean(onCastVote);

                  return (
                    <div
                      key={poll.id}
                      className="p-4 sm:p-5 border border-slate-200 rounded-xl space-y-3 bg-slate-50/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 text-[11px] font-bold bg-[#F59E0B]/15 text-[#D97706] rounded">
                            {poll.pollType === 'election'
                              ? getText(lang, 'ምርጫ', 'Election')
                              : getText(lang, 'ውሳኔ', 'Decision')}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                              poll.status === 'open'
                                ? 'bg-[#047857]/10 text-[#047857]'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {poll.status === 'open'
                              ? getText(lang, 'ክፍት', 'Open')
                              : getText(lang, 'ተዘግቷል', 'Closed')}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500">
                          {getText(lang, 'መዝጊያ፡', 'Closes:')} {poll.closesAt}
                        </span>
                      </div>

                      <div>
                        <h3 className="text-sm sm:text-base font-bold text-[#064E3B]">
                          {getText(lang, poll.titleAm, poll.titleEn)}
                        </h3>
                        {(poll.descriptionAm || poll.descriptionEn) && (
                          <p className="text-xs text-slate-600 mt-1">
                            {getText(lang, poll.descriptionAm, poll.descriptionEn)}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        {poll.options.map((opt) => {
                          const pct =
                            totalVotes > 0
                              ? Math.round((opt.voterIds.length / totalVotes) * 100)
                              : 0;
                          const isMyChoice = myVotedOption?.id === opt.id;
                          const isSelected = selectedOpt === opt.id;

                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!canVote}
                              onClick={() => {
                                if (!canVote) return;
                                setPollSelections((prev) => ({
                                  ...prev,
                                  [poll.id]: opt.id,
                                }));
                              }}
                              className={`w-full text-left p-3 rounded-lg border transition-colors ${
                                canVote ? 'cursor-pointer' : 'cursor-default'
                              } ${
                                isMyChoice
                                  ? 'bg-[#064E3B]/10 border-[#064E3B]'
                                  : isSelected
                                  ? 'bg-[#F59E0B]/10 border-[#D97706]'
                                  : 'bg-white border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-slate-900 flex items-center gap-2">
                                  {canVote && (
                                    <span
                                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                        isSelected
                                          ? 'border-[#064E3B] bg-[#064E3B]'
                                          : 'border-slate-300'
                                      }`}
                                    >
                                      {isSelected && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                      )}
                                    </span>
                                  )}
                                  {isMyChoice && (
                                    <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0" />
                                  )}
                                  <span>{getText(lang, opt.labelAm, opt.labelEn)}</span>
                                </span>
                                <span className="font-mono font-bold text-[#064E3B] tabular-nums shrink-0">
                                  {opt.voterIds.length} ({pct}%)
                                </span>
                              </div>
                              <div className="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    isMyChoice ? 'bg-[#D97706]' : 'bg-[#064E3B]'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-xs font-mono text-slate-500">
                          {getText(lang, 'ጠቅላላ ድምጽ፡', 'Total votes:')} {totalVotes}
                        </span>
                        {myVotedOption ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#047857]">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>
                              {getText(
                                lang,
                                'ድምጽዎ ተመዝግቧል',
                                'Your vote is recorded'
                              )}
                            </span>
                          </span>
                        ) : (
                          canVote && (
                            <button
                              type="button"
                              disabled={!selectedOpt}
                              onClick={() => {
                                if (!selectedOpt || !onCastVote) return;
                                onCastVote(poll.id, selectedOpt);
                                setVoteFeedback(
                                  getText(
                                    lang,
                                    'ድምጽዎ በተሳካ ሁኔታ ተመዝግቧል!',
                                    'Your vote has been recorded!'
                                  )
                                );
                              }}
                              className="px-4 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-45"
                            >
                              {getText(lang, 'ድምጽ ስጥ / Cast Vote', 'Cast Vote')}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Overall Edir Standing Summary */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
            <h2 className="text-base font-bold text-[#064E3B] pb-3 mb-4 border-b border-slate-100">
              {getText(lang, 'የዕድሩ ጠቅላላ አቋምና የግልጽነት ሪፖርት', 'Overall Edir Standing')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 border border-slate-200 border-t-4 border-t-[#064E3B] rounded-lg">
                <p className="text-xs text-slate-500">
                  {getText(lang, 'ንቁ አባላት', 'Active Members')}
                </p>
                <p className="text-xl font-bold font-mono text-[#064E3B] mt-1">
                  {state.members.filter((m) => m.approvalStatus === 'approved').length}
                </p>
              </div>
              <div className="p-4 border border-slate-200 border-t-4 border-t-[#047857] rounded-lg">
                <p className="text-xs text-slate-500">
                  {getText(lang, 'የዕድሩ የተጣራ ካዝና / ባንክ', 'Net Edir Cash Balance')}
                </p>
                <p className="text-xl font-bold font-mono text-[#047857] mt-1">
                  {formatETB(treasury.systemCalculatedCashBalance, lang)}
                </p>
              </div>
              <div className="p-4 border border-slate-200 border-t-4 border-t-[#D97706] rounded-lg">
                <p className="text-xs text-slate-500">
                  {getText(lang, 'ጠቅላላ የንብረት ግምት', 'Asset Valuation')}
                </p>
                <p className="text-xl font-bold font-mono text-[#D97706] mt-1">
                  {formatETB(treasury.totalAssetValue, lang)}
                </p>
              </div>
            </div>
          </section>

          {/* Official Committee Messages (Hidden Until Requested) */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-[#D97706]" />
                <div>
                  <h3 className="text-base font-bold text-[#064E3B]">
                    {getText(lang, 'ከኮሚቴ የተላኩ መልዕክቶች', 'Official Committee Messages')}
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {getText(
                      lang,
                      `ጠቅላላ መልዕክቶች፡ ${state.announcements.length}`,
                      `Total announcements: ${state.announcements.length}`
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMessagesList((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
              >
                {showMessagesList ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>
                  {showMessagesList
                    ? getText(lang, 'ዝርዝር ደብቅ', 'Hide Messages')
                    : getText(lang, 'ዝርዝር አሳይ', 'View List')}
                </span>
              </button>
            </div>

            {showMessagesList && (
              <div className="divide-y divide-slate-100 pt-2 border-t border-slate-100">
                {state.announcements.map((ann) => (
                  <article key={ann.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span
                        className={
                          ann.priority === 'urgent'
                            ? 'text-red-700 font-bold'
                            : 'text-[#047857] font-semibold'
                        }
                      >
                        {ann.priority === 'urgent'
                          ? getText(lang, 'አስቸኳይ', 'Urgent')
                          : ann.category.toUpperCase()}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{ann.createdAt}</span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 mt-1">
                      {getText(lang, ann.titleAm, ann.titleEn)}
                    </h4>
                    <p className="text-xs text-slate-600 mt-1">
                      {getText(lang, ann.bodyAm, ann.bodyEn)}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Bylaws & Minutes Viewer (Search or Click View List) */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#064E3B]">
                  {getText(lang, 'መተዳደሪያ ደንብ እና ቃለ ጉባኤ', 'Edir Records & Bylaws')}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {getText(
                    lang,
                    `ጠቅላላ ሰነዶች፡ ${state.documents.length}`,
                    `Archived documents: ${state.documents.length}`
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder={getText(lang, 'ሰነድ ይፈልጉ...', 'Search documents...')}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowDocsList((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {showDocsList ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showDocsList
                      ? getText(lang, 'ዝርዝር ደብቅ', 'Hide Documents')
                      : getText(lang, 'ዝርዝር አሳይ', 'View List')}
                  </span>
                </button>
              </div>
            </div>

            {(showDocsList || docSearch.trim().length > 0 || docFilter !== 'all') && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pt-3 border-t border-slate-100">
                <div className="lg:col-span-5 space-y-3">
                  <div className="flex flex-wrap gap-1">
                    {['all', 'bylaws', 'minutes', 'policy', 'financial'].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setDocFilter(t)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                          docFilter === t
                            ? 'bg-[#064E3B] text-white'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {t === 'all'
                          ? getText(lang, 'ሁሉም', 'All')
                          : t === 'bylaws'
                          ? getText(lang, 'መተዳደሪያ ደንብ', 'Bylaws')
                          : t === 'minutes'
                          ? getText(lang, 'ቃለ ጉባኤ', 'Minutes')
                          : t === 'policy'
                          ? getText(lang, 'ውስጠ ደንብ', 'Internal Rules')
                          : getText(lang, 'ፋይናንስ', 'Financial')}
                      </button>
                    ))}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {filteredDocs.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setPreviewDocId(d.id)}
                        className={`w-full text-left py-2.5 px-2 rounded-lg cursor-pointer ${
                          activeDoc?.id === d.id ? 'bg-[#064E3B]/10' : 'hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-xs font-bold text-slate-900">
                          {getText(lang, d.titleAm, d.titleEn)}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {d.year} · {d.fileSizeLabel}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-7">
                  {activeDoc ? (
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-100">
                        <div>
                          <h4 className="text-base font-bold text-[#064E3B]">
                            {getText(lang, activeDoc.titleAm, activeDoc.titleEn)}
                          </h4>
                          <p className="text-xs text-slate-500 font-mono mt-0.5">
                            {activeDoc.fileName} · {activeDoc.uploadedAt}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => downloadDoc(activeDoc)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{getText(lang, 'አውርድ', 'Download')}</span>
                        </button>
                      </div>
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                        {activeDoc.textPreview ||
                          getText(lang, 'ፋይሉ ለማውረድ ዝግጁ ነው።', 'File ready for download.')}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">{COPY[lang].noRecords}</p>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
