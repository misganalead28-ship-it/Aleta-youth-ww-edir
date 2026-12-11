import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  Bell,
  BookOpen,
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
  Pencil,
  Plus,
  Send,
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
  PaymentLineItem,
  PaymentReceipt,
  SinglePaymentType,
} from '../types';
import {
  COPY,
  ROLE_LABELS,
  formatETB,
  formatMonthLabel,
  formatReceiptCategoryLabel,
  getText,
} from '../i18n';
import {
  compareEcMonthKeys,
  computeMemberFinancials,
  computeTreasurySummary,
  getPayableMonthlyTimeline,
} from '../utils/billing';
import { formatEthiopianDate } from '../utils/ethiopianCalendar';
import {
  checkReceiptFieldsConsistency,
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

  // --- Payments form state (Multi-Select Categories) ---
  const payableMonthItems = getPayableMonthlyTimeline(
    currentUser,
    state.billingConfig,
    36
  );
  const firstUnpaidMonthKey =
    payableMonthItems.find((it) => it.remaining > 0)?.monthKey ||
    payableMonthItems[0]?.monthKey ||
    '';
  const [selectedPayTypes, setSelectedPayTypes] = useState<SinglePaymentType[]>(
    () => {
      if (fin.breakdown.monthlyAll.remaining > 0) return ['monthly'];
      if (fin.autoPenaltyDue > 0) return ['penalty_settlement'];
      if (fin.breakdown.founding.remaining > 0) return ['founding'];
      if (fin.breakdown.tent.remaining > 0) return ['tent'];
      if (fin.breakdown.chair.remaining > 0) return ['chair'];
      if (fin.unpaidSpecialContributions.length > 0) return ['special'];
      return ['monthly'];
    }
  );
  const [fromMonthKey, setFromMonthKey] = useState<string>(
    () => firstUnpaidMonthKey
  );
  const [toMonthKey, setToMonthKey] = useState<string>(
    () => firstUnpaidMonthKey
  );
  const [selectedSpecialId, setSelectedSpecialId] = useState<string>(
    fin.unpaidSpecialContributions[0]?.id || ''
  );
  const [itemCustomAmounts, setItemCustomAmounts] = useState<
    Partial<Record<SinglePaymentType, string>>
  >({});
  const [channel, setChannel] = useState<PaymentReceipt['channel']>('CBE');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [receiptFileHash, setReceiptFileHash] = useState('');
  const [txIdInput, setTxIdInput] = useState('');
  const [payerNameInput, setPayerNameInput] = useState('');
  const [payeeNameInput, setPayeeNameInput] = useState('');
  const [extractedAmount, setExtractedAmount] = useState<number | undefined>(
    undefined
  );
  const [extractedTxId, setExtractedTxId] = useState<string | undefined>(
    undefined
  );
  const [extractedRefNo, setExtractedRefNo] = useState<string | undefined>(
    undefined
  );
  const [extractedName, setExtractedName] = useState<string | undefined>(
    undefined
  );
  const [extractedPayeeName, setExtractedPayeeName] = useState<
    string | undefined
  >(undefined);
  const [extractedPayeeAccount, setExtractedPayeeAccount] = useState<
    string | undefined
  >(undefined);
  const [extractedPaymentDate, setExtractedPaymentDate] = useState<
    string | undefined
  >(undefined);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [extractingReceipt, setExtractingReceipt] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<{
    type: 'success' | 'info';
    text: string;
  } | null>(null);
  const [showManualReceiptFields, setShowManualReceiptFields] = useState(false);
  const [autoAllocatedByReceipt, setAutoAllocatedByReceipt] = useState(false);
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

  const paymentTypeOrder: SinglePaymentType[] = [
    'monthly',
    'penalty_settlement',
    'founding',
    'tent',
    'chair',
    'special',
  ];

  // Calculations for payment form (From / To contiguous Ethiopian month range from Edir start to future)
  const validFromMonth = payableMonthItems.some((m) => m.monthKey === fromMonthKey)
    ? fromMonthKey
    : firstUnpaidMonthKey;
  const validToMonth =
    payableMonthItems.some((m) => m.monthKey === toMonthKey) &&
    validFromMonth &&
    compareEcMonthKeys(toMonthKey, validFromMonth) >= 0
      ? toMonthKey
      : validFromMonth;

  const isMonthlySelected = selectedPayTypes.includes('monthly');
  const selectedMonthRangeItems =
    isMonthlySelected && validFromMonth
      ? payableMonthItems.filter(
          (it) =>
            compareEcMonthKeys(it.monthKey, validFromMonth) >= 0 &&
            compareEcMonthKeys(it.monthKey, validToMonth) <= 0
        )
      : [];
  const unpaidInSelectedRange = selectedMonthRangeItems.filter(
    (it) => it.remaining > 0
  );
  const selectedMonths = isMonthlySelected
    ? (unpaidInSelectedRange.length > 0
        ? unpaidInSelectedRange
        : selectedMonthRangeItems
      ).map((it) => it.monthKey)
    : [];

  const toMonthOptions = validFromMonth
    ? payableMonthItems.filter(
        (it) => compareEcMonthKeys(it.monthKey, validFromMonth) >= 0
      )
    : [];

  const selectedSpecial = state.specialContributions.find(
    (s) => s.id === selectedSpecialId
  );
  const selectedMonthsBaseRemaining = unpaidInSelectedRange.reduce(
    (sum, it) => sum + it.remaining,
    0
  );

  const getOutstandingBalanceForType = (pt: SinglePaymentType): number => {
    switch (pt) {
      case 'monthly':
        return fin.breakdown.monthlyAll.remaining;
      case 'penalty_settlement':
        return fin.autoPenaltyDue;
      case 'founding':
        return fin.breakdown.founding.remaining;
      case 'tent':
        return fin.breakdown.tent.remaining;
      case 'chair':
        return fin.breakdown.chair.remaining;
      case 'special':
        return selectedSpecial?.amount || 0;
    }
  };

  const getDefaultAmountForType = (pt: SinglePaymentType): number => {
    if (pt === 'monthly') {
      return selectedMonthsBaseRemaining;
    }
    return getOutstandingBalanceForType(pt);
  };

  const getEffectiveAmountForType = (pt: SinglePaymentType): number => {
    const rawCustom = itemCustomAmounts[pt];
    if (rawCustom !== undefined) {
      const parsed = Number(rawCustom);
      return Number.isFinite(parsed) && parsed > 0
        ? Math.round(parsed * 100) / 100
        : 0;
    }
    return getDefaultAmountForType(pt);
  };

  const orderedSelectedTypes = paymentTypeOrder.filter((pt) =>
    selectedPayTypes.includes(pt)
  );

  const selectedLineItems: PaymentLineItem[] = orderedSelectedTypes
    .map((pt): PaymentLineItem => {
      const amt = getEffectiveAmountForType(pt);
      return {
        paymentType: pt,
        amount: amt,
        ...(pt === 'monthly' && selectedMonths.length > 0
          ? { targetMonths: selectedMonths }
          : pt === 'penalty_settlement' && fin.penalizedMonths.length > 0
          ? { targetMonths: fin.penalizedMonths }
          : {}),
        ...(pt === 'special' && selectedSpecial
          ? { specialContributionId: selectedSpecial.id }
          : {}),
      };
    })
    .filter((it) => it.amount > 0);

  const computedPayAmount =
    Math.round(
      orderedSelectedTypes.reduce(
        (sum, pt) => sum + getEffectiveAmountForType(pt),
        0
      ) * 100
    ) / 100;

  const dueCategoriesCount = paymentTypeOrder.filter(
    (pt) => getOutstandingBalanceForType(pt) > 0
  ).length;

  const togglePayType = (pt: SinglePaymentType) => {
    setPayError('');
    setPayFeedback('');
    setSelectedPayTypes((prev) =>
      prev.includes(pt) ? prev.filter((p) => p !== pt) : [...prev, pt]
    );
  };

  const selectAllDueTypes = () => {
    setPayError('');
    setPayFeedback('');
    const dueTypes = paymentTypeOrder.filter(
      (pt) => getOutstandingBalanceForType(pt) > 0
    );
    if (dueTypes.length > 0) {
      setSelectedPayTypes(dueTypes);
      setItemCustomAmounts({});
    }
  };

  const liveDuplicate = findDuplicateReceipt(state.paymentReceipts, {
    fileHash: receiptFileHash || undefined,
    transactionId: txIdInput.trim() || undefined,
    extractedTransactionId: extractedTxId,
    extractedReferenceNumber: extractedRefNo,
    payerName: payerNameInput.trim() || extractedName,
    payeeName: payeeNameInput.trim() || extractedPayeeName,
    paymentDate: extractedPaymentDate || payDate,
    amount: extractedAmount ?? computedPayAmount,
  });

  const receiptConsistency = receiptDataUrl
    ? checkReceiptFieldsConsistency({
        payerName: payerNameInput.trim() || extractedName,
        payeeName: payeeNameInput.trim() || extractedPayeeName,
        payeeAccountNumber: extractedPayeeAccount,
        transactionId: txIdInput.trim() || extractedTxId || extractedRefNo,
        paymentDate: extractedPaymentDate || payDate,
        extractedAmount,
        expectedAmount: computedPayAmount,
        expectedPayeeName: cbeAccountName,
        expectedCbeAccount: cbeAccount,
        expectedCoopAccount: coopAccount,
      })
    : null;

  const autoAllocateReceiptAmount = (targetAmount: number) => {
    const cleanTarget = Math.round(targetAmount * 100) / 100;
    if (!Number.isFinite(cleanTarget) || cleanTarget <= 0) return;

    if (
      orderedSelectedTypes.length > 0 &&
      Math.abs(computedPayAmount - cleanTarget) <= 0.5
    ) {
      return;
    }

    const unpaidMonths = payableMonthItems.filter((it) => it.remaining > 0);

    // 1. Exact match against consecutive unpaid monthly dues (from first unpaid month)
    if (unpaidMonths.length > 0) {
      let rolling = 0;
      for (let i = 0; i < unpaidMonths.length; i++) {
        rolling = Math.round((rolling + unpaidMonths[i].remaining) * 100) / 100;
        if (Math.abs(rolling - cleanTarget) <= 0.5) {
          setSelectedPayTypes(['monthly']);
          setFromMonthKey(unpaidMonths[0].monthKey);
          setToMonthKey(unpaidMonths[i].monthKey);
          setItemCustomAmounts({});
          setAutoAllocatedByReceipt(true);
          return;
        }
      }
    }

    // 2. Exact match against a single unpaid non-monthly category
    for (const pt of ['penalty_settlement', 'founding', 'tent', 'chair'] as SinglePaymentType[]) {
      const bal = getOutstandingBalanceForType(pt);
      if (bal > 0 && Math.abs(bal - cleanTarget) <= 0.5) {
        setSelectedPayTypes([pt]);
        setItemCustomAmounts({});
        setAutoAllocatedByReceipt(true);
        return;
      }
    }

    // 3. Exact match against an unpaid special levy
    const matchingSpecial = fin.unpaidSpecialContributions.find(
      (sc) => Math.abs(sc.amount - cleanTarget) <= 0.5
    );
    if (matchingSpecial) {
      setSelectedPayTypes(['special']);
      setSelectedSpecialId(matchingSpecial.id);
      setItemCustomAmounts({});
      setAutoAllocatedByReceipt(true);
      return;
    }

    // 4. Greedy multi-category / advance allocation across unpaid balances so total matches receipt
    let budget = cleanTarget;
    const nextTypes: SinglePaymentType[] = [];
    const nextCustom: Partial<Record<SinglePaymentType, string>> = {};
    let nextFrom = firstUnpaidMonthKey;
    let nextTo = firstUnpaidMonthKey;
    let monthlyAllocated = 0;

    const pastDueMonths = unpaidMonths.filter((m) => !m.isFuture);
    if (pastDueMonths.length > 0 && budget > 0.5) {
      const taken: typeof pastDueMonths = [];
      for (const m of pastDueMonths) {
        if (budget >= m.remaining - 0.01) {
          taken.push(m);
          monthlyAllocated = Math.round((monthlyAllocated + m.remaining) * 100) / 100;
          budget = Math.round((budget - m.remaining) * 100) / 100;
        } else {
          break;
        }
      }
      if (taken.length > 0) {
        nextTypes.push('monthly');
        nextFrom = taken[0].monthKey;
        nextTo = taken[taken.length - 1].monthKey;
      }
    }

    for (const pt of ['penalty_settlement', 'founding', 'tent', 'chair'] as SinglePaymentType[]) {
      const bal = getOutstandingBalanceForType(pt);
      if (bal > 0 && budget >= 0.5) {
        const alloc = Math.min(bal, budget);
        nextTypes.push(pt);
        if (Math.abs(alloc - bal) > 0.01) {
          nextCustom[pt] = String(Math.round(alloc * 100) / 100);
        }
        budget = Math.round((budget - alloc) * 100) / 100;
      }
    }

    const activeSpecial = selectedSpecial || fin.unpaidSpecialContributions[0];
    if (activeSpecial && activeSpecial.amount > 0 && budget >= 0.5) {
      const alloc = Math.min(activeSpecial.amount, budget);
      nextTypes.push('special');
      setSelectedSpecialId(activeSpecial.id);
      if (Math.abs(alloc - activeSpecial.amount) > 0.01) {
        nextCustom.special = String(Math.round(alloc * 100) / 100);
      }
      budget = Math.round((budget - alloc) * 100) / 100;
    }

    if (budget >= 0.5) {
      if (!nextTypes.includes('monthly')) {
        nextTypes.unshift('monthly');
      }
      const startIndex = nextFrom
        ? Math.max(0, unpaidMonths.findIndex((m) => m.monthKey === nextFrom))
        : 0;
      let cursorIdx = unpaidMonths.findIndex((m) => m.monthKey === nextTo);
      if (cursorIdx < 0) cursorIdx = startIndex;
      let extraMonthsSum = monthlyAllocated;
      let tempBudget = budget;
      for (let i = cursorIdx + (monthlyAllocated > 0 ? 1 : 0); i < unpaidMonths.length && tempBudget >= 0.5; i++) {
        const m = unpaidMonths[i];
        nextTo = m.monthKey;
        if (tempBudget >= m.remaining - 0.01) {
          extraMonthsSum = Math.round((extraMonthsSum + m.remaining) * 100) / 100;
          tempBudget = Math.round((tempBudget - m.remaining) * 100) / 100;
        } else {
          extraMonthsSum = Math.round((extraMonthsSum + tempBudget) * 100) / 100;
          tempBudget = 0;
          break;
        }
      }
      if (tempBudget >= 0.5) {
        extraMonthsSum = Math.round((extraMonthsSum + tempBudget) * 100) / 100;
      }
      const totalMonthlyNeeded = Math.round((monthlyAllocated + budget) * 100) / 100;
      if (Math.abs(extraMonthsSum - totalMonthlyNeeded) > 0.5 || tempBudget > 0.01) {
        nextCustom.monthly = String(totalMonthlyNeeded);
      } else {
        // Verify range sum matches cleanly; otherwise store exact custom monthly total
        const rangeMonths = unpaidMonths.filter(
          (m) =>
            (!nextFrom || compareEcMonthKeys(m.monthKey, nextFrom) >= 0) &&
            (!nextTo || compareEcMonthKeys(m.monthKey, nextTo) <= 0)
        );
        const rangeSum =
          Math.round(rangeMonths.reduce((s, m) => s + m.remaining, 0) * 100) / 100;
        if (Math.abs(rangeSum - totalMonthlyNeeded) > 0.5) {
          nextCustom.monthly = String(totalMonthlyNeeded);
        }
      }
    }

    if (nextTypes.length > 0) {
      setSelectedPayTypes(nextTypes);
      if (nextFrom) setFromMonthKey(nextFrom);
      if (nextTo) setToMonthKey(nextTo);
      setItemCustomAmounts(nextCustom);
      setAutoAllocatedByReceipt(true);
    }
  };

  const handleReceiptFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPayError('');
    setPayFeedback('');
    setExtractionStatus(null);
    setShowManualReceiptFields(false);
    setAutoAllocatedByReceipt(false);
    setUploadingReceipt(true);
    setReceiptFileName(file.name);
    setReceiptDataUrl('');
    setReceiptFileHash('');
    setTxIdInput('');
    setPayerNameInput('');
    setPayeeNameInput('');
    setExtractedAmount(undefined);
    setExtractedTxId(undefined);
    setExtractedRefNo(undefined);
    setExtractedName(undefined);
    setExtractedPayeeName(undefined);
    setExtractedPayeeAccount(undefined);
    setExtractedPaymentDate(undefined);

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

      const [storageResult, extracted] = await Promise.all([
        uploadFileToStorage('receipts', file),
        (() => {
          setExtractingReceipt(true);
          return extractReceiptFields(file);
        })(),
      ]);

      const { url } = storageResult;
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

      if (extracted.ok) {
        const foundParts: string[] = [];
        const detectedTx = extracted.transactionId || extracted.referenceNumber;
        const detectedRef = extracted.referenceNumber || extracted.transactionId;
        if (extracted.amount && extracted.amount > 0) {
          setExtractedAmount(extracted.amount);
          autoAllocateReceiptAmount(extracted.amount);
          foundParts.push(
            `${getText(lang, 'መጠን', 'Amount')}: ${formatETB(extracted.amount, lang)}`
          );
        }
        if (detectedTx) {
          setExtractedTxId(detectedTx);
          setExtractedRefNo(detectedRef);
          setTxIdInput(detectedTx);
          foundParts.push(`ID/Ref: ${detectedTx}`);
        }
        if (extracted.payerName) {
          setExtractedName(extracted.payerName);
          setPayerNameInput(extracted.payerName);
          foundParts.push(`${getText(lang, 'ከፋይ', 'Payer')}: ${extracted.payerName}`);
        }
        if (extracted.payeeName) {
          setExtractedPayeeName(extracted.payeeName);
          setPayeeNameInput(extracted.payeeName);
          foundParts.push(`${getText(lang, 'ተከፋይ', 'Payee')}: ${extracted.payeeName}`);
        }
        if (extracted.payeeAccountNumber) {
          setExtractedPayeeAccount(extracted.payeeAccountNumber);
        }
        if (extracted.bankChannel) {
          setChannel(extracted.bankChannel);
        }
        if (extracted.paymentDate) {
          setExtractedPaymentDate(extracted.paymentDate);
          setPayDate(extracted.paymentDate);
          foundParts.push(`${getText(lang, 'ቀን', 'Date')}: ${extracted.paymentDate}`);
        }

        const hasValidTx = Boolean(detectedTx && detectedTx.trim().length >= 3);
        setShowManualReceiptFields(!hasValidTx);

        const autoDup = findDuplicateReceipt(state.paymentReceipts, {
          fileHash,
          transactionId: detectedTx,
          extractedTransactionId: detectedTx,
          extractedReferenceNumber: detectedRef,
          payerName: extracted.payerName,
          payeeName: extracted.payeeName,
          paymentDate: extracted.paymentDate,
          amount: extracted.amount,
        });
        if (autoDup.isDuplicate) {
          setPayError(
            autoDup.reason === 'receipt_fingerprint'
              ? getText(
                  lang,
                  `ማስጠንቀቂያ፡ ይህ ደረሰኝ (ከፋይ፣ ተከፋይ፣ ቀን እና መጠን) ከቀደመ ገቢ ጋር ተመሳሳይ ነው (${autoDup.existingReceipt?.referenceNumber || ''})። በድጋሚ መላክ አይቻልም።`,
                  `Duplicate receipt fingerprint detected (same payer, payee, date, and amount as Ref: ${autoDup.existingReceipt?.referenceNumber || ''}).`
                )
              : getText(
                  lang,
                  `ማስጠንቀቂያ፡ በደረሰኙ ላይ የተገኘው ትራንዛክሽን ID / ሪፈረንስ (${detectedTx || autoDup.matchedValue || ''}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
                  `Duplicate Transaction ID detected: "${detectedTx || autoDup.matchedValue || ''}" has already been submitted.`
                )
          );
        }

        setExtractionStatus({
          type: hasValidTx ? 'success' : 'info',
          text: hasValidTx
            ? getText(
                lang,
                `ከደረሰኙ FT እና መረጃዎች በራስ-ሰር ተሞልተዋል (${foundParts.join(' · ')})።`,
                `Auto-filled FT & checklist from receipt (${foundParts.join(' · ')}).`
              )
            : getText(
                lang,
                'ደረሰኙ ተነቧል፤ ነገር ግን FT / ትራንዛክሽን ID ስላልተገኘ ከታች ያስገቡ።',
                'Receipt scanned, but FT / Transaction ID was not detected — please enter it below.'
              ),
        });
      } else {
        setShowManualReceiptFields(true);
        setExtractionStatus({
          type: 'info',
          text: getText(
            lang,
            'ከደረሰኙ ላይ መረጃዎችን በራስ-ሰር ማንበብ አልተቻለም። እባክዎ ትራንዛክሽን ID፣ ስም እና ቀን ከታች ያስገቡ።',
            'Automatic receipt reading was unavailable for this file. Please enter Transaction ID and details below.'
          ),
        });
      }
    } catch {
      setReceiptFileName('');
      setShowManualReceiptFields(false);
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

  const validateSelectionForAttach = (): boolean => {
    if (orderedSelectedTypes.length === 0) {
      setPayError(
        getText(
          lang,
          'እባክዎ ቢያንስ አንድ የክፍያ አይነት ይምረጡ።',
          'Please select at least one payment type.'
        )
      );
      return false;
    }
    if (orderedSelectedTypes.includes('special') && !selectedSpecial) {
      setPayError(
        getText(lang, 'እባክዎ የሚከፈለውን ልዩ መዋጮ ይምረጡ።', 'Please select a special levy.')
      );
      return false;
    }
    const hasZeroSelected = orderedSelectedTypes.some(
      (pt) => getEffectiveAmountForType(pt) <= 0
    );
    if (hasZeroSelected || selectedLineItems.length === 0 || computedPayAmount <= 0) {
      setPayError(
        getText(
          lang,
          'ለተመረጡት የክፍያ አይነቶች ከ 0 በላይ የሆነ የክፍያ መጠን ያስገቡ ወይም ያልተመረጠውን ያጥፉ።',
          'Please enter an amount greater than 0 ETB for each selected payment type.'
        )
      );
      return false;
    }
    return true;
  };

  const submitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');
    setPayFeedback('');

    if (!validateSelectionForAttach()) return;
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
      setShowManualReceiptFields(true);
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
          : liveDuplicate.reason === 'receipt_fingerprint'
          ? getText(
              lang,
              'ተመሳሳይ የደረሰኝ መረጃ (ከፋይ፣ ተከፋይ፣ ቀን እና መጠን) ቀደም ብሎ ገብቷል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።',
              'Duplicate receipt detected (matching payer, payee, payment date, and amount already submitted).'
            )
          : getText(
              lang,
              `ይህ ትራንዛክሽን ID (${liveDuplicate.matchedValue || cleanTxId}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
              `Duplicate Transaction ID (${liveDuplicate.matchedValue || cleanTxId}): this receipt reference was already submitted.`
            )
      );
      return;
    }

    const monthlyItem = selectedLineItems.find(
      (it) => it.paymentType === 'monthly'
    );
    const penaltyItem = selectedLineItems.find(
      (it) => it.paymentType === 'penalty_settlement'
    );
    const specialItem = selectedLineItems.find(
      (it) => it.paymentType === 'special'
    );
    const penaltyTotal =
      Math.round(
        selectedLineItems
          .filter((it) => it.paymentType === 'penalty_settlement')
          .reduce((sum, it) => sum + it.amount, 0) * 100
      ) / 100;

    const result = onSubmitReceipt({
      memberId: currentUser.id,
      memberCode: currentUser.memberCode,
      memberNameAm: currentUser.fullNameAm,
      memberNameEn: currentUser.fullNameEn,
      paymentType:
        selectedLineItems.length === 1
          ? selectedLineItems[0].paymentType
          : 'combined',
      items: selectedLineItems,
      targetMonths: monthlyItem?.targetMonths || penaltyItem?.targetMonths,
      specialContributionId: specialItem?.specialContributionId,
      amount: computedPayAmount,
      penaltyIncluded: penaltyTotal,
      channel,
      referenceNumber: cleanTxId,
      paymentDate: payDate,
      receiptFileName,
      receiptDataUrl,
      fileHash: receiptFileHash || undefined,
      extractedAmount,
      extractedTransactionId: extractedTxId,
      extractedReferenceNumber: extractedRefNo,
      extractedPayerName: payerNameInput.trim() || extractedName,
      extractedPayeeName: payeeNameInput.trim() || extractedPayeeName,
      extractedPayeeAccount,
      extractedPaymentDate,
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
    setPayeeNameInput('');
    setExtractedAmount(undefined);
    setExtractedTxId(undefined);
    setExtractedRefNo(undefined);
    setExtractedName(undefined);
    setExtractedPayeeName(undefined);
    setExtractedPayeeAccount(undefined);
    setExtractedPaymentDate(undefined);
    setExtractionStatus(null);
    setShowManualReceiptFields(false);
    setAutoAllocatedByReceipt(false);
    setItemCustomAmounts({});
    setPayFeedback(
      getText(
        lang,
        'የክፍያ ደረሰኝዎ በተሳካ ሁኔታ ተልኳል።',
        'Payment receipt submitted successfully.'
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

  const portalGroups: {
    groupKey: string;
    label: string;
    items: {
      id: PortalTab;
      label: string;
      icon: React.ReactNode;
    }[];
  }[] = [
    {
      groupKey: 'core',
      label: getText(lang, 'አባልነት እና ፋይናንስ', 'Membership & Finance'),
      items: [
        {
          id: 'status_id',
          label: getText(lang, 'ዳሽቦርድ እና መታወቂያ', 'Dashboard & ID'),
          icon: <IdCard className="w-4 h-4" />,
        },
        {
          id: 'pay_receipt',
          label: getText(lang, 'ክፍያ እና ደረሰኝ', 'Payments'),
          icon: <CreditCard className="w-4 h-4" />,
        },
      ],
    },
    {
      groupKey: 'community',
      label: getText(lang, 'አገልግሎት እና መዛግብት', 'Services & Records'),
      items: [
        {
          id: 'family_requests',
          label: getText(lang, 'አገልግሎት እና ቤተሰብ', 'Services & Family'),
          icon: <Users className="w-4 h-4" />,
        },
        {
          id: 'records_alerts',
          label: getText(lang, 'መረጃ፣ ድምጽ እና QR', 'Info & QR'),
          icon: <BookOpen className="w-4 h-4" />,
        },
      ],
    },
  ];

  return (
    <div className="space-y-5">
      {/* Sleek Single-Row Categorized Module Bar */}
      {!hideTabNav && (
        <nav
          aria-label={getText(lang, 'የእኔ አባልነት ሞጁሎች', 'My Membership Modules')}
          className="bg-[#064E3B] border border-[#064E3B] rounded-xl p-2.5 grid grid-cols-1 lg:grid-cols-2 gap-2.5 shadow-sm no-print"
        >
          {portalGroups.map((group, idx) => (
            <div
              key={group.groupKey}
              className={`flex flex-col gap-1.5 ${
                idx === 0 ? 'lg:border-r lg:border-white/15 lg:pr-2.5' : ''
              }`}
            >
              <span className="px-1.5 text-[10px] font-bold text-[#F59E0B] tracking-wide">
                {group.label}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {group.items.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                          : 'bg-[#047857]/60 text-white hover:bg-[#047857] border border-white/15'
                      }`}
                    >
                      <span className={active ? 'text-[#064E3B]' : 'text-[#F59E0B]'}>
                        {item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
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

      {/* TAB 2: STREAMLINED PAYMENTS — COPY BANK ACCOUNTS + LOV WITH DIRECT PAY -> ATTACHMENT */}
      {tab === 'pay_receipt' && (
        <div className="space-y-4">
          {/* Top Bank Accounts Strip: Account Number + Copy Button Only */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#064E3B] truncate">
                  {getText(lang, 'የኢትዮጵያ ንግድ ባንክ (CBE)', 'Commercial Bank (CBE)')}
                </p>
                <p className="text-sm sm:text-base font-mono font-bold text-slate-900 tabular-nums">
                  {cbeAccount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyValue('cbe', cbeAccount)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[#064E3B] text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedKey === 'cbe' ? (
                  <Check className="w-3.5 h-3.5 text-[#047857]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedKey === 'cbe'
                    ? COPY[lang].copied
                    : getText(lang, 'ኮፒ', 'Copy')}
                </span>
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#064E3B] truncate">
                  {getText(lang, 'ኮኦፕ ባንክ (Coop)', 'Cooperative Bank (Coop)')}
                </p>
                <p className="text-sm sm:text-base font-mono font-bold text-slate-900 tabular-nums">
                  {coopAccount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyValue('coop', coopAccount)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[#064E3B] text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedKey === 'coop' ? (
                  <Check className="w-3.5 h-3.5 text-[#047857]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedKey === 'coop'
                    ? COPY[lang].copied
                    : getText(lang, 'ኮፒ', 'Copy')}
                </span>
              </button>
            </div>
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

          {/* UNIFIED ATTACHMENT-FIRST PAYMENT & AUTO-FILLED CHECKLIST FORM */}
          <form
            onSubmit={submitPayment}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5"
          >
            {/* 1. Receipt Upload Dropzone (Auto-reads FT, Amount, Date, Payer, Payee & fills checklist) */}
            <div>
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
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-4 text-xs sm:text-sm font-bold rounded-xl border-2 cursor-pointer transition-colors ${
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
                    ? getText(
                        lang,
                        'ከደረሰኙ ላይ FT እና መረጃዎችን በራስ-ሰር በማንበብ ላይ...',
                        'Auto-reading FT & receipt details...'
                      )
                    : receiptFileName && receiptDataUrl
                    ? `${receiptFileName} (${getText(lang, 'ተያይዟል — ለመቀየር ይጫኑ', 'Attached — click to replace')})`
                    : getText(
                        lang,
                        'ደረሰኝ አታች ያድርጉ (Image / PDF) — FT እና የክፍያ ዝርዝሩን በራስ-ሰር ይሞላል *',
                        'Attach Receipt (Image / PDF) — Auto-inserts FT & fills checklist *'
                      )}
                </span>
              </button>
              {extractionStatus && (
                <p
                  className={`mt-2 text-xs font-medium ${
                    extractionStatus.type === 'success'
                      ? 'text-[#047857]'
                      : 'text-amber-700'
                  }`}
                >
                  {extractionStatus.text}
                </p>
              )}
            </div>

            {/* 2. Auto-Filled Receipt Summary Bar + Optional Manual Edit Toggle */}
            {receiptDataUrl && !uploadingReceipt && !extractingReceipt && (
              <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#064E3B] inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0" />
                    {getText(
                      lang,
                      'በራስ-ሰር የተሞሉ የደረሰኝ መረጃዎች',
                      'Auto-Filled Receipt Details'
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    {extractedAmount &&
                      extractedAmount > 0 &&
                      Math.abs(extractedAmount - computedPayAmount) > 0.5 && (
                        <button
                          type="button"
                          onClick={() => autoAllocateReceiptAmount(extractedAmount)}
                          className="px-2.5 py-1 bg-[#D97706] hover:bg-[#b45309] text-white text-[11px] font-bold rounded-lg cursor-pointer"
                        >
                          {getText(
                            lang,
                            `ዝርዝሩን ከ ${formatETB(extractedAmount, 'am')} ጋር አስተካክል`,
                            `Auto-fill checklist for ${formatETB(extractedAmount, 'en')}`
                          )}
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => setShowManualReceiptFields((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-300 text-[#064E3B] text-[11px] font-bold rounded-lg cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>
                        {showManualReceiptFields
                          ? getText(lang, 'አስተካክል ዝጋ', 'Hide Edit')
                          : getText(lang, 'መረጃ አስተካክል', 'Edit Details')}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                  <div className="bg-white/90 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                    <span className="block text-slate-500">
                      {getText(lang, 'ባንክ', 'Bank')}
                    </span>
                    <span className="font-bold text-[#064E3B]">{channel}</span>
                  </div>
                  <div className="bg-white/90 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                    <span className="block text-slate-500">
                      {getText(lang, 'ትራንዛክሽን (FT / ID)', 'FT / Transaction ID')}
                    </span>
                    <span className="font-mono font-bold text-[#064E3B] break-all">
                      {txIdInput.trim() || getText(lang, 'አልተነበበም', 'Missing')}
                    </span>
                  </div>
                  <div className="bg-white/90 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                    <span className="block text-slate-500">
                      {getText(lang, 'ቀን', 'Date')}
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {payDate}
                    </span>
                  </div>
                  <div className="bg-white/90 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                    <span className="block text-slate-500">
                      {getText(lang, 'የከፋይ ስም', 'Payer')}
                    </span>
                    <span className="font-semibold text-slate-900 truncate block">
                      {payerNameInput.trim() || getText(lang, 'አልተነበበም', 'Not detected')}
                    </span>
                  </div>
                  <div className="bg-white/90 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                    <span className="block text-slate-500">
                      {getText(lang, 'የተከፋይ ስም', 'Payee')}
                    </span>
                    <span className="font-semibold text-slate-900 truncate block">
                      {payeeNameInput.trim() ||
                        extractedPayeeAccount ||
                        getText(lang, 'አልተነበበም', 'Not detected')}
                    </span>
                  </div>
                  <div className="bg-white/90 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                    <span className="block text-slate-500">
                      {getText(lang, 'የደረሰኝ መጠን', 'Receipt Amount')}
                    </span>
                    <span className="font-mono font-bold text-[#047857]">
                      {extractedAmount
                        ? formatETB(extractedAmount, lang)
                        : formatETB(computedPayAmount, lang)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {showManualReceiptFields && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {getText(lang, 'ባንክ', 'Bank')}
                  </label>
                  <select
                    value={channel}
                    onChange={(e) =>
                      setChannel(e.target.value as PaymentReceipt['channel'])
                    }
                    className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-[#064E3B]"
                  >
                    <option value="CBE">CBE</option>
                    <option value="Coop">Coop</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {getText(lang, 'ትራንዛክሽን ID / FT *', 'Transaction ID / FT *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={txIdInput}
                    onChange={(e) => {
                      setTxIdInput(e.target.value);
                      setPayError('');
                    }}
                    placeholder="FT..."
                    className={`w-full px-3 py-2 text-xs font-mono font-bold border rounded-lg bg-white ${
                      liveDuplicate.isDuplicate
                        ? 'border-red-500 text-red-700'
                        : 'border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {getText(lang, 'የክፍያ ቀን', 'Date')}
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {getText(lang, 'የከፋይ ስም', 'Payer Name')}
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
                    {getText(lang, 'የተከፋይ ስም', 'Payee Name')}
                  </label>
                  <input
                    type="text"
                    value={payeeNameInput}
                    onChange={(e) => setPayeeNameInput(e.target.value)}
                    placeholder={cbeAccountName}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
              </div>
            )}

            {/* 3. Payment Types Checklist (Auto-filled from Receipt Amount, editable anytime) */}
            <div className="space-y-2.5 pt-1 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-bold text-[#064E3B]">
                    {getText(
                      lang,
                      'የክፍያ አይነቶች ዝርዝር (Checklist)',
                      'Payment Types Checklist'
                    )}
                  </p>
                  {autoAllocatedByReceipt && receiptDataUrl && (
                    <span className="px-2 py-0.5 bg-emerald-100 text-[#047857] text-[10px] font-bold rounded-md">
                      {getText(lang, 'ከደረሰኙ በራስ-ሰር ተሞልቷል', 'Auto-filled from receipt')}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {dueCategoriesCount > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAutoAllocatedByReceipt(false);
                        selectAllDueTypes();
                      }}
                      className="text-xs font-bold text-[#047857] hover:underline cursor-pointer"
                    >
                      {getText(lang, 'ያልተከፈሉትን ሁሉ ምረጥ', 'Select All Due')}
                    </button>
                  )}
                  {selectedPayTypes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPayTypes([]);
                        setItemCustomAmounts({});
                        setAutoAllocatedByReceipt(false);
                        setPayError('');
                      }}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {getText(lang, 'አጽዳ', 'Clear')}
                    </button>
                  )}
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                {paymentTypeOrder.map((pt) => {
                  const isSelected = selectedPayTypes.includes(pt);
                  const dueBadgeAmt = getOutstandingBalanceForType(pt);
                  const suggestedAmt = getDefaultAmountForType(pt);
                  const currentInputVal =
                    itemCustomAmounts[pt] !== undefined
                      ? itemCustomAmounts[pt]
                      : suggestedAmt > 0
                      ? String(suggestedAmt)
                      : '';
                  const title =
                    pt === 'monthly'
                      ? getText(lang, 'ወርሃዊ መዋጮ', 'Monthly Dues')
                      : pt === 'penalty_settlement'
                      ? getText(lang, 'የዘገየ ቅጣት', 'Late Penalty')
                      : pt === 'founding'
                      ? getText(lang, 'የመመስረቻ ክፍያ', 'Founding Fee')
                      : pt === 'tent'
                      ? getText(lang, 'የድንኳን መዋጮ', 'Tent Contribution')
                      : pt === 'chair'
                      ? getText(lang, 'የወንበር መዋጮ', 'Chair Contribution')
                      : getText(lang, 'ልዩ መዋጮ', 'Special Levy');

                  return (
                    <div
                      key={pt}
                      className={`px-3.5 py-2.5 transition-colors ${
                        isSelected ? 'bg-[#064E3B]/[0.04]' : 'bg-white hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {
                              setAutoAllocatedByReceipt(false);
                              togglePayType(pt);
                            }}
                            className="w-4 h-4 accent-[#064E3B] rounded cursor-pointer shrink-0"
                          />
                          <span className="text-xs sm:text-sm font-bold text-[#064E3B] truncate">
                            {title}
                          </span>
                          <span
                            className={`text-[11px] font-mono tabular-nums shrink-0 ${
                              dueBadgeAmt > 0 ? 'text-[#D97706] font-semibold' : 'text-slate-400'
                            }`}
                          >
                            ({formatETB(dueBadgeAmt, lang)})
                          </span>
                        </label>

                        {isSelected ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              min={1}
                              step="any"
                              aria-label={title}
                              value={currentInputVal}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAutoAllocatedByReceipt(false);
                                setItemCustomAmounts((prev) => ({
                                  ...prev,
                                  [pt]: val,
                                }));
                                setPayError('');
                              }}
                              placeholder={String(suggestedAmt || 0)}
                              className="w-24 sm:w-28 px-2.5 py-1.5 text-xs sm:text-sm font-mono font-bold tabular-nums text-right border border-slate-300 rounded-lg bg-white text-[#064E3B] focus:outline-none focus:border-[#064E3B]"
                            />
                            <span className="text-[11px] font-semibold text-slate-500">
                              {COPY[lang].etb}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                            {formatETB(dueBadgeAmt, lang)}
                          </span>
                        )}
                      </div>

                      {isSelected && pt === 'monthly' && payableMonthItems.length > 0 && (
                        <div className="grid grid-cols-2 gap-2 mt-2 pl-6">
                          <select
                            aria-label={getText(lang, 'ከወር', 'From Month')}
                            value={validFromMonth}
                            onChange={(e) => {
                              const nextFrom = e.target.value;
                              setAutoAllocatedByReceipt(false);
                              setFromMonthKey(nextFrom);
                              if (!toMonthKey || compareEcMonthKeys(toMonthKey, nextFrom) < 0) {
                                setToMonthKey(nextFrom);
                              }
                              setItemCustomAmounts((prev) => {
                                const copy = { ...prev };
                                delete copy.monthly;
                                return copy;
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-[#064E3B]"
                          >
                            {payableMonthItems.map((item) => (
                              <option key={item.monthKey} value={item.monthKey}>
                                {getText(lang, 'ከ: ', 'From: ')}
                                {formatMonthLabel(item.monthKey, lang)}{' '}
                                {item.remaining > 0
                                  ? `(${formatETB(item.remaining, lang)}${item.isFuture ? getText(lang, ' - ወደፊት', ' - Future') : ''})`
                                  : `(${getText(lang, 'ተከፍሏል', 'Paid')})`}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label={getText(lang, 'እስከ ወር', 'To Month')}
                            value={validToMonth}
                            onChange={(e) => {
                              setAutoAllocatedByReceipt(false);
                              setToMonthKey(e.target.value);
                              setItemCustomAmounts((prev) => {
                                const copy = { ...prev };
                                delete copy.monthly;
                                return copy;
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-[#064E3B]"
                          >
                            {toMonthOptions.map((item) => (
                              <option key={item.monthKey} value={item.monthKey}>
                                {getText(lang, 'እስከ: ', 'To: ')}
                                {formatMonthLabel(item.monthKey, lang)}{' '}
                                {item.remaining > 0
                                  ? `(${formatETB(item.remaining, lang)}${item.isFuture ? getText(lang, ' - ወደፊት', ' - Future') : ''})`
                                  : `(${getText(lang, 'ተከፍሏል', 'Paid')})`}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {isSelected && pt === 'special' && (
                        <div className="mt-2 pl-6">
                          <select
                            value={selectedSpecialId}
                            onChange={(e) => {
                              setAutoAllocatedByReceipt(false);
                              setSelectedSpecialId(e.target.value);
                              setItemCustomAmounts((prev) => {
                                const copy = { ...prev };
                                delete copy.special;
                                return copy;
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-[#064E3B]"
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
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 4. Automatic 5-Point Verification Checklist */}
            {receiptConsistency && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                <p className="font-bold text-[#064E3B]">
                  {getText(
                    lang,
                    'የደረሰኝ ራስ-ሰር ማረጋገጫ (5 ነጥቦች)',
                    'Automatic 5-Point Receipt Check'
                  )}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    {receiptConsistency.hasPayerName ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                    <span className="truncate">
                      {getText(lang, 'ከፋይ:', 'Payer:')}{' '}
                      <strong>
                        {payerNameInput.trim() ||
                          extractedName ||
                          getText(lang, 'አልተነበበም', 'Not detected')}
                      </strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {receiptConsistency.payeeMatchesEdir === false ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    ) : receiptConsistency.hasPayeeName ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                    <span className="truncate">
                      {getText(lang, 'ተከፋይ:', 'Payee:')}{' '}
                      <strong>
                        {payeeNameInput.trim() ||
                          extractedPayeeName ||
                          extractedPayeeAccount ||
                          getText(lang, 'አልተነበበም', 'Not detected')}
                      </strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {liveDuplicate.isDuplicate ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    ) : receiptConsistency.hasTransactionId ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                    <span className="truncate font-mono">
                      FT / ID:{' '}
                      <strong>
                        {txIdInput.trim() ||
                          extractedTxId ||
                          getText(lang, 'ያስፈልጋል', 'Required')}
                      </strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {receiptConsistency.hasPaymentDate ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                    <span className="font-mono">
                      {getText(lang, 'ቀን:', 'Date:')}{' '}
                      <strong>{extractedPaymentDate || payDate}</strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 sm:col-span-2">
                    {receiptConsistency.amountMatchesSelected === false ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ) : receiptConsistency.amountMatchesSelected === true ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className="font-mono">
                      {getText(lang, 'መጠን:', 'Amount:')}{' '}
                      <strong>
                        {extractedAmount
                          ? `${formatETB(extractedAmount, lang)} (${
                              receiptConsistency.amountMatchesSelected
                                ? getText(lang, 'ከተመረጠው ጋር ይስማማል', 'Matches checklist')
                                : getText(
                                    lang,
                                    `ከተመረጠው (${formatETB(computedPayAmount, lang)}) ይለያል`,
                                    `Differs from ${formatETB(computedPayAmount, lang)}`
                                  )
                            })`
                          : formatETB(computedPayAmount, lang)}
                      </strong>
                    </span>
                  </div>
                </div>
                {receiptConsistency.payeeMatchesEdir === false && (
                  <p className="text-[11px] font-semibold text-red-700">
                    {getText(
                      lang,
                      'ማሳሰቢያ፡ በደረሰኙ ላይ የተነበበው የተከፋይ ስም/ሂሳብ ከዕድሩ ስም ወይም የባንክ ሂሳብ ጋር አይመሳሰልም፤ እባክዎ ትክክለኛ ደረሰኝ መሆኑን ያረጋግጡ።',
                      'Warning: The extracted Payee name/account does not match the Edir account. Please verify this is the right receipt.'
                    )}
                  </p>
                )}
              </div>
            )}

            {liveDuplicate.isDuplicate && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-xs text-red-800 font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                <span>
                  {liveDuplicate.reason === 'file_hash'
                    ? getText(
                        lang,
                        'ተመሳሳይ የደረሰኝ ፋይል ቀደም ብሎ ገብቷል።',
                        'Duplicate receipt file detected.'
                      )
                    : liveDuplicate.reason === 'receipt_fingerprint'
                    ? getText(
                        lang,
                        'ተመሳሳይ የደረሰኝ መረጃ (ከፋይ፣ ተከፋይ፣ ቀን እና መጠን) ቀደም ብሎ ተመዝግቧል።',
                        'Duplicate receipt detected (matching payer, payee, date, and amount).'
                      )
                    : getText(
                        lang,
                        `ይህ ትራንዛክሽን ID (${liveDuplicate.matchedValue || txIdInput.trim()}) ቀደም ብሎ ተመዝግቧል።`,
                        `Duplicate Transaction ID (${liveDuplicate.matchedValue || txIdInput.trim()}) detected.`
                      )}
                </span>
              </div>
            )}

            {/* 5. Total & Submit Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  {getText(
                    lang,
                    `የተመረጡ (${orderedSelectedTypes.length}) · ጠቅላላ:`,
                    `Selected (${orderedSelectedTypes.length}) · Total:`
                  )}
                </span>
                <span className="text-lg font-mono font-bold tabular-nums text-[#064E3B]">
                  {formatETB(computedPayAmount, lang)}
                </span>
              </div>

              <button
                type="submit"
                disabled={
                  computedPayAmount <= 0 ||
                  !receiptDataUrl ||
                  uploadingReceipt ||
                  extractingReceipt ||
                  liveDuplicate.isDuplicate
                }
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-bold rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4 text-[#F59E0B]" />
                <span>{getText(lang, 'ደረሰኝ ላክ', 'Submit Receipt')}</span>
              </button>
            </div>
          </form>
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
