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
  FileCheck2,
  HeartHandshake,
  IdCard,
  Loader2,
  PhoneCall,
  Plus,
  Send,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Users,
  Vote,
  X,
} from 'lucide-react';
import {
  EdirRequest,
  EdirState,
  EmergencyAlert,
  FamilyMember,
  Language,
  MemberRecord,
  PaymentReceipt,
} from '../types';
import { COPY, ROLE_LABELS, formatETB, formatMonthLabel, getText } from '../i18n';
import {
  compareEcMonthKeys,
  computeMemberFinancials,
  computeTreasurySummary,
} from '../utils/billing';
import { formatEthiopianDate } from '../utils/ethiopianCalendar';
import {
  computeFileSha256,
  extractReceiptFields,
  findDuplicateReceipt,
} from '../utils/receiptUtils';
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
  ) => { ok: boolean; errorAm?: string; errorEn?: string } | void;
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

  // --- Dashboard Digital ID modal toggle ---
  const [showIdCardModal, setShowIdCardModal] = useState(false);

  // --- Payments form state ---
  const [payType, setPayType] = useState<
    'monthly' | 'penalty_settlement' | 'founding' | 'tent' | 'chair' | 'special'
  >('monthly');
  const [includePenaltyInMonthly, setIncludePenaltyInMonthly] = useState(true);
  const unpaidMonthItems = fin.breakdown.monthlyAll.items.filter(
    (it) => it.remaining > 0
  );
  const [fromMonthKey, setFromMonthKey] = useState<string>(
    () => unpaidMonthItems[0]?.monthKey || ''
  );
  const [toMonthKey, setToMonthKey] = useState<string>(
    () => unpaidMonthItems[0]?.monthKey || ''
  );
  const [selectedSpecialId, setSelectedSpecialId] = useState<string>(
    fin.unpaidSpecialContributions[0]?.id || ''
  );
  const [paymentAmountMode, setPaymentAmountMode] = useState<'full' | 'custom'>('full');
  const [customAmount, setCustomAmount] = useState<string>('');
  const [channel, setChannel] = useState<PaymentReceipt['channel']>('CBE');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [receiptFileHash, setReceiptFileHash] = useState('');
  const [txIdInput, setTxIdInput] = useState('');
  const [payerNameInput, setPayerNameInput] = useState('');
  const [extractedAmount, setExtractedAmount] = useState<number | undefined>(
    undefined
  );
  const [extractedTxId, setExtractedTxId] = useState<string | undefined>(
    undefined
  );
  const [extractedName, setExtractedName] = useState<string | undefined>(
    undefined
  );
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [extractingReceipt, setExtractingReceipt] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<{
    type: 'success' | 'info';
    text: string;
  } | null>(null);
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

  // Calculations for payment form (From / To contiguous Ethiopian month range)
  const validFromMonth = unpaidMonthItems.some((m) => m.monthKey === fromMonthKey)
    ? fromMonthKey
    : unpaidMonthItems[0]?.monthKey || '';
  const validToMonth =
    unpaidMonthItems.some((m) => m.monthKey === toMonthKey) &&
    validFromMonth &&
    compareEcMonthKeys(toMonthKey, validFromMonth) >= 0
      ? toMonthKey
      : validFromMonth;

  const selectedMonths =
    payType === 'monthly' && validFromMonth
      ? unpaidMonthItems
          .filter(
            (it) =>
              compareEcMonthKeys(it.monthKey, validFromMonth) >= 0 &&
              compareEcMonthKeys(it.monthKey, validToMonth) <= 0
          )
          .map((it) => it.monthKey)
      : [];

  const toMonthOptions = validFromMonth
    ? unpaidMonthItems.filter(
        (it) => compareEcMonthKeys(it.monthKey, validFromMonth) >= 0
      )
    : [];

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
    paymentAmountMode === 'custom'
      ? Number.isFinite(parsedCustom) && parsedCustom > 0
        ? Math.round(parsedCustom * 100) / 100
        : 0
      : defaultSuggestedAmount;

  const remainingAfterPayment = Math.max(
    0,
    Math.round((defaultSuggestedAmount - computedPayAmount) * 100) / 100
  );
  const advanceOverTarget = Math.max(
    0,
    Math.round((computedPayAmount - defaultSuggestedAmount) * 100) / 100
  );

  const liveDuplicate = findDuplicateReceipt(state.paymentReceipts, {
    fileHash: receiptFileHash || undefined,
    transactionId: txIdInput.trim() || undefined,
  });

  const handleReceiptFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPayError('');
    setPayFeedback('');
    setExtractionStatus(null);
    setUploadingReceipt(true);
    setReceiptFileName(file.name);
    setReceiptDataUrl('');
    setReceiptFileHash('');
    setExtractedAmount(undefined);
    setExtractedTxId(undefined);
    setExtractedName(undefined);

    try {
      const fileHash = await computeFileSha256(file);
      const hashDup = findDuplicateReceipt(state.paymentReceipts, { fileHash });
      if (hashDup.isDuplicate) {
        setReceiptFileName('');
        setPayError(
          getText(
            lang,
            `ይህ የክፍያ ደረሰኝ ፋይል ቀደም ብሎ ገብቷል (${hashDup.existingReceipt?.referenceNumber || 'Existing Receipt'})። ተመሳሳይ ደረሰኝ ደግሞ መላክ አይቻልም።`,
            `Duplicate receipt blocked: this exact receipt file was already submitted (Ref: ${hashDup.existingReceipt?.referenceNumber || 'Existing Receipt'}).`
          )
        );
        return;
      }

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

      setReceiptFileHash(fileHash);
      setReceiptDataUrl(url);
      setUploadingReceipt(false);

      // Automatically extract Amount, Transaction ID, and Payer Name from attached receipt
      setExtractingReceipt(true);
      const extracted = await extractReceiptFields(file);
      if (extracted.ok) {
        const foundParts: string[] = [];
        if (extracted.amount && extracted.amount > 0) {
          setExtractedAmount(extracted.amount);
          setCustomAmount(String(extracted.amount));
          setPaymentAmountMode('custom');
          foundParts.push(
            `${getText(lang, 'መጠን', 'Amount')}: ${formatETB(extracted.amount, lang)}`
          );
        }
        if (extracted.transactionId) {
          setExtractedTxId(extracted.transactionId);
          setTxIdInput(extracted.transactionId);
          foundParts.push(`ID: ${extracted.transactionId}`);
        }
        if (extracted.payerName) {
          setExtractedName(extracted.payerName);
          setPayerNameInput(extracted.payerName);
          foundParts.push(`${getText(lang, 'ስም', 'Name')}: ${extracted.payerName}`);
        }
        if (extracted.bankChannel) {
          setChannel(extracted.bankChannel);
        }
        if (extracted.paymentDate) {
          setPayDate(extracted.paymentDate);
        }

        if (extracted.transactionId) {
          const txDup = findDuplicateReceipt(state.paymentReceipts, {
            transactionId: extracted.transactionId,
          });
          if (txDup.isDuplicate) {
            setPayError(
              getText(
                lang,
                `ማስጠንቀቂያ፡ በደረሰኙ ላይ የተገኘው ትራንዛክሽን ID (${extracted.transactionId}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
                `Duplicate Transaction ID detected: "${extracted.transactionId}" has already been submitted.`
              )
            );
          }
        }

        setExtractionStatus({
          type: 'success',
          text:
            foundParts.length > 0
              ? getText(
                  lang,
                  `ከደረሰኙ በራስ-ሰር የተነበቡ መረጃዎች — ${foundParts.join(' · ')} (ከመላክዎ በፊት ያረጋግጡ)።`,
                  `Auto-extracted from receipt — ${foundParts.join(' · ')} (please verify before submitting).`
                )
              : getText(
                  lang,
                  'ደረሰኙ ተነቧል፤ እባክዎ የትራንዛክሽን ID፣ ስም እና የገንዘቡን መጠን ከታች ያረጋግጡ።',
                  'Receipt scanned. Please verify or enter Transaction ID, Name, and Amount below.'
                ),
        });
      } else {
        setExtractionStatus({
          type: 'info',
          text: getText(
            lang,
            'ከደረሰኙ ላይ መረጃዎችን በራስ-ሰር ማንበብ አልተቻለም። እባክዎ ትራንዛክሽን ID፣ ስም እና መጠኑን ከታች በእጅ ያስገቡ።',
            'Automatic receipt reading was unavailable for this file. Please enter Transaction ID, Name, and Amount below.'
          ),
        });
      }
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
      setExtractingReceipt(false);
    }
  };

  const submitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');
    setPayFeedback('');

    if (payType === 'monthly' && selectedMonths.length === 0 && computedPayAmount <= 0) {
      setPayError(
        getText(
          lang,
          'እባክዎ የሚከፈለውን ወር (ከመች እስከመች) ወይም የሚከፍሉትን መጠን ይምረጡ።',
          'Please select a From/To month range or enter a valid payment amount.'
        )
      );
      return;
    }
    if (payType === 'special' && !selectedSpecial) {
      setPayError(
        getText(lang, 'እባክዎ የሚከፈለውን ልዩ መዋጮ ይምረጡ።', 'Please select a special levy.')
      );
      return;
    }
    if (!Number.isFinite(computedPayAmount) || computedPayAmount <= 0) {
      setPayError(
        getText(
          lang,
          'እባክዎ ከ 0 በላይ የሆነ ትክክለኛ የክፍያ መጠን ያስገቡ።',
          'Please enter a valid payment amount greater than 0 ETB.'
        )
      );
      return;
    }
    if (uploadingReceipt || extractingReceipt) return;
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
    const cleanTxId = txIdInput.trim();
    if (cleanTxId.length < 3) {
      setPayError(
        getText(
          lang,
          'እባክዎ በደረሰኙ ላይ ያለውን ትራንዛክሽን ID (ቢያንስ 3 ቁምፊ) ያስገቡ ወይም ያረጋግጡ።',
          'Please enter or verify the receipt Transaction ID (at least 3 characters).'
        )
      );
      return;
    }

    if (liveDuplicate.isDuplicate) {
      setPayError(
        liveDuplicate.reason === 'file_hash'
          ? getText(
              lang,
              'ተመሳሳይ የክፍያ ደረሰኝ ፋይል ቀደም ብሎ ተልኳል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።',
              'Duplicate receipt file detected. You cannot submit the same receipt twice.'
            )
          : getText(
              lang,
              `ይህ ትራንዛክሽን ID (${cleanTxId}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
              `Duplicate Transaction ID (${cleanTxId}): this receipt reference was already submitted.`
            )
      );
      return;
    }

    const result = onSubmitReceipt({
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
      referenceNumber: cleanTxId,
      paymentDate: payDate,
      receiptFileName,
      receiptDataUrl,
      fileHash: receiptFileHash || undefined,
      extractedAmount,
      extractedTransactionId: extractedTxId,
      extractedPayerName: payerNameInput.trim() || extractedName,
    });

    if (result && result.ok === false) {
      setPayError(
        getText(
          lang,
          result.errorAm || 'ተደጋጋሚ ደረሰኝ ተገኝቷል።',
          result.errorEn || 'Duplicate receipt detected.'
        )
      );
      return;
    }

    setReceiptFileName('');
    setReceiptDataUrl('');
    setReceiptFileHash('');
    setTxIdInput('');
    setPayerNameInput('');
    setExtractedAmount(undefined);
    setExtractedTxId(undefined);
    setExtractedName(undefined);
    setExtractionStatus(null);
    setCustomAmount('');
    setPaymentAmountMode('full');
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

          {/* 4 Personal KPIs including Paid and Unpaid numeric balances */}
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
                {getText(lang, 'የተከፈለ ገንዘብ', 'Total Paid')}
              </p>
              <p className="mt-2 text-2xl font-bold text-[#047857] font-mono tabular-nums">
                {formatETB(fin.totalPaidEstimated, lang)}
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                {fin.paidMonths.length}/{fin.breakdown.monthlyAll.items.length}{' '}
                {getText(lang, 'ወራት ተከፍለዋል', 'months settled')}
              </p>
            </div>

            <div
              className={`bg-white border border-slate-200 border-t-4 ${
                fin.totalDue > 0 ? 'border-t-red-600' : 'border-t-[#064E3B]'
              } rounded-xl p-5 shadow-xs`}
            >
              <p className="text-xs text-slate-500 font-medium">
                {getText(lang, 'ያልተከፈለ ገንዘብ', 'Unpaid Balance')}
              </p>
              <p
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  fin.totalDue > 0 ? 'text-red-700' : 'text-[#064E3B]'
                }`}
              >
                {formatETB(fin.totalDue, lang)}
              </p>
              <p
                className={`text-xs mt-1.5 ${
                  fin.autoPenaltyDue > 0
                    ? 'text-red-600 font-semibold'
                    : 'text-slate-500'
                }`}
              >
                {fin.autoPenaltyDue > 0
                  ? getText(
                      lang,
                      `ቅጣት ${formatETB(fin.autoPenaltyDue, 'am')}ን ጨምሮ`,
                      `Includes ${formatETB(fin.autoPenaltyDue, 'en')} penalty`
                    )
                  : fin.totalDue > 0
                  ? getText(lang, 'ጠቅላላ ቀሪ ተከፋይ', 'Total remaining balance')
                  : getText(lang, 'ሁሉም ክፍያ ተጠናቋል', 'All dues settled')}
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

          {/* Ethiopian Calendar Penalty Policy Notice */}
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
            <button
              type="button"
              onClick={() => setTab('pay_receipt')}
              className={`px-3.5 py-2 text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                fin.autoPenaltyDue > 0
                  ? 'bg-red-700 hover:bg-red-800'
                  : 'bg-[#064E3B] hover:bg-[#047857]'
              }`}
            >
              {fin.autoPenaltyDue > 0
                ? getText(lang, 'ውዝፍ እና ቅጣት ክፈል', 'Settle Dues Now')
                : getText(lang, 'ክፍያ ፈጽም', 'Go to Payment')}
            </button>
          </div>

          {/* Digital ID Card behind an on-demand Button */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs no-print">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-[#064E3B] text-[#F59E0B] flex items-center justify-center shrink-0">
                <IdCard className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#064E3B]">
                  {getText(lang, 'ዲጂታል የአባልነት መታወቂያ ካርድ', 'Digital Membership ID Card')}
                </h2>
                <p className="text-xs text-slate-500">
                  {getText(
                    lang,
                    'የQR መታወቂያ ካርድዎን ለማየት፣ ፎቶ ለመቀየር ወይም ለማተም በተኑን ይጫኑ።',
                    'Click the button to view, update photo, or print your official Edir Digital ID.'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowIdCardModal(true)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs sm:text-sm font-bold rounded-xl cursor-pointer shadow-xs whitespace-nowrap shrink-0"
            >
              <IdCard className="w-4 h-4 text-[#F59E0B]" />
              <span>{getText(lang, 'መታወቂያ አሳይ / Digital ID', 'Open Digital ID Card')}</span>
            </button>
          </div>

          {/* On-demand Digital ID Modal */}
          {showIdCardModal && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={getText(lang, 'ዲጂታል መታወቂያ', 'Digital ID Card')}
              className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto print:static print:bg-white print:p-0"
              onClick={(e) => {
                if (e.target === e.currentTarget) setShowIdCardModal(false);
              }}
            >
              <div className="w-full max-w-2xl relative print:max-w-none">
                <div className="flex justify-end mb-2 no-print">
                  <button
                    type="button"
                    onClick={() => setShowIdCardModal(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold rounded-lg shadow-md cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    <span>{getText(lang, 'ዝጋ', 'Close')}</span>
                  </button>
                </div>
                <DigitalIdCard
                  lang={lang}
                  member={currentUser}
                  allowPhotoUpload
                  onUpdatePhoto={onUpdatePhoto}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SIMPLIFIED PAYMENT SCREEN WITH LOV DROPDOWNS, CUSTOM AMOUNT, DUPLICATE BLOCK & AUTO-EXTRACTION */}
      {tab === 'pay_receipt' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5 shadow-xs">
            {/* Compact Header Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#064E3B]">
                  {getText(
                    lang,
                    'ክፍያ መፈፀሚያ (Pay Dues)',
                    'Pay Dues — Simple & Guided'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {getText(
                    lang,
                    'ተከፋይ ሂሳብ (ቅጣትን ጨምሮ) ይምረጡ፣ ደረሰኝ ያያይዙ እና በአንድ ደረጃ ይላኩ።',
                    'Select payable item (incl. penalties), customize amount if needed, and attach receipt.'
                  )}
                </p>
              </div>
              <div className="px-3.5 py-2 rounded-lg bg-[#064E3B] text-white text-right shrink-0">
                <p className="text-[10px] text-[#F59E0B] font-semibold uppercase tracking-wide">
                  {getText(lang, 'የሚከፈል መጠን', 'Payable Now')}
                </p>
                <p className="text-lg font-bold font-mono tabular-nums">
                  {formatETB(computedPayAmount, lang)}
                </p>
              </div>
            </div>

            <form onSubmit={submitPayment} className="space-y-5">
              {/* 1. Payable Items List of Values (LOV / Dropdown) */}
              <div className="space-y-3">
                <label
                  htmlFor="payable-lov"
                  className="block text-xs font-bold text-[#064E3B]"
                >
                  {getText(
                    lang,
                    '1. ተከፋይ ሂሳብ ይምረጡ — ቅጣትን ጨምሮ (List of Values / LOV)',
                    '1. Select Payable Item & Amount — incl. Penalties (LOV)'
                  )}
                </label>
                <select
                  id="payable-lov"
                  value={payType}
                  onChange={(e) => {
                    setPayType(
                      e.target.value as
                        | 'monthly'
                        | 'penalty_settlement'
                        | 'founding'
                        | 'tent'
                        | 'chair'
                        | 'special'
                    );
                    setCustomAmount('');
                    setPaymentAmountMode('full');
                  }}
                  className="w-full px-3.5 py-2.5 text-sm font-semibold text-[#064E3B] border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#064E3B]"
                >
                  <option value="monthly">
                    {getText(
                      lang,
                      fin.autoPenaltyDue > 0
                        ? `ወርሃዊ መዋጮ + የዘገየ ቅጣት (ቀሪ ${formatETB(fin.breakdown.monthlyAll.remaining + fin.autoPenaltyDue, 'am')} — ቅጣት ${formatETB(fin.autoPenaltyDue, 'am')} ጨምሮ)`
                        : `ወርሃዊ መዋጮ (ቀሪ ${formatETB(fin.breakdown.monthlyAll.remaining, 'am')})`,
                      fin.autoPenaltyDue > 0
                        ? `Monthly Dues + Late Penalty (Due: ${formatETB(fin.breakdown.monthlyAll.remaining + fin.autoPenaltyDue, 'en')} incl. ${formatETB(fin.autoPenaltyDue, 'en')} penalty)`
                        : `Monthly Dues (Due: ${formatETB(fin.breakdown.monthlyAll.remaining, 'en')})`
                    )}
                  </option>
                  <option value="penalty_settlement">
                    {getText(
                      lang,
                      `የዘገየ ቅጣት ብቻ — EC 2019+ (${formatETB(fin.autoPenaltyDue, 'am')})`,
                      `Late Penalty Only — EC 2019+ (${formatETB(fin.autoPenaltyDue, 'en')})`
                    )}
                  </option>
                  <option value="founding">
                    {getText(
                      lang,
                      `የመመስረቻ ክፍያ — 1,000 ብር (ቀሪ ${formatETB(fin.breakdown.founding.remaining, 'am')})`,
                      `Founding / Registration Fee — 1,000 ETB (Due: ${formatETB(fin.breakdown.founding.remaining, 'en')})`
                    )}
                  </option>
                  <option value="tent">
                    {getText(
                      lang,
                      `የድንኳን መዋጮ — ${fin.breakdown.tent.target.toLocaleString()} ብር (ቀሪ ${formatETB(fin.breakdown.tent.remaining, 'am')})`,
                      `Tent Contribution — ${fin.breakdown.tent.target.toLocaleString()} ETB (Due: ${formatETB(fin.breakdown.tent.remaining, 'en')})`
                    )}
                  </option>
                  <option value="chair">
                    {getText(
                      lang,
                      `የወንበር መዋጮ — ${fin.breakdown.chair.target.toLocaleString()} ብር (ቀሪ ${formatETB(fin.breakdown.chair.remaining, 'am')})`,
                      `Chair Contribution — ${fin.breakdown.chair.target.toLocaleString()} ETB (Due: ${formatETB(fin.breakdown.chair.remaining, 'en')})`
                    )}
                  </option>
                  <option value="special">
                    {getText(
                      lang,
                      `ልዩ መዋጮ (ቀሪ ${formatETB(fin.specialDue, 'am')})`,
                      `Special Levy (Due: ${formatETB(fin.specialDue, 'en')})`
                    )}
                  </option>
                </select>

                {/* Monthly From/To Dropdowns (LOV) */}
                {payType === 'monthly' && (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                    {unpaidMonthItems.length === 0 ? (
                      <p className="text-xs text-[#047857] font-semibold">
                        {getText(
                          lang,
                          'ሁሉም ወርሃዊ ክፍያዎች ተከፍለዋል! በከፊል/ቅድመ ክፍያ መጠን መሙላት ይችላሉ።',
                          'All active monthly dues are settled! You can enter a custom advance amount below.'
                        )}
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label
                              htmlFor="from-month-lov"
                              className="block text-[11px] font-bold text-slate-700 mb-1"
                            >
                              {getText(lang, 'ከየትኛው ወር (From Month)', 'From Month')}
                            </label>
                            <select
                              id="from-month-lov"
                              value={validFromMonth}
                              onChange={(e) => {
                                const nextFrom = e.target.value;
                                setFromMonthKey(nextFrom);
                                if (
                                  !toMonthKey ||
                                  compareEcMonthKeys(toMonthKey, nextFrom) < 0
                                ) {
                                  setToMonthKey(nextFrom);
                                }
                                if (paymentAmountMode === 'full') setCustomAmount('');
                              }}
                              className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-[#064E3B]"
                            >
                              {unpaidMonthItems.map((item) => {
                                const penItem = fin.penaltyBreakdownItems.find(
                                  (p) => p.monthKey === item.monthKey
                                );
                                return (
                                  <option key={item.monthKey} value={item.monthKey}>
                                    {formatMonthLabel(item.monthKey, lang)} —{' '}
                                    {formatETB(item.remaining, lang)}
                                    {penItem
                                      ? ` (+${formatETB(penItem.penalty, lang)} ${getText(lang, 'ቅጣት', 'penalty')})`
                                      : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </div>

                          <div>
                            <label
                              htmlFor="to-month-lov"
                              className="block text-[11px] font-bold text-slate-700 mb-1"
                            >
                              {getText(lang, 'እስከየትኛው ወር (To Month)', 'To Month')}
                            </label>
                            <select
                              id="to-month-lov"
                              value={validToMonth}
                              onChange={(e) => {
                                setToMonthKey(e.target.value);
                                if (paymentAmountMode === 'full') setCustomAmount('');
                              }}
                              className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-[#064E3B]"
                            >
                              {toMonthOptions.map((item) => {
                                const penItem = fin.penaltyBreakdownItems.find(
                                  (p) => p.monthKey === item.monthKey
                                );
                                return (
                                  <option key={item.monthKey} value={item.monthKey}>
                                    {formatMonthLabel(item.monthKey, lang)} —{' '}
                                    {formatETB(item.remaining, lang)}
                                    {penItem
                                      ? ` (+${formatETB(penItem.penalty, lang)} ${getText(lang, 'ቅጣት', 'penalty')})`
                                      : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        </div>

                        {selectedMonthsPenalty > 0 && (
                          <div>
                            <label
                              htmlFor="penalty-include-lov"
                              className="block text-[11px] font-bold text-slate-700 mb-1"
                            >
                              {getText(
                                lang,
                                'የቅጣት አካታች ሁኔታ (Penalty Option)',
                                'Penalty Inclusion Option'
                              )}
                            </label>
                            <select
                              id="penalty-include-lov"
                              value={includePenaltyInMonthly ? 'combined' : 'principal_only'}
                              onChange={(e) => {
                                setIncludePenaltyInMonthly(e.target.value === 'combined');
                                if (paymentAmountMode === 'full') setCustomAmount('');
                              }}
                              className="w-full px-3 py-2 text-xs font-semibold border border-[#D97706]/40 rounded-lg bg-amber-50/70 text-[#064E3B]"
                            >
                              <option value="combined">
                                {getText(
                                  lang,
                                  `ወርሃዊ + ቅጣት በአንድ ላይ (${formatETB(selectedMonthsBaseRemaining + selectedMonthsPenalty, 'am')})`,
                                  `Combined: Monthly Dues + Penalty (${formatETB(selectedMonthsBaseRemaining + selectedMonthsPenalty, 'en')})`
                                )}
                              </option>
                              <option value="principal_only">
                                {getText(
                                  lang,
                                  `ወርሃዊ ብቻ (${formatETB(selectedMonthsBaseRemaining, 'am')})`,
                                  `Monthly Dues Only (${formatETB(selectedMonthsBaseRemaining, 'en')})`
                                )}
                              </option>
                            </select>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
                          <span className="text-slate-600">
                            {getText(
                              lang,
                              `${selectedMonths.length} ወር (${formatETB(selectedMonthsBaseRemaining, 'am')}) + ቅጣት (${formatETB(effectiveMonthlyPenalty, 'am')})`,
                              `${selectedMonths.length} month(s) (${formatETB(selectedMonthsBaseRemaining, 'en')}) + Penalty (${formatETB(effectiveMonthlyPenalty, 'en')})`
                            )}
                          </span>
                          <span className="font-mono font-bold text-[#064E3B]">
                            {formatETB(selectedMonthsBaseRemaining + effectiveMonthlyPenalty, lang)}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {payType === 'penalty_settlement' && (
                  <div className="p-3.5 bg-red-50/60 border border-red-200 rounded-xl text-xs flex items-center justify-between gap-2">
                    <span className="font-semibold text-red-900">
                      {fin.penaltyBreakdownItems.length === 0
                        ? getText(
                            lang,
                            'ምንም የሚከፈል የዘገየ ቅጣት የለብዎትም (0 ብር)።',
                            'You currently have 0 ETB late penalty due!'
                          )
                        : getText(
                            lang,
                            `ከመስከረም 2019 ዓ.ም ጀምሮ ${fin.penaltyBreakdownItems.length} ያልተከፈሉ ወራት ቅጣት`,
                            `EC 2019+ penalties across ${fin.penaltyBreakdownItems.length} overdue month(s)`
                          )}
                    </span>
                    <span className="font-mono font-bold text-red-700 shrink-0">
                      {formatETB(fin.autoPenaltyDue, lang)}
                    </span>
                  </div>
                )}

                {payType === 'special' && (
                  <select
                    value={selectedSpecialId}
                    onChange={(e) => {
                      setSelectedSpecialId(e.target.value);
                      if (paymentAmountMode === 'full') setCustomAmount('');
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
              </div>

              {/* 2. Payment Amount (Full vs Customizable / Partial Payment) */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      '2. የክፍያ መጠን (ሙሉ ወይም በከፊል / ማስተካከያ)',
                      '2. Payment Amount (Full or Partial / Custom)'
                    )}
                  </label>
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentAmountMode('full');
                        setCustomAmount('');
                      }}
                      className={`px-3 py-1 text-[11px] font-bold rounded-md cursor-pointer transition-colors ${
                        paymentAmountMode === 'full'
                          ? 'bg-[#064E3B] text-white'
                          : 'text-slate-600 hover:text-[#064E3B]'
                      }`}
                    >
                      {getText(lang, 'ሙሉ / የተሰላ', 'Full Suggested')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentAmountMode('custom');
                        if (!customAmount && defaultSuggestedAmount > 0) {
                          setCustomAmount(String(defaultSuggestedAmount));
                        }
                      }}
                      className={`px-3 py-1 text-[11px] font-bold rounded-md cursor-pointer transition-colors ${
                        paymentAmountMode === 'custom'
                          ? 'bg-[#D97706] text-white'
                          : 'text-slate-600 hover:text-[#064E3B]'
                      }`}
                    >
                      {getText(lang, 'በከፊል / አስተካክል', 'Partial / Custom')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <div>
                    <input
                      type="number"
                      min={1}
                      step="any"
                      disabled={paymentAmountMode === 'full'}
                      value={
                        paymentAmountMode === 'custom'
                          ? customAmount
                          : defaultSuggestedAmount || ''
                      }
                      onChange={(e) => {
                        setPaymentAmountMode('custom');
                        setCustomAmount(e.target.value);
                      }}
                      placeholder={String(defaultSuggestedAmount || 0)}
                      className={`w-full px-3.5 py-2.5 text-sm font-mono font-bold border rounded-lg ${
                        paymentAmountMode === 'custom'
                          ? 'border-[#D97706] bg-white text-[#064E3B]'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    />
                  </div>
                  <div className="text-xs text-slate-600 space-y-0.5">
                    {computedPayAmount > 0 && remainingAfterPayment > 0 && (
                      <p className="font-semibold text-[#D97706]">
                        {getText(
                          lang,
                          `ከዚህ በከፊል ክፍያ በኋላ ቀሪ፡ ${formatETB(remainingAfterPayment, 'am')}`,
                          `Remaining after partial payment: ${formatETB(remainingAfterPayment, 'en')}`
                        )}
                      </p>
                    )}
                    {computedPayAmount > 0 && advanceOverTarget > 0 && (
                      <p className="font-semibold text-[#047857]">
                        {getText(
                          lang,
                          `ቅድመ/ትርፍ ክፍያ፡ +${formatETB(advanceOverTarget, 'am')}`,
                          `Advance credit above target: +${formatETB(advanceOverTarget, 'en')}`
                        )}
                      </p>
                    )}
                    {computedPayAmount > 0 &&
                      remainingAfterPayment === 0 &&
                      advanceOverTarget === 0 && (
                        <p className="font-semibold text-[#047857]">
                          {getText(
                            lang,
                            'የተመረጠውን ሂሳብ በሙሉ ይሸፍናል።',
                            'Settles the selected balance in full.'
                          )}
                        </p>
                      )}
                  </div>
                </div>
              </div>

              {/* 3. Bank Account (Compact LOV) */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <label
                  htmlFor="bank-channel-lov"
                  className="block text-xs font-bold text-[#064E3B]"
                >
                  {getText(lang, '3. የባንክ ሂሳብ ይምረጡ (Bank)', '3. Select Bank Account')}
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <select
                    id="bank-channel-lov"
                    value={channel}
                    onChange={(e) =>
                      setChannel(e.target.value as PaymentReceipt['channel'])
                    }
                    className="sm:col-span-6 px-3.5 py-2.5 text-xs sm:text-sm font-semibold border border-slate-300 rounded-lg bg-white text-[#064E3B]"
                  >
                    <option value="CBE">
                      CBE ({getText(lang, 'የኢትዮጵያ ንግድ ባንክ', 'Commercial Bank')}) — {cbeAccount}
                    </option>
                    <option value="Coop">
                      Coop ({getText(lang, 'ኮኦፕ ባንክ', 'Cooperative Bank')}) — {coopAccount}
                    </option>
                  </select>

                  <div className="sm:col-span-6 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(
                          'account',
                          channel === 'CBE' ? cbeAccount : coopAccount
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-[#064E3B] rounded-lg cursor-pointer"
                    >
                      {copiedKey === 'account' ? (
                        <Check className="w-3.5 h-3.5 text-[#047857]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {copiedKey === 'account'
                          ? COPY[lang].copied
                          : `${getText(lang, 'ሂሳብ ቅዳ', 'Copy')}: ${
                              channel === 'CBE' ? cbeAccount : coopAccount
                            }`}
                      </span>
                    </button>
                    <a
                      href={channel === 'CBE' ? 'tel:*889%23' : 'tel:*841%23'}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#D97706] hover:bg-[#F59E0B] text-white text-xs font-bold rounded-lg whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>{channel === 'CBE' ? '*889#' : '*841#'}</span>
                    </a>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {getText(lang, 'የተቀባይ ስም፡ ', 'Account Name: ')}
                  <strong className="text-slate-800">{cbeAccountName}</strong>
                </p>
              </div>

              {/* 4. Attach Receipt + Auto-Extraction + Duplicate Detection */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <label className="block text-xs font-bold text-[#064E3B]">
                  {getText(
                    lang,
                    '4. ደረሰኝ አታች ያድርጉ (መረጃ በራስ-ሰር ይነበባል እና ተደጋጋሚ ደረሰኝ ይከለከላል)',
                    '4. Attach Receipt (Auto-Extracts Details & Blocks Duplicates)'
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
                      {uploadingReceipt || extractingReceipt ? (
                        <Loader2 className="w-4 h-4 text-[#D97706] animate-spin shrink-0" />
                      ) : receiptDataUrl ? (
                        <FileCheck2 className="w-4 h-4 text-[#047857] shrink-0" />
                      ) : (
                        <Upload className="w-4 h-4 text-[#047857] shrink-0" />
                      )}
                      <span className="truncate">
                        {uploadingReceipt
                          ? getText(lang, 'ደረሰኝ በመጫን ላይ...', 'Uploading receipt...')
                          : extractingReceipt
                          ? getText(lang, 'መረጃ በማንበብ ላይ...', 'Reading receipt details...')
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

                {extractionStatus && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                      extractionStatus.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-[#064E3B]'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                    <span>{extractionStatus.text}</span>
                  </div>
                )}

                {/* Extracted / Verified Receipt Fields: Transaction ID, Payer Name, Amount */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {getText(
                        lang,
                        'ትራንዛክሽን ID (Transaction ID) *',
                        'Transaction ID / Ref No. *'
                      )}
                    </label>
                    <input
                      type="text"
                      required
                      value={txIdInput}
                      onChange={(e) => {
                        setTxIdInput(e.target.value);
                        setPayError('');
                      }}
                      placeholder="e.g. FT24315ABC12"
                      className={`w-full px-3 py-2 text-xs font-mono font-bold border rounded-lg bg-white ${
                        liveDuplicate.isDuplicate
                          ? 'border-red-500 text-red-700'
                          : 'border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {getText(
                        lang,
                        'በደረሰኙ ላይ ያለ ስም (Name)',
                        'Payer Name (on Receipt)'
                      )}
                    </label>
                    <input
                      type="text"
                      value={payerNameInput}
                      onChange={(e) => setPayerNameInput(e.target.value)}
                      placeholder={currentUser.fullNameEn}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {getText(
                        lang,
                        'በደረሰኙ የተነበበ / የሚላክ ብር (Amount)',
                        'Verified Amount (ETB)'
                      )}
                    </label>
                    <div className="px-3 py-2 text-xs font-mono font-bold border border-slate-200 rounded-lg bg-white text-[#064E3B] tabular-nums">
                      {formatETB(computedPayAmount, lang)}
                    </div>
                  </div>
                </div>

                {liveDuplicate.isDuplicate && (
                  <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-800 font-bold flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>
                      {liveDuplicate.reason === 'file_hash'
                        ? getText(
                            lang,
                            'ተመሳሳይ የደረሰኝ ፋይል ቀደም ብሎ ገብቷል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።',
                            'Duplicate receipt file detected. Submitting the same receipt twice is blocked.'
                          )
                        : getText(
                            lang,
                            `ይህ ትራንዛክሽን ID (${txIdInput.trim()}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
                            `Duplicate Transaction ID (${txIdInput.trim()}) detected. This receipt was already submitted.`
                          )}
                    </span>
                  </div>
                )}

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
                    disabled={
                      computedPayAmount <= 0 ||
                      uploadingReceipt ||
                      extractingReceipt ||
                      liveDuplicate.isDuplicate
                    }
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
