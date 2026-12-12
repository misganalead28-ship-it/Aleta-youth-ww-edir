import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  BookOpen,
  CreditCard,
  HeartHandshake,
  IdCard,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Megaphone,
  Package,
  PenTool,
  ShieldCheck,
  UserCheck,
  UserCog,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  addDoc,
  arrayUnion,
  collection,
  deleteField,
  doc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  Announcement,
  AssetMovementLog,
  AttendanceRecord,
  BankReconciliation,
  BenefitRule,
  BillingConfig,
  ClearTestDataOptions,
  CommitteeDirective,
  ContributionLedger,
  DeletedMemberRecord,
  DisbursementRequest,
  DocumentArchiveItem,
  EdirAsset,
  EdirNotification,
  EdirPoll,
  EdirRequest,
  EdirState,
  EmergencyAlert,
  ExcelMigrationResult,
  ExcelMigrationRowInput,
  FamilyMember,
  Language,
  MeetingSession,
  MemberRecord,
  PaymentLineItem,
  PaymentReceipt,
  ReceiptAttachmentItem,
  ResidenceZone,
  Role,
  SpecialContribution,
} from './types';
import { COPY, ORG_NAME, ROLE_LABELS, formatETB, formatMonthLabel, getText } from './i18n';
import {
  COMMITTEE_MEMBER_IDS,
  EMPTY_EDIR_STATE,
  OperationType,
  addCollectionDoc,
  clearCollectionsAndSyncState,
  commitBatchOps,
  createAuditEntry,
  logFirestoreError,
  markNotificationReadInFirestore,
  persistBillingConfig,
  persistDeleteMember,
  persistPermanentDeleteMember,
  persistRestoreMember,
  seedFirestoreIfEmpty,
  setCollectionDoc,
  stripUndefinedDeep,
  subscribeToEdirFirestore,
  syncFullStateToFirestore,
  testFirebaseConnection,
  updateCollectionDoc,
} from './services/edirStore';
import {
  allocateMonthlyPayments,
  compareEcMonthKeys,
  computeMemberFinancials,
  derivePaidMonthsFromLedger,
  getEffectiveBillingConfig,
  getMemberContributionLedger,
  getMonthlyRateForEcMonth,
} from './utils/billing';
import { DEFAULT_TEMP_PASSWORD, hashPassword } from './utils/password';
import {
  FeedNotificationItem,
  isNotificationForUser,
  showBrowserPushNotification,
} from './utils/pushNotifications';
import {
  evaluateReceiptPaidToAuthorization,
  findDuplicateReceipt,
  normalizeTransactionId,
  validateReceiptsCommissionRule,
  verifyReceiptAttachment,
} from './utils/receiptUtils';
import { GoogleAuthPayload, LoginView } from './components/LoginView';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { ChairmanModule } from './components/ChairmanModule';
import { ViceChairmanModule } from './components/ViceChairmanModule';
import { SecretaryModule } from './components/SecretaryModule';
import { CashierModule } from './components/CashierModule';
import { AuditorAdminModule } from './components/AuditorAdminModule';
import { PrModule } from './components/PrModule';
import { CommitteeOpsModule } from './components/CommitteeOpsModule';
import {
  MemberSelfServicePortal,
  PortalTab,
} from './components/MemberSelfServicePortal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { NotificationBell } from './components/NotificationBell';

const isItSystemAdmin = (user: MemberRecord | null): boolean =>
  Boolean(user && (user.role === 'auditor' || user.isItAdmin));

function getNextMemberCode(members: MemberRecord[]): string {
  const maxNum = members.reduce((max, m) => {
    const match = m.memberCode?.match(/EAW-(\d+)/i);
    const n = match ? parseInt(match[1], 10) : 0;
    return Math.max(max, n);
  }, 0);
  return `EAW-${String(maxNum + 1).padStart(3, '0')}`;
}

export default function App() {
  const lang: Language = 'am';
  const [state, setState] = useState<EdirState>(EMPTY_EDIR_STATE);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firestoreReady, setFirestoreReady] = useState(false);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [syncAttempt, setSyncAttempt] = useState(0);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [pendingGoogleAuth, setPendingGoogleAuth] =
    useState<GoogleAuthPayload | null>(null);
  const [googleAuthNotice, setGoogleAuthNotice] = useState<string | null>(null);
  const processedGoogleEmailRef = useRef<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [showPersonalPortal, setShowPersonalPortal] = useState(false);
  const [memberPortalTab, setMemberPortalTab] = useState<PortalTab>('status_id');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [syntheticReadIds, setSyntheticReadIds] = useState<Set<string>>(
    () => new Set()
  );

  const [showChangePassword, setShowChangePassword] = useState(false);
  const [forcePasswordChange, setForcePasswordChange] = useState(false);
  const [liveToast, setLiveToast] = useState<EdirNotification | null>(null);

  const [firebaseStatus, setFirebaseStatus] = useState<{
    connected: boolean;
    note?: string;
  }>({ connected: false });

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // 1. Auth Readiness Gate
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      const nextEmail = fbUser?.email?.toLowerCase() || null;
      setAuthEmail(nextEmail);
      setAuthReady(true);
      if (!fbUser) {
        processedGoogleEmailRef.current = null;
        setPendingGoogleAuth(null);
        setGoogleAuthNotice(null);
        setState(EMPTY_EDIR_STATE);
        setFirestoreReady(false);
        setFirestoreError(null);
        setFirebaseStatus({ connected: false });
      }
    });
    return () => unsubAuth();
  }, []);

  // 2. Verify Firestore access & seed, then attach real-time Firestore listeners ONLY after Firebase Auth is authenticated
  const firebaseUid = firebaseUser?.uid || null;
  useEffect(() => {
    if (!authReady || !firebaseUid) return;
    let disposed = false;
    let unsubscribeFirestore: (() => void) | null = null;

    const startSync = async () => {
      const connRes = await testFirebaseConnection().catch(() => ({
        connected: true,
        error: undefined as string | undefined,
      }));
      if (disposed) return;
      if (!connRes.connected && connRes.error) {
        setFirebaseStatus({ connected: false, note: connRes.error });
        setFirestoreError(connRes.error);
        return;
      }

      const seedRes = await seedFirestoreIfEmpty();
      if (disposed) return;
      if (!seedRes.connected) {
        setFirebaseStatus({ connected: false, note: seedRes.error });
        if (seedRes.error) {
          setFirestoreError(seedRes.error);
        }
        return;
      }

      unsubscribeFirestore = subscribeToEdirFirestore(
        (patch, hydratedCollection) => {
          if (disposed) return;
          setState((prev) => ({ ...prev, ...patch }));
          if (hydratedCollection === 'members') {
            setFirestoreReady(true);
          }
        },
        (connected, note) => {
          if (disposed) return;
          setFirebaseStatus({ connected, note });
          if (!connected && note) {
            setFirestoreError(note);
          } else if (connected) {
            setFirestoreError(null);
          }
        }
      );
    };

    void startSync();

    return () => {
      disposed = true;
      unsubscribeFirestore?.();
    };
  }, [authReady, firebaseUid, syncAttempt]);

  const currentUser = useMemo(
    () => state.members.find((m) => m.id === currentUserId) || null,
    [state.members, currentUserId]
  );

  const reportSyncError = (msg: string) => {
    setFirebaseStatus({ connected: false, note: msg });
    setFirestoreError(msg);
  };

  const logAuditEvent = (
    audit: { action: string; module: string; details: string },
    actorOverride?: MemberRecord
  ) => {
    const actor = actorOverride || currentUser;
    if (!actor) return;
    const entry = createAuditEntry(
      actor.fullNameEn,
      actor.role,
      audit.action,
      audit.module,
      audit.details,
      actor.memberCode
    );
    void addCollectionDoc('auditLogs', entry, reportSyncError);
  };

  const dispatchInAppAndPushNotification = (notif: EdirNotification) => {
    void addCollectionDoc('notifications', notif, reportSyncError);
    if (currentUser && isNotificationForUser(notif, currentUser)) {
      setLiveToast(notif);
      showBrowserPushNotification(
        getText(lang, notif.titleAm, notif.titleEn),
        getText(lang, notif.bodyAm, notif.bodyEn),
        notif.id
      );
    }
  };

  const handleLoginSuccess = (
    member: MemberRecord,
    usedDefaultTemp = false
  ) => {
    setCurrentUserId(member.id);
    setShowPersonalPortal(false);
    setMemberPortalTab('status_id');
    setMobileMenuOpen(false);
    if (usedDefaultTemp) {
      setForcePasswordChange(true);
      setShowChangePassword(true);
    } else {
      setForcePasswordChange(false);
      setShowChangePassword(false);
    }
    const fin = computeMemberFinancials(member, state);
    if (fin.autoPenaltyDue > 0) {
      showBrowserPushNotification(
        getText(
          lang,
          `የዘገየ ክፍያ ማስታወሻ (${formatETB(fin.autoPenaltyDue, 'am')})`,
          `Late Penalty Alert (${formatETB(fin.autoPenaltyDue, 'en')})`
        ),
        getText(
          lang,
          `ከመስከረም 2019 ጀምሮ ${fin.penalizedMonths.length} ያልተከፈሉ ወራት አሉ።`,
          `${fin.penalizedMonths.length} unpaid month(s) since Meskerem 2019 E.C.`
        ),
        `login-penalty-${member.id}`
      );
    }
  };

  const handleGoogleSignIn = (
    payload: GoogleAuthPayload
  ): {
    ok: boolean;
    pendingSync?: boolean;
    messageAm?: string;
    messageEn?: string;
  } => {
    const emailLower = payload.email.trim().toLowerCase();
    if (!firestoreReady) {
      processedGoogleEmailRef.current = null;
      setPendingGoogleAuth(payload);
      setGoogleAuthNotice(null);
      return { ok: false, pendingSync: true };
    }
    const isOwnerAdmin = emailLower === 'misganalead28@gmail.com';

    const existing = state.members.find(
      (m) =>
        m.email.toLowerCase() === emailLower ||
        (m.googleEmail && m.googleEmail.toLowerCase() === emailLower)
    );

    if (existing) {
      if (
        (existing.accessStatus === 'suspended' || existing.locked) &&
        !isOwnerAdmin
      ) {
        return {
          ok: false,
          messageAm:
            'ይህ የGoogle መለያ በሲስተም አስተዳዳሪ (ምስጋና ተስፋዬ) ታግዷል ወይም ተቆልፏል።',
          messageEn:
            'This Google account is currently suspended or locked by IT System Admin.',
        };
      }
      if (
        (existing.accessStatus !== 'active' ||
          existing.approvalStatus !== 'approved') &&
        !isOwnerAdmin
      ) {
        return {
          ok: false,
          messageAm:
            'የGoogle መለያዎ የሲስተም አስተዳዳሪ (ምስጋና ተስፋዬ) ማረጋገጫ በመጠባበቅ ላይ ነው።',
          messageEn:
            'Your Google account is awaiting IT System Admin (Misgana Tesfaye) approval.',
        };
      }

      const upgraded: MemberRecord = {
        ...existing,
        googleEmail: payload.email,
        photoUrl: existing.photoUrl || payload.photoURL,
        role: isOwnerAdmin ? existing.role || 'auditor' : existing.role,
        accessStatus: isOwnerAdmin ? 'active' : existing.accessStatus,
        approvalStatus: isOwnerAdmin ? 'approved' : existing.approvalStatus,
        locked: isOwnerAdmin ? false : existing.locked,
        isItAdmin: isOwnerAdmin ? true : existing.isItAdmin,
        googleAdminPermission: isOwnerAdmin
          ? true
          : existing.googleAdminPermission,
      };
      void updateCollectionDoc(
        'members',
        existing.id,
        {
          googleEmail: upgraded.googleEmail,
          ...(upgraded.photoUrl ? { photoUrl: upgraded.photoUrl } : {}),
          role: upgraded.role,
          accessStatus: upgraded.accessStatus,
          approvalStatus: upgraded.approvalStatus,
          ...(upgraded.locked !== undefined ? { locked: upgraded.locked } : {}),
          ...(upgraded.isItAdmin !== undefined
            ? { isItAdmin: upgraded.isItAdmin }
            : {}),
          ...(upgraded.googleAdminPermission !== undefined
            ? { googleAdminPermission: upgraded.googleAdminPermission }
            : {}),
        },
        reportSyncError
      );
      logAuditEvent(
        {
          action: upgraded.isItAdmin
            ? 'GOOGLE_IT_ADMIN_SIGNIN'
            : 'GOOGLE_SIGNIN',
          module: 'Authentication',
          details: `Signed in via Google (${payload.email}).`,
        },
        upgraded
      );
      setCurrentUserId(upgraded.id);
      setShowPersonalPortal(false);
      return { ok: true };
    }

    if (isOwnerAdmin) {
      const code = getNextMemberCode(state.members);
      const adminRef = doc(collection(db, 'members'));
      const newAdmin: MemberRecord = {
        id: adminRef.id,
        memberCode: code,
        fullNameAm: 'ምስጋና ተስፋዬ',
        fullNameEn: payload.displayName || 'Misgana Tesfaye',
        email: payload.email,
        googleEmail: payload.email,
        phone: '+251911200005',
        role: 'auditor',
        accessStatus: 'active',
        approvalStatus: 'approved',
        googleAdminPermission: true,
        isItAdmin: true,
        residenceZone: 'aleta_wondo',
        residenceCityAm: 'አለታ ወንዶ',
        residenceCityEn: 'Aleta Wondo',
        joinedDate: new Date().toISOString().slice(0, 10),
        paidMonths: [],
        familyMembers: [],
        registeredBy: 'IT System Admin Provisioning',
        approvedBy: 'System Admin',
        photoUrl: payload.photoURL,
        qrToken: `EAW-ID:${code}:${adminRef.id}`,
      };
      void setCollectionDoc('members', newAdmin, reportSyncError);
      logAuditEvent(
        {
          action: 'GOOGLE_IT_ADMIN_SIGNIN',
          module: 'Authentication',
          details: `Provisioned and signed in Misgana Tesfaye (${payload.email}) as Auditor & IT System Admin.`,
        },
        newAdmin
      );
      setCurrentUserId(newAdmin.id);
      setShowPersonalPortal(false);
      return { ok: true };
    }

    const code = getNextMemberCode(state.members);
    const pendingRef = doc(collection(db, 'members'));
    const pendingUser: MemberRecord = {
      id: pendingRef.id,
      memberCode: code,
      fullNameAm: payload.displayName,
      fullNameEn: payload.displayName,
      email: payload.email,
      googleEmail: payload.email,
      phone: '+251900000000',
      role: 'member',
      accessStatus: 'pending',
      approvalStatus: 'pending_chairman',
      googleAdminPermission: false,
      residenceZone: 'aleta_wondo',
      residenceCityAm: 'አለታ ወንዶ',
      residenceCityEn: 'Aleta Wondo',
      joinedDate: new Date().toISOString().slice(0, 10),
      paidMonths: [],
      familyMembers: [],
      registeredBy: 'Google Sign-In Request',
      photoUrl: payload.photoURL,
      qrToken: `EAW-ID:${code}:${pendingRef.id}`,
      mustChangePassword: true,
      defaultTempPassword: DEFAULT_TEMP_PASSWORD,
    };
    processedGoogleEmailRef.current = emailLower;
    void setCollectionDoc('members', pendingUser, reportSyncError);
    return {
      ok: false,
      messageAm: `የGoogle መለያዎ (${payload.email}) በመጠባበቅ ላይ ተመዝግቧል። ዋና ሰብሳቢው ሲያጸድቁ እና የሲስተም አስተዳዳሪው (ምስጋና ተስፋዬ) ፈቃድ ሲሰጥዎ መግባት ይችላሉ።`,
      messageEn: `Your Google account (${payload.email}) has been queued for Chairman approval and IT System Admin (Misgana Tesfaye) access activation.`,
    };
  };

  useEffect(() => {
    if (!authReady || !firestoreReady || !authEmail || currentUserId) return;
    if (processedGoogleEmailRef.current === authEmail && !pendingGoogleAuth) {
      return;
    }

    const payload: GoogleAuthPayload = pendingGoogleAuth || {
      email: firebaseUser?.email || authEmail,
      displayName: firebaseUser?.displayName || authEmail.split('@')[0],
      photoURL: firebaseUser?.photoURL || undefined,
    };
    processedGoogleEmailRef.current = authEmail;
    setPendingGoogleAuth(null);

    const res = handleGoogleSignIn(payload);
    if (!res.ok && !res.pendingSync) {
      setGoogleAuthNotice(
        getText(lang, res.messageAm || '', res.messageEn || '')
      );
    } else if (res.ok) {
      setGoogleAuthNotice(null);
    }
  }, [
    authReady,
    firestoreReady,
    authEmail,
    currentUserId,
    pendingGoogleAuth,
    firebaseUser,
  ]);

  const handleSignOut = async () => {
    processedGoogleEmailRef.current = null;
    setPendingGoogleAuth(null);
    setGoogleAuthNotice(null);
    setCurrentUserId(null);
    setFirebaseUser(null);
    setAuthEmail(null);
    setState(EMPTY_EDIR_STATE);
    setFirestoreReady(false);
    setFirestoreError(null);
    setFirebaseStatus({ connected: false });
    setForcePasswordChange(false);
    setShowChangePassword(false);
    setShowPersonalPortal(false);
    setMemberPortalTab('status_id');
    setMobileMenuOpen(false);
    try {
      await signOut(auth);
    } catch {
      // Ignore if already signed out
    }
  };

  // ============================================================================
  // HANDLERS (Real-time Firestore CRUD + Immutable Audit Log)
  // ============================================================================
  const handleUpdatePassword = (newPasswordHash: string) => {
    if (!currentUser) return;
    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    void updateDoc(doc(db, 'members', currentUser.id), {
      passwordHash: newPasswordHash,
      mustChangePassword: false,
      defaultTempPassword: deleteField(),
      lastPasswordResetAt: nowStamp,
    }).catch((err) => {
      reportSyncError(
        logFirestoreError(err, OperationType.UPDATE, `members/${currentUser.id}`)
      );
    });
    logAuditEvent({
      action: 'USER_PASSWORD_CHANGED',
      module: 'Authentication',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) set a new personal password in-app at ${nowStamp}.`,
    });
    setForcePasswordChange(false);
    setShowChangePassword(false);
  };

  const handleSubmitReceipt = (
    payload: Omit<PaymentReceipt, 'id' | 'status' | 'submittedAt'>
  ): { ok: boolean; errorAm?: string; errorEn?: string } => {
    const attachments = payload.attachments || [];

    const expectedPayeeName =
      state.billingConfig?.cbeAccountName || 'Aleta Wondo Youth Mutual Aid Edir';
    const expectedCbeAccount =
      state.billingConfig?.cbeAccountNumber || '1000772333898';
    const expectedCoopAccount =
      state.billingConfig?.coopAccountNumber || '1062700129895';

    // Strictly reject receipts where Paid To is not verified as the Edir bank account
    const paidToTargets =
      attachments.length > 0
        ? attachments
        : [
            {
              fileHash: payload.fileHash,
              referenceNumber: payload.referenceNumber,
              extractedTransactionId: payload.extractedTransactionId,
              extractedReferenceNumber: payload.extractedReferenceNumber,
              extractedPayerName: payload.extractedPayerName,
              extractedPayeeName: payload.extractedPayeeName,
              extractedPayeeAccount: payload.extractedPayeeAccount,
              paymentDate: payload.paymentDate,
              extractedPaymentDate: payload.extractedPaymentDate,
              receiptTotalAmount: payload.receiptTotalAmount ?? payload.extractedAmount,
            },
          ];

    for (const att of paidToTargets) {
      const paidToVer = verifyReceiptAttachment({
        attachment: att,
        memberNameAm: payload.memberNameAm,
        memberNameEn: payload.memberNameEn,
        expectedPayeeName,
        expectedCbeAccount,
        expectedCoopAccount,
      });
      if (paidToVer.paidToStatus === 'mismatch') {
        return {
          ok: false,
          errorAm:
            'ተከፋይ (Paid To) የዕድሩ የባንክ ሂሳብ ስላልሆነ ደረሰኙ ውድቅ ተደርጓል — የገንዘብ መጠን ብቻ ስለተመሳሰለ ትራንዛክሽኑ ማለፍ አይችልም።',
          errorEn:
            'Receipt rejected: Paid To is NOT the Edir bank account. Matching the amount alone cannot let this transaction pass.',
        };
      }
      if (paidToVer.paidToStatus !== 'matched') {
        return {
          ok: false,
          errorAm:
            'ተከፋይ (Paid To) በዕድሩ የባንክ ሂሳብ መግባቱ አልተረጋገጠም — የገንዘብ መጠን ብቻ ስለተመሳሰለ ትራንዛክሽኑ ማለፍ አይችልም።',
          errorEn:
            'Receipt blocked: Paid To has not been verified as the Edir bank account. Matching the amount alone cannot let this transaction pass.',
        };
      }
    }

    // Validate bank commission difference rule on submitted attachments vs Edir payment amount
    if (attachments.length > 0) {
      const commissionCheck = validateReceiptsCommissionRule(
        attachments.map((att) => ({
          receiptTotalAmount: att.receiptTotalAmount,
          transferredAmount: att.transferredAmount,
          bankCommission: att.bankCommission,
        })),
        payload.amount
      );
      if (!commissionCheck.ok) {
        return {
          ok: false,
          errorAm: commissionCheck.errorAm,
          errorEn: commissionCheck.errorEn,
        };
      }
    }

    // Check intra-submission duplicates across multiple attached receipts
    const seenHashes = new Set<string>();
    const seenTxs = new Set<string>();
    for (const att of attachments) {
      if (att.fileHash) {
        if (seenHashes.has(att.fileHash)) {
          return {
            ok: false,
            errorAm: 'ተመሳሳይ የክፍያ ደረሰኝ ፋይል በአንድ ክፍያ ውስጥ ሁለት ጊዜ ተያይዟል።',
            errorEn: 'Duplicate receipt file attached twice in the same submission.',
          };
        }
        seenHashes.add(att.fileHash);
      }
      const normTx = normalizeTransactionId(att.referenceNumber || att.extractedTransactionId || '');
      if (normTx.length >= 3) {
        if (seenTxs.has(normTx)) {
          return {
            ok: false,
            errorAm: `ተመሳሳይ ትራንዛክሽን ID (${att.referenceNumber}) በአንድ ክፍያ ውስጥ ሁለት ጊዜ ተያይዟል።`,
            errorEn: `Duplicate Transaction ID (${att.referenceNumber}) attached twice in the same submission.`,
          };
        }
        seenTxs.add(normTx);
      }
    }

    // Check against all existing receipts (including all sub-attachments on existing receipts)
    const candidatesToCheck =
      attachments.length > 0
        ? attachments.map((att) => ({
            fileHash: att.fileHash,
            transactionId: att.referenceNumber,
            extractedTransactionId: att.extractedTransactionId,
            extractedReferenceNumber: att.extractedReferenceNumber,
            payerName: att.extractedPayerName || payload.extractedPayerName,
            payeeName: att.extractedPayeeName || payload.extractedPayeeName,
            paymentDate: att.extractedPaymentDate || att.paymentDate || payload.paymentDate,
            amount: att.receiptTotalAmount ?? att.transferredAmount ?? payload.amount,
          }))
        : [
            {
              fileHash: payload.fileHash,
              transactionId: payload.referenceNumber,
              extractedTransactionId: payload.extractedTransactionId,
              extractedReferenceNumber: payload.extractedReferenceNumber,
              payerName: payload.extractedPayerName,
              payeeName: payload.extractedPayeeName,
              paymentDate: payload.extractedPaymentDate || payload.paymentDate,
              amount: payload.extractedAmount ?? payload.amount,
            },
          ];

    for (const cand of candidatesToCheck) {
      const dup = findDuplicateReceipt(state.paymentReceipts, cand);
      if (dup.isDuplicate) {
        return dup.reason === 'file_hash'
          ? {
              ok: false,
              errorAm:
                'ተመሳሳይ የክፍያ ደረሰኝ ፋይል ቀደም ብሎ ተልኳል። አንድን ደረሰኝ ሁለት ጊዜ መላክ አይቻልም።',
              errorEn:
                'Duplicate receipt detected: this exact receipt file was already submitted.',
            }
          : dup.reason === 'receipt_fingerprint'
          ? {
              ok: false,
              errorAm:
                'ተመሳሳይ የደረሰኝ መረጃ (ከፋይ፣ ተከፋይ፣ ቀን እና መጠን) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።',
              errorEn:
                'Duplicate receipt detected (matching payer, payee, payment date, and amount already submitted).',
            }
          : {
              ok: false,
              errorAm: `ይህ ትራንዛክሽን ID (${dup.matchedValue || cand.transactionId || payload.referenceNumber}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
              errorEn: `Duplicate Transaction ID (${dup.matchedValue || cand.transactionId || payload.referenceNumber}): this receipt reference has already been submitted.`,
            };
      }
    }

    const newRecPayload: Omit<PaymentReceipt, 'id'> = {
      ...payload,
      status: 'pending',
      submittedAt: new Date().toISOString().slice(0, 10),
    };
    void addCollectionDoc('paymentReceipts', newRecPayload, reportSyncError);
    logAuditEvent({
      action: 'RECEIPT_SUBMITTED',
      module: 'Finance',
      details: `${payload.memberCode} submitted ${payload.amount} ETB (${attachments.length || 1} receipt(s), Receipt Total: ${payload.receiptTotalAmount ?? payload.amount} ETB, Bank Commission: ${payload.bankCommissionAmount ?? 0} ETB) via ${payload.channel} (${payload.referenceNumber}).`,
    });
    return { ok: true };
  };

  const handleSubmitEmergency = (
    payload: Omit<EmergencyAlert, 'id' | 'status' | 'createdAt'>
  ) => {
    const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const newAlertPayload: Omit<EmergencyAlert, 'id'> = {
      ...payload,
      status: 'active',
      createdAt: nowStamp,
    };
    const notif: EdirNotification = {
      id: `notif-emg-${Date.now()}`,
      recipientMemberId: 'all_committee',
      category: 'emergency',
      priority: 'urgent',
      titleAm: `አስቸኳይ ማሳወቂያ፡ ${payload.memberNameAm}`,
      titleEn: `Urgent Alert: ${payload.memberNameEn}`,
      bodyAm: `${payload.relationAffected} · ${payload.location} — ${payload.message}`,
      bodyEn: `${payload.relationAffected} · ${payload.location} — ${payload.message}`,
      createdAt: nowStamp,
      createdBy: payload.memberNameEn,
      readByMemberIds: [],
      actionTab: 'records_alerts',
    };
    void addCollectionDoc('emergencies', newAlertPayload, reportSyncError);
    dispatchInAppAndPushNotification(notif);
    logAuditEvent({
      action: 'EMERGENCY_ALERT_SENT',
      module: 'Emergency Notification',
      details: `${payload.memberNameEn} (${payload.memberCode}) reported ${payload.emergencyType}: ${payload.relationAffected}.`,
    });
  };

  const handleSubmitRequest = (
    payload: Omit<EdirRequest, 'id' | 'status' | 'createdAt'>
  ) => {
    const newReqPayload: Omit<EdirRequest, 'id'> = {
      ...payload,
      status: 'submitted',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    void addCollectionDoc('requests', newReqPayload, reportSyncError);
    logAuditEvent({
      action: 'REQUEST_SUBMITTED',
      module: 'Operations & Property',
      details: `${payload.memberNameEn} submitted ${payload.requestType} request: ${payload.subjectEn}.`,
    });
  };

  const handleUpdateFamily = (
    memberId: string,
    familyMembers: FamilyMember[]
  ) => {
    void updateCollectionDoc(
      'members',
      memberId,
      { familyMembers },
      reportSyncError
    );
    logAuditEvent({
      action: 'FAMILY_REGISTRY_UPDATED',
      module: 'Members & Family',
      details: `Updated family registry (${familyMembers.length} dependents) for ${memberId}.`,
    });
  };

  const handleUpdatePhoto = (memberId: string, photoUrl: string) => {
    void updateCollectionDoc(
      'members',
      memberId,
      { photoUrl },
      reportSyncError
    );
    logAuditEvent({
      action: 'MEMBER_PHOTO_UPDATED',
      module: 'Digital ID',
      details: `Updated Digital ID photo for ${memberId}.`,
    });
  };

  const handleScanAttendance = (scannedValue: string) => {
    const activeMeeting = state.meetings.find((m) => m.status === 'active');
    if (!activeMeeting) {
      return {
        ok: false,
        messageAm: 'በአሁኑ ጊዜ የተከፈተ ስብሰባ የለም።',
        messageEn: 'No active meeting session found.',
      };
    }

    let targetMember: MemberRecord | undefined;
    if (scannedValue.startsWith('EAW-MEETING:')) {
      if (!currentUser) {
        return {
          ok: false,
          messageAm: 'አባል አልተለየም።',
          messageEn: 'No active user session.',
        };
      }
      targetMember = currentUser;
    } else if (scannedValue.startsWith('EAW-ID:')) {
      const parts = scannedValue.split(':');
      targetMember = state.members.find(
        (m) => m.qrToken === scannedValue || m.memberCode === parts[1]
      );
    } else {
      targetMember = state.members.find(
        (m) => m.memberCode.toLowerCase() === scannedValue.trim().toLowerCase()
      );
    }

    if (!targetMember) {
      return {
        ok: false,
        messageAm:
          'ያልታወቀ የQR ኮድ ነው። እባክዎ ትክክለኛ የስብሰባ ወይም የመታወቂያ QR ይጠቀሙ።',
        messageEn: 'Unrecognized QR token. Scan a valid Meeting or Digital ID QR.',
      };
    }

    if (targetMember.residenceZone === 'outside') {
      return {
        ok: true,
        messageAm: `${targetMember.fullNameAm} ከአለታ ወንዶ ውጪ ነዋሪ ስለሆኑ ከአካላዊ ስብሰባ ቆጠራ በራስ-ሰር ነፃ (Exempt) ናቸው።`,
        messageEn: `${targetMember.fullNameEn} resides outside Aleta Wondo and is automatically exempt from physical attendance.`,
      };
    }

    const attId = `att-${activeMeeting.id}-${targetMember.id}`;
    const record: AttendanceRecord = {
      id: attId,
      meetingId: activeMeeting.id,
      memberId: targetMember.id,
      memberCode: targetMember.memberCode,
      memberNameAm: targetMember.fullNameAm,
      memberNameEn: targetMember.fullNameEn,
      residenceZone: targetMember.residenceZone,
      status: 'present',
      method: 'qr_scan',
      checkedInAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
      checkedInBy: currentUser?.fullNameEn || 'QR Scanner',
    };
    void setCollectionDoc('attendance', record, reportSyncError);
    logAuditEvent({
      action: 'QR_ATTENDANCE_CHECKIN',
      module: 'Meetings',
      details: `QR check-in recorded for ${targetMember.fullNameEn} (${targetMember.memberCode}).`,
    });

    return {
      ok: true,
      messageAm: `${targetMember.fullNameAm} (${targetMember.memberCode}) በስብሰባው ላይ መገኘታቸው በQR ተመዝግቧል!`,
      messageEn: `Attendance verified via QR for ${targetMember.fullNameEn} (${targetMember.memberCode})!`,
    };
  };

  const handleIssueDirective = (
    d: Omit<CommitteeDirective, 'id' | 'issuedAt' | 'status'>
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const newDirPayload: Omit<CommitteeDirective, 'id'> = {
      ...d,
      issuedAt: today,
      status: 'open',
    };
    const notif: EdirNotification = {
      id: `notif-dir-${Date.now()}`,
      recipientMemberId: d.targetRole,
      category: 'directive',
      priority: 'normal',
      titleAm: `የሰብሳቢ መመሪያ፡ ${d.titleAm}`,
      titleEn: `Chairman Directive: ${d.titleEn}`,
      bodyAm: d.instructionAm,
      bodyEn: d.instructionEn,
      createdAt: today,
      createdBy: d.issuedBy,
      actorRole: currentUser?.role,
      readByMemberIds: [],
    };
    void addCollectionDoc('directives', newDirPayload, reportSyncError);
    dispatchInAppAndPushNotification(notif);
    logAuditEvent({
      action: 'DIRECTIVE_ISSUED',
      module: 'Executive Console',
      details: `Chairman issued directive: ${d.titleEn}`,
    });
  };

  const handleApproveMember = (
    memberId: string,
    decision: 'approved' | 'rejected'
  ) => {
    void updateCollectionDoc(
      'members',
      memberId,
      {
        approvalStatus: decision,
        approvedBy: currentUser?.fullNameEn || '',
      },
      reportSyncError
    );
    logAuditEvent({
      action: decision === 'approved' ? 'MEMBER_APPROVED' : 'MEMBER_REJECTED',
      module: 'Members & Approvals',
      details: `Chairman ${decision} member application ${memberId}.`,
    });
  };

  const handleRegisterMember = (
    payload: Omit<
      MemberRecord,
      | 'id'
      | 'memberCode'
      | 'joinedDate'
      | 'paidMonths'
      | 'qrToken'
      | 'registeredBy'
      | 'accessStatus'
      | 'approvalStatus'
    >
  ): MemberRecord => {
    const code = getNextMemberCode(state.members);
    const tempPwd = payload.defaultTempPassword || DEFAULT_TEMP_PASSWORD;
    const joinedDate = new Date().toISOString().slice(0, 10);
    const registeredBy = currentUser?.fullNameEn || 'Zenaye Tesema (Secretary)';

    const basePayload: Omit<MemberRecord, 'id' | 'qrToken'> & {
      qrToken?: string;
    } = {
      ...payload,
      memberCode: code,
      joinedDate,
      paidMonths: [],
      registeredBy,
      accessStatus: 'pending',
      approvalStatus: 'pending_chairman',
      mustChangePassword: true,
      defaultTempPassword: tempPwd,
    };

    void (async () => {
      try {
        const digest = await hashPassword(tempPwd);
        const docRef = await addDoc(
          collection(db, 'members'),
          stripUndefinedDeep({ ...basePayload, passwordHash: digest })
        );
        await updateDoc(docRef, {
          id: docRef.id,
          qrToken: `EAW-ID:${code}:${docRef.id}`,
        });
      } catch (err) {
        reportSyncError(logFirestoreError(err, OperationType.CREATE, 'members'));
      }
    })();

    logAuditEvent({
      action: 'MEMBER_REGISTERED',
      module: 'Members & Registration',
      details: `Registered ${payload.fullNameEn} (${code}, ${payload.residenceCityEn}) with silent default temp password.`,
    });

    return {
      ...basePayload,
      id: `pending-${code}`,
      qrToken: `EAW-ID:${code}`,
    };
  };

  const handleImportLegacyMembers = (
    rows: {
      fullNameAm: string;
      fullNameEn: string;
      phone: string;
      email: string;
      residenceZone: ResidenceZone;
      residenceCityAm: string;
      residenceCityEn: string;
    }[]
  ): MemberRecord[] => {
    const maxNum = state.members.reduce((max, m) => {
      const match = m.memberCode?.match(/EAW-(\d+)/i);
      const n = match ? parseInt(match[1], 10) : 0;
      return Math.max(max, n);
    }, 0);
    const today = new Date().toISOString().slice(0, 10);
    const registeredBy = currentUser?.fullNameEn || 'Zenaye Tesema (Secretary)';

    const created: MemberRecord[] = rows.map((row, idx) => {
      const code = `EAW-${String(maxNum + 1 + idx).padStart(3, '0')}`;
      const memberRef = doc(collection(db, 'members'));
      return {
        ...row,
        id: memberRef.id,
        memberCode: code,
        role: 'member',
        joinedDate: today,
        qrToken: `EAW-ID:${code}:${memberRef.id}`,
        paidMonths: [],
        familyMembers: [],
        registeredBy,
        accessStatus: 'pending',
        approvalStatus: 'pending_chairman',
        mustChangePassword: true,
        defaultTempPassword: DEFAULT_TEMP_PASSWORD,
      };
    });

    void (async () => {
      try {
        const digest = await hashPassword(DEFAULT_TEMP_PASSWORD);
        const ops = created.map((m) => (b: ReturnType<typeof writeBatch>) =>
          b.set(
            doc(db, 'members', m.id),
            stripUndefinedDeep({ ...m, passwordHash: digest })
          )
        );
        await commitBatchOps(ops);
      } catch (err) {
        reportSyncError(logFirestoreError(err, OperationType.WRITE, 'members'));
      }
    })();

    logAuditEvent({
      action: 'LEGACY_CSV_IMPORT',
      module: 'Members & Registration',
      details: `Imported ${created.length} legacy members via CSV with silent temporary password.`,
    });
    return created;
  };

  const handleManageAccess = (
    memberId: string,
    accessStatus: MemberRecord['accessStatus'],
    role?: Role,
    tempPassword?: string
  ) => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    const target = state.members.find((m) => m.id === memberId);
    if (!target) return;
    const roleChanged = Boolean(role && role !== target.role);
    const auditAction = roleChanged
      ? 'USER_ROLE_CHANGED'
      : accessStatus === 'active'
      ? 'USER_ACCESS_GRANTED'
      : accessStatus === 'suspended'
      ? 'USER_ACCESS_SUSPENDED'
      : 'USER_ACCESS_UPDATED';

    const applyUpdate = (digest?: string) => {
      const nextRole = role ?? target.role;
      const patch: Record<string, unknown> = {
        accessStatus,
        role: nextRole,
        locked: accessStatus === 'active' ? false : Boolean(target.locked),
        isItAdmin: nextRole === 'auditor' ? true : Boolean(target.isItAdmin),
        ...(digest
          ? {
              passwordHash: digest,
              mustChangePassword: true,
              defaultTempPassword: tempPassword || DEFAULT_TEMP_PASSWORD,
            }
          : {}),
      };
      void updateCollectionDoc('members', memberId, patch, reportSyncError);
      logAuditEvent({
        action: auditAction,
        module: 'IT System Admin & Access',
        details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) updated ${
          target.fullNameEn
        } (${target.memberCode}): access=${accessStatus}${
          role ? `, role=${target.role}→${role}` : ''
        }${tempPassword ? ' (silent temp password assigned)' : ''} at ${new Date().toISOString()}.`,
      });
    };

    if (tempPassword) {
      hashPassword(tempPassword).then((digest) => applyUpdate(digest));
    } else {
      applyUpdate();
    }
  };

  const handleResetPasswordAndUnlock = (
    memberId: string,
    mode: 'reset' | 'unlock',
    tempPassword?: string
  ) => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    const target = state.members.find((m) => m.id === memberId);
    if (!target) return;
    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const effectivePwd = tempPassword || DEFAULT_TEMP_PASSWORD;

    const applyReset = (digest?: string) => {
      const patch: Record<string, unknown> = {
        locked: false,
        accessStatus:
          mode === 'unlock' && target.accessStatus === 'suspended'
            ? 'active'
            : target.accessStatus,
        ...(mode === 'reset'
          ? {
              ...(digest ? { passwordHash: digest } : {}),
              mustChangePassword: true,
              defaultTempPassword: effectivePwd,
              lastPasswordResetAt: nowStamp,
              lastPasswordResetBy: `${currentUser.fullNameEn} (${currentUser.memberCode})`,
            }
          : {}),
      };
      void updateCollectionDoc('members', memberId, patch, reportSyncError);
      logAuditEvent({
        action:
          mode === 'reset'
            ? 'SILENT_TEMP_PASSWORD_ASSIGNED'
            : 'ACCOUNT_UNLOCKED',
        module: 'IT System Admin & Security',
        details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) ${
          mode === 'reset'
            ? 'assigned silent temporary password & cleared lock (no email sent)'
            : 'unlocked account'
        } for ${target.fullNameEn} (${target.memberCode}) at ${nowStamp}.`,
      });
    };

    if (mode === 'reset') {
      hashPassword(effectivePwd).then((digest) => applyReset(digest));
    } else {
      applyReset();
    }
  };

  const handleAdvanceRequest = (
    reqId: string,
    nextStatus: EdirRequest['status'],
    note?: string
  ) => {
    const patch: Record<string, unknown> = {
      status: nextStatus,
      ...(nextStatus === 'vice_chairman_reviewed'
        ? {
            reviewedByVc: currentUser?.fullNameEn,
            ...(note ? { viceChairmanNote: note } : {}),
          }
        : {}),
      ...(nextStatus === 'chairman_approved'
        ? { approvedByChairman: currentUser?.fullNameEn }
        : {}),
    };
    void updateCollectionDoc('requests', reqId, patch, reportSyncError);
    logAuditEvent({
      action: 'REQUEST_STAGE_UPDATED',
      module: 'Operations & Property',
      details: `Request ${reqId} moved to ${nextStatus}.`,
    });
  };

  const handleAuthorizeDisbursement = (
    disId: string,
    decision: 'authorized_for_cashier' | 'rejected'
  ) => {
    if (
      currentUser?.role !== 'vice_chairman' &&
      currentUser?.role !== 'chairman'
    ) {
      return;
    }
    const actorLabel = `${currentUser.fullNameEn} (${ROLE_LABELS[currentUser.role].en})`;
    void updateCollectionDoc(
      'disbursements',
      disId,
      {
        status: decision,
        authorizedBy: actorLabel,
        authorizedAt: new Date().toISOString().slice(0, 10),
      },
      reportSyncError
    );
    logAuditEvent({
      action:
        decision === 'authorized_for_cashier'
          ? 'DISBURSEMENT_AUTHORIZED'
          : 'DISBURSEMENT_REJECTED',
      module: 'Finance',
      details: `${ROLE_LABELS[currentUser.role].en} ${currentUser.fullNameEn} ${decision} disbursement ${disId}.`,
    });
  };

  const handleCreateDisbursement = (
    payload: Omit<DisbursementRequest, 'id' | 'status' | 'createdAt'>
  ) => {
    const category = payload.category || 'benefit';
    const newDisPayload: Omit<DisbursementRequest, 'id'> = {
      ...payload,
      category,
      requestedBy: payload.requestedBy || currentUser?.fullNameEn,
      requestedByRole: payload.requestedByRole || currentUser?.role,
      status: 'pending_vice_chairman',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    void addCollectionDoc('disbursements', newDisPayload, reportSyncError);
    logAuditEvent({
      action: 'DISBURSEMENT_REQUESTED',
      module: 'Finance',
      details: `Created ${category} (${payload.benefitType}) request for ${payload.memberNameEn} (${payload.amount} ETB).`,
    });
  };

  const handleExecuteDisbursement = (disId: string, payoutRef: string) => {
    const target = state.disbursements.find((d) => d.id === disId);
    if (!target || target.status === 'paid') return;
    const today = new Date().toISOString().slice(0, 10);

    const batch = writeBatch(db);
    batch.update(doc(db, 'disbursements', disId), stripUndefinedDeep({
      status: 'paid',
      paidBy: currentUser?.fullNameEn,
      paidAt: today,
      payoutRef,
    }));

    if (target.category === 'asset_purchase') {
      const existingAsset =
        target.assetId && target.assetId !== 'new'
          ? state.assets.find((a) => a.id === target.assetId)
          : undefined;
      if (existingAsset) {
        const addQty = Math.max(0, target.assetQuantity || 0);
        const nextTotalQty = existingAsset.totalQuantity + addQty;
        const nextAvailQty = existingAsset.availableQuantity + addQty;
        const existingTotalValue =
          existingAsset.totalQuantity * existingAsset.unitValue;
        const nextUnitValue =
          nextTotalQty > 0
            ? (existingTotalValue + target.amount) / nextTotalQty
            : 0;
        batch.update(doc(db, 'assets', existingAsset.id), {
          totalQuantity: nextTotalQty,
          availableQuantity: nextAvailQty,
          unitValue: nextUnitValue,
        });
      } else {
        const qty = Math.max(1, target.assetQuantity || 1);
        const assetRef =
          target.assetId && target.assetId !== 'new'
            ? doc(db, 'assets', target.assetId)
            : doc(collection(db, 'assets'));
        const newAsset: EdirAsset = {
          id: assetRef.id,
          nameAm: target.assetNameAm || target.benefitType,
          nameEn: target.assetNameEn || target.benefitType,
          category: target.assetCategory || 'other',
          totalQuantity: qty,
          availableQuantity: qty,
          conditionSummaryAm: 'በወጪ ግዥ የተመዘገበ',
          conditionSummaryEn: 'Recorded via paid purchase expense',
          unitValue: target.amount / qty,
        };
        batch.set(assetRef, stripUndefinedDeep(newAsset));
      }
    }

    void batch.commit().catch((err) => {
      reportSyncError(
        logFirestoreError(err, OperationType.WRITE, `disbursements/${disId}`)
      );
    });

    logAuditEvent({
      action: 'DISBURSEMENT_PAID',
      module: 'Finance',
      details: `Cashier executed disbursement ${disId} (Ref: ${payoutRef}).`,
    });
  };

  const handleVerifyReceipt = (
    receiptId: string,
    decision: 'verified' | 'rejected',
    note?: string
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const isVc = currentUser?.role === 'vice_chairman';
    const target = state.paymentReceipts.find((r) => r.id === receiptId);
    if (!target) return;

    if (decision === 'verified') {
      const paidToAuth = evaluateReceiptPaidToAuthorization(target, state);
      if (!paidToAuth.canAuthorize) {
        reportSyncError(lang === 'am' ? paidToAuth.reasonAm : paidToAuth.reasonEn);
        return;
      }
    }

    const batch = writeBatch(db);
    batch.update(
      doc(db, 'paymentReceipts', receiptId),
      stripUndefinedDeep({
        status: decision,
        ...(note !== undefined ? { reviewerNote: note } : {}),
        reviewedBy: currentUser?.fullNameEn,
        reviewedAt: today,
        ...(isVc
          ? {
              authorizedByVc: currentUser?.fullNameEn,
              authorizedAtVc: today,
            }
          : {}),
      })
    );

    if (decision === 'verified' && target.status !== 'verified') {
      const effConfig = getEffectiveBillingConfig(state.billingConfig);
      const lineItems: PaymentLineItem[] =
        target.items && target.items.length > 0
          ? target.items
          : [
              {
                paymentType:
                  target.paymentType === 'combined'
                    ? 'monthly'
                    : target.paymentType,
                amount: Math.max(
                  0,
                  target.paymentType === 'monthly'
                    ? target.amount - (target.penaltyIncluded || 0)
                    : target.amount
                ),
                targetMonths: target.targetMonths,
                specialContributionId: target.specialContributionId,
              },
            ];

      const hasLedgerItems = lineItems.some(
        (it) =>
          it.paymentType === 'monthly' ||
          it.paymentType === 'founding' ||
          it.paymentType === 'tent' ||
          it.paymentType === 'chair'
      );

      if (hasLedgerItems) {
        const targetMember = state.members.find((m) => m.id === target.memberId);
        if (targetMember) {
          const ledger = getMemberContributionLedger(targetMember, effConfig);
          for (const item of lineItems) {
            const itemAmt = Math.max(0, Number(item.amount) || 0);
            if (itemAmt <= 0) continue;

            if (item.paymentType === 'founding') {
              ledger.foundingPaid =
                Math.round((ledger.foundingPaid + itemAmt) * 100) / 100;
            } else if (item.paymentType === 'tent') {
              ledger.tentPaid =
                Math.round((ledger.tentPaid + itemAmt) * 100) / 100;
            } else if (item.paymentType === 'chair') {
              ledger.chairPaid =
                Math.round((ledger.chairPaid + itemAmt) * 100) / 100;
            } else if (item.paymentType === 'monthly') {
              let principal = itemAmt;
              const targetMos = (
                item.targetMonths && item.targetMonths.length > 0
                  ? [...item.targetMonths]
                  : target.targetMonths && target.targetMonths.length > 0
                  ? [...target.targetMonths]
                  : [...effConfig.activeBillingMonths]
              ).sort(compareEcMonthKeys);

              for (let i = 0; i < targetMos.length && principal > 0; i++) {
                const mKey = targetMos[i];
                const rate = getMonthlyRateForEcMonth(mKey, effConfig);
                const curPaid = Math.max(
                  0,
                  Number(ledger.monthlyPayments[mKey]) || 0
                );
                const rem = Math.max(0, rate - curPaid);
                const creditAmt =
                  i === targetMos.length - 1
                    ? principal
                    : Math.min(rem > 0 ? rem : rate, principal);
                ledger.monthlyPayments[mKey] =
                  Math.round((curPaid + creditAmt) * 100) / 100;
                principal = Math.max(0, principal - creditAmt);
              }
            }
          }

          ledger.lastUpdatedAt = today;
          const updatedPaidMonths = derivePaidMonthsFromLedger(
            ledger,
            effConfig
          );
          batch.update(
            doc(db, 'members', targetMember.id),
            stripUndefinedDeep({
              contributions: ledger,
              paidMonths: updatedPaidMonths,
            })
          );
        }
      }

      const specialIds = Array.from(
        new Set([
          ...lineItems
            .filter(
              (it) => it.paymentType === 'special' && it.specialContributionId
            )
            .map((it) => it.specialContributionId as string),
          ...(target.specialContributionId
            ? [target.specialContributionId]
            : []),
        ])
      );

      for (const scId of specialIds) {
        const existingSc = state.specialContributions.find((s) => s.id === scId);
        if (existingSc) {
          batch.update(doc(db, 'specialContributions', scId), {
            paidMemberIds: arrayUnion(target.memberId),
          });
        }
      }
    }

    void batch.commit().catch((err) => {
      reportSyncError(
        logFirestoreError(err, OperationType.WRITE, `paymentReceipts/${receiptId}`)
      );
    });

    const receiptNotif: EdirNotification = {
      id: `notif-rec-${Date.now()}`,
      recipientMemberId: target.memberId,
      category: 'receipt_status',
      priority: decision === 'rejected' ? 'urgent' : 'normal',
      titleAm:
        decision === 'verified'
          ? `የክፍያ ደረሰኝ ተረጋግጧል (${formatETB(target.amount, 'am')})`
          : `የክፍያ ደረሰኝ ተመልሷል (${formatETB(target.amount, 'am')})`,
      titleEn:
        decision === 'verified'
          ? `Payment Receipt Verified (${formatETB(target.amount, 'en')})`
          : `Payment Receipt Rejected (${formatETB(target.amount, 'en')})`,
      bodyAm:
        decision === 'verified'
          ? `በ ${target.channel} (Ref: ${target.referenceNumber}) የላኩት ክፍያ በመዝገብዎ ላይ ተካቷል።`
          : `በ ${target.channel} (Ref: ${target.referenceNumber}) የላኩት ደረሰኝ አልጸደቀም።${note ? ` ምክንያት: ${note}` : ''}`,
      bodyEn:
        decision === 'verified'
          ? `Your ${target.channel} receipt (Ref: ${target.referenceNumber}) has been verified and credited to your ledger.`
          : `Your ${target.channel} receipt (Ref: ${target.referenceNumber}) was rejected.${note ? ` Note: ${note}` : ''}`,
      createdAt: today,
      createdBy: currentUser?.fullNameEn || 'Cashier',
      actorRole: currentUser?.role,
      readByMemberIds: [],
      actionTab: 'pay_receipt',
    };
    dispatchInAppAndPushNotification(receiptNotif);

    logAuditEvent({
      action:
        decision === 'verified'
          ? isVc
            ? 'RECEIPT_AUTHORIZED_TO_STATEMENT'
            : 'RECEIPT_VERIFIED_TO_STATEMENT'
          : 'RECEIPT_REJECTED',
      module: 'Finance',
      details: `${isVc ? 'Vice Chairman' : 'Cashier'} ${decision} receipt ${receiptId} (${target.memberCode}, Credited: ${target.amount} ETB, Receipt Total: ${target.receiptTotalAmount ?? target.amount} ETB, Bank Commission: ${target.bankCommissionAmount ?? 0} ETB, Ref: ${target.referenceNumber}).`,
    });
  };

  const handleUpdateReceiptExtraction = (
    receiptId: string,
    updatedAttachments: ReceiptAttachmentItem[]
  ) => {
    const target = state.paymentReceipts.find((r) => r.id === receiptId);
    if (!target || updatedAttachments.length === 0) return;
    const primary = updatedAttachments[0];
    const joinedRefs = updatedAttachments
      .map((a) => a.referenceNumber || a.extractedTransactionId || '')
      .filter(Boolean)
      .join(' / ');
    const commCheck = validateReceiptsCommissionRule(
      updatedAttachments.map((a) => ({
        receiptTotalAmount: a.receiptTotalAmount,
        transferredAmount: a.transferredAmount,
        bankCommission: a.bankCommission,
      })),
      target.amount
    );

    void updateCollectionDoc(
      'paymentReceipts',
      receiptId,
      {
        attachments: updatedAttachments,
        channel: primary.channel || target.channel,
        referenceNumber: joinedRefs || target.referenceNumber,
        paymentDate: primary.extractedPaymentDate || primary.paymentDate || target.paymentDate,
        extractedTransactionId: primary.extractedTransactionId || target.extractedTransactionId,
        extractedReferenceNumber: primary.extractedReferenceNumber || target.extractedReferenceNumber,
        extractedPayerName: primary.extractedPayerName || target.extractedPayerName,
        extractedPayeeName: primary.extractedPayeeName || target.extractedPayeeName,
        extractedPayeeAccount: primary.extractedPayeeAccount || target.extractedPayeeAccount,
        extractedPaymentDate: primary.extractedPaymentDate || target.extractedPaymentDate,
        ...(commCheck.receiptTotal > 0
          ? {
              receiptTotalAmount: commCheck.receiptTotal,
              extractedAmount: commCheck.receiptTotal,
              bankCommissionAmount: commCheck.effectiveCommission,
            }
          : {}),
      },
      reportSyncError
    );
  };

  const handleCreateSpecialContribution = (
    payload: Omit<SpecialContribution, 'id' | 'createdAt' | 'paidMemberIds'>
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const newScPayload: Omit<SpecialContribution, 'id'> = {
      ...payload,
      createdAt: today,
      paidMemberIds: [],
    };
    const notif: EdirNotification = {
      id: `notif-spec-${Date.now()}`,
      recipientMemberId: 'all_members',
      category: 'payment_reminder',
      priority: 'normal',
      titleAm: `አዲስ ልዩ መዋጮ፡ ${payload.titleAm} (${formatETB(payload.amount, 'am')})`,
      titleEn: `New Special Contribution: ${payload.titleEn} (${formatETB(payload.amount, 'en')})`,
      bodyAm: `የመክፈያ ቀነ-ገደብ፡ ${payload.dueDate}። ክፍያዎን በCBE ወይም Coop አስገብተው ደረሰኝ ይላኩ።`,
      bodyEn: `Due date: ${payload.dueDate}. Upload your receipt after paying via CBE or Coop.`,
      createdAt: today,
      createdBy: payload.createdBy,
      actorRole: currentUser?.role,
      readByMemberIds: [],
      actionTab: 'pay_receipt',
    };
    void addCollectionDoc('specialContributions', newScPayload, reportSyncError);
    dispatchInAppAndPushNotification(notif);
    logAuditEvent({
      action: 'SPECIAL_CONTRIBUTION_CREATED',
      module: 'Finance',
      details: `Published ${payload.category} contribution: ${payload.titleEn} (${payload.amount} ETB).`,
    });
  };

  const handleSaveReconciliation = (
    payload: Omit<BankReconciliation, 'id' | 'createdAt'>
  ) => {
    const newReconPayload: Omit<BankReconciliation, 'id'> = {
      ...payload,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    void addCollectionDoc('reconciliations', newReconPayload, reportSyncError);
    logAuditEvent({
      action: 'BANK_RECONCILIATION_LOGGED',
      module: 'Finance',
      details: `Bank=${payload.bankStatementBalance} ETB vs System=${payload.systemCalculatedBalance} ETB (Variance: ${payload.variance} ETB).`,
    });
  };

  const handleAssetAction = (
    assetId: string,
    action: 'issued' | 'returned',
    payload: {
      memberId: string;
      quantity: number;
      expectedReturnDate?: string;
      condition?: 'good' | 'damaged';
      notes: string;
      requestId?: string;
    }
  ) => {
    const asset = state.assets.find((a) => a.id === assetId);
    const member = state.members.find((m) => m.id === payload.memberId);
    if (!asset || !member) return;

    const newLogPayload: Omit<AssetMovementLog, 'id'> = {
      assetId,
      assetNameAm: asset.nameAm,
      assetNameEn: asset.nameEn,
      requestId: payload.requestId,
      memberId: member.id,
      memberNameAm: member.fullNameAm,
      memberNameEn: member.fullNameEn,
      quantity: payload.quantity,
      action,
      date: new Date().toISOString().slice(0, 10),
      expectedReturnDate: payload.expectedReturnDate,
      condition: payload.condition,
      notes: payload.notes,
      recordedBy: currentUser?.fullNameEn || 'Committee',
    };

    const nextAvail =
      action === 'issued'
        ? Math.max(0, asset.availableQuantity - payload.quantity)
        : Math.min(asset.totalQuantity, asset.availableQuantity + payload.quantity);

    void addCollectionDoc('assetLogs', newLogPayload, reportSyncError);
    void updateCollectionDoc(
      'assets',
      assetId,
      { availableQuantity: nextAvail },
      reportSyncError
    );
    if (payload.requestId) {
      void updateCollectionDoc(
        'requests',
        payload.requestId,
        { status: action === 'issued' ? 'issued' : 'returned' },
        reportSyncError
      );
    }

    logAuditEvent({
      action: action === 'issued' ? 'ASSET_ISSUED' : 'ASSET_RETURNED',
      module: 'Operations & Property',
      details: `${action.toUpperCase()} ${payload.quantity} × ${asset.nameEn} (${member.fullNameEn}).`,
    });
  };

  const handleAddAsset = (payload: Omit<EdirAsset, 'id'>) => {
    void addCollectionDoc('assets', payload, reportSyncError);
    logAuditEvent({
      action: 'ASSET_ADDED',
      module: 'Operations & Property',
      details: `Added ${payload.totalQuantity} × ${payload.nameEn}.`,
    });
  };

  const handleCreateMeeting = (
    payload: Omit<MeetingSession, 'id' | 'qrCodeValue' | 'createdAt' | 'status'>
  ) => {
    if (!currentUser || currentUser.role !== 'chairman') return;
    const today = new Date().toISOString().slice(0, 10);
    const newMtgRef = doc(collection(db, 'meetings'));
    const newMtg: MeetingSession = {
      ...payload,
      id: newMtgRef.id,
      status: 'active',
      qrCodeValue: `EAW-MEETING:${newMtgRef.id}:${payload.date}`,
      createdAt: today,
    };

    const batch = writeBatch(db);
    for (const m of state.meetings) {
      if (m.status === 'active') {
        batch.update(doc(db, 'meetings', m.id), { status: 'closed' });
      }
    }
    batch.set(newMtgRef, stripUndefinedDeep(newMtg));
    void batch.commit().catch((err) => {
      reportSyncError(logFirestoreError(err, OperationType.WRITE, 'meetings'));
    });

    const notif: EdirNotification = {
      id: `notif-mtg-${Date.now()}`,
      recipientMemberId: 'all_members',
      category: 'meeting',
      priority: 'urgent',
      titleAm: `የስብሰባ ጥሪ፡ ${payload.titleAm}`,
      titleEn: `Meeting Call: ${payload.titleEn}`,
      bodyAm: `${payload.date} · ${payload.time} · ቦታ፡ ${payload.venueAm}`,
      bodyEn: `${payload.date} · ${payload.time} · Venue: ${payload.venueEn}`,
      createdAt: today,
      createdBy: payload.createdBy,
      actorRole: currentUser.role,
      readByMemberIds: [],
      actionTab: 'status_id',
    };
    dispatchInAppAndPushNotification(notif);
    logAuditEvent({
      action: 'MEETING_INITIATED',
      module: 'Operations & Meetings',
      details: `Initiated meeting "${payload.titleEn}" on ${payload.date}.`,
    });
  };

  const handleCloseMeeting = (meetingId: string) => {
    if (!currentUser || currentUser.role !== 'chairman') return;
    void updateCollectionDoc(
      'meetings',
      meetingId,
      { status: 'closed' },
      reportSyncError
    );
    logAuditEvent({
      action: 'MEETING_CLOSED',
      module: 'Operations & Meetings',
      details: `Closed meeting ${meetingId}.`,
    });
  };

  const handleMarkAttendance = (
    meetingId: string,
    memberId: string,
    status: 'present' | 'absent'
  ) => {
    const m = state.members.find((x) => x.id === memberId);
    if (!m || m.residenceZone === 'outside') return;
    const attId = `att-${meetingId}-${memberId}`;
    const rec: AttendanceRecord = {
      id: attId,
      meetingId,
      memberId: m.id,
      memberCode: m.memberCode,
      memberNameAm: m.fullNameAm,
      memberNameEn: m.fullNameEn,
      residenceZone: m.residenceZone,
      status,
      method: 'manual',
      checkedInAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
      checkedInBy: currentUser?.fullNameEn,
    };
    void setCollectionDoc('attendance', rec, reportSyncError);
    logAuditEvent({
      action: 'ATTENDANCE_MARKED',
      module: 'Operations & Meetings',
      details: `Marked ${m.fullNameEn} as ${status} for meeting ${meetingId}.`,
    });
  };

  const handlePublishAnnouncement = (
    payload: Omit<Announcement, 'id' | 'createdAt'>
  ) => {
    if (!currentUser) return;
    if (payload.category === 'meeting' && currentUser.role !== 'chairman') return;
    const today = new Date().toISOString().slice(0, 10);
    const newAnnPayload: Omit<Announcement, 'id'> = {
      ...payload,
      createdAt: today,
    };
    const notif: EdirNotification = {
      id: `notif-ann-${Date.now()}`,
      recipientMemberId: 'all_members',
      category: 'announcement',
      priority: payload.priority,
      titleAm: payload.titleAm,
      titleEn: payload.titleEn,
      bodyAm: payload.bodyAm,
      bodyEn: payload.bodyEn,
      createdAt: today,
      createdBy: payload.authorName,
      actorRole: payload.authorRole,
      readByMemberIds: [],
      actionTab: 'records_alerts',
    };
    void addCollectionDoc('announcements', newAnnPayload, reportSyncError);
    dispatchInAppAndPushNotification(notif);
    logAuditEvent({
      action: 'ANNOUNCEMENT_PUBLISHED',
      module: 'Info & Communications',
      details: `Published ${payload.priority} ${payload.category} announcement: ${payload.titleEn}.`,
    });
  };

  const handleSendPaymentReminder = (target: 'all_overdue' | string): number => {
    if (!currentUser) return 0;
    const allowed =
      currentUser.role === 'cashier' ||
      currentUser.role === 'chairman' ||
      isItSystemAdmin(currentUser);
    if (!allowed) return 0;

    const today = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const candidates = state.members.filter((m) => {
      if (m.approvalStatus !== 'approved') return false;
      if (target !== 'all_overdue') return m.id === target;
      const fin = computeMemberFinancials(m, state);
      return (
        fin.penalizedMonths.length > 0 ||
        fin.currentMonthUnpaid ||
        fin.breakdown.monthlyAll.remaining > 0
      );
    });

    if (candidates.length === 0) return 0;

    const batchNotifs: EdirNotification[] = candidates.map((m, idx) => {
      const fin = computeMemberFinancials(m, state);
      const hasPenalty = fin.autoPenaltyDue > 0;
      const monthNamesAm = fin.penalizedMonths
        .map((mk) => formatMonthLabel(mk, 'am'))
        .join('፣ ');
      const monthNamesEn = fin.penalizedMonths
        .map((mk) => formatMonthLabel(mk, 'en'))
        .join(', ');

      return {
        id: `notif-rem-${Date.now()}-${idx}`,
        recipientMemberId: m.id,
        category: hasPenalty ? 'penalty_alert' : 'payment_reminder',
        priority: hasPenalty ? 'urgent' : 'normal',
        titleAm: hasPenalty
          ? `የውዝፍ እና ቅጣት ማሳወቂያ (${formatETB(fin.autoPenaltyDue, 'am')} ቅጣት)`
          : `ወርሃዊ የመዋጮ ማስታወሻ (${formatETB(fin.totalDue, 'am')})`,
        titleEn: hasPenalty
          ? `Overdue Dues & Penalty Alert (${formatETB(fin.autoPenaltyDue, 'en')})`
          : `Monthly Payment Reminder (${formatETB(fin.totalDue, 'en')})`,
        bodyAm: hasPenalty
          ? `ውድ ${m.fullNameAm}፡ ከመስከረም 2019 ጀምሮ ያልተከፈሉ ወራት (${monthNamesAm}) በመኖራቸው ${formatETB(fin.autoPenaltyDue, 'am')} ቅጣት ተሰልቷል። እባክዎ ጠቅላላ ቀሪ ${formatETB(fin.totalDue, 'am')} በCBE/Coop ይክፈሉ (ምንም ኢሜይል አልተላከም)።`
          : `ውድ ${m.fullNameAm}፡ ቀሪ የመዋጮ ሂሳብዎ ${formatETB(fin.totalDue, 'am')} ነው። ወርሃዊ መዋጮዎን በወቅቱ በመክፈል ከቅጣት ይዳኑ።`,
        bodyEn: hasPenalty
          ? `Dear ${m.fullNameEn}: ${fin.penalizedMonths.length} unpaid month(s) from Meskerem 2019+ (${monthNamesEn}) accrued ${formatETB(fin.autoPenaltyDue, 'en')} late penalty. Total due: ${formatETB(fin.totalDue, 'en')} via CBE/Coop (in-app/push only).`
          : `Dear ${m.fullNameEn}: Your remaining contribution balance is ${formatETB(fin.totalDue, 'en')}. Pay on time via CBE/Coop to stay penalty-free.`,
        createdAt: today,
        createdBy: `${currentUser.fullNameEn} (${ROLE_LABELS[currentUser.role].en})`,
        actorRole: currentUser.role,
        readByMemberIds: [],
        actionTab: 'pay_receipt',
      };
    });

    void commitBatchOps(
      batchNotifs.map((n) => (b) => {
        const ref = doc(collection(db, 'notifications'));
        b.set(ref, stripUndefinedDeep({ ...n, id: ref.id }));
      })
    ).catch((err) => {
      reportSyncError(
        logFirestoreError(err, OperationType.WRITE, 'notifications')
      );
    });

    showBrowserPushNotification(
      getText(
        lang,
        `ለ ${batchNotifs.length} አባላት የክፍያ ማሳወቂያ ተልኳል`,
        `Dispatched ${batchNotifs.length} Payment Reminder(s)`
      ),
      getText(
        lang,
        'በመተግበሪያ ውስጥ እና በPush ተልኳል (ያለ ኢሜይል)።',
        'Sent via in-app & device push notifications (zero email).'
      ),
      `cashier-rem-${Date.now()}`
    );

    logAuditEvent({
      action: 'IN_APP_PAYMENT_REMINDERS_SENT',
      module: 'Finance & Notifications',
      details: `Sent in-app & push payment/penalty reminders to ${batchNotifs.length} member(s) (zero email).`,
    });
    return batchNotifs.length;
  };

  const handleMarkNotificationRead = (notifId: string, isSynthetic: boolean) => {
    if (!currentUser) return;
    if (isSynthetic) {
      setSyntheticReadIds((prev) => new Set([...prev, notifId]));
      return;
    }
    void markNotificationReadInFirestore(
      notifId,
      currentUser.id,
      reportSyncError
    );
  };

  const handleMarkAllNotificationsRead = (items: FeedNotificationItem[]) => {
    if (!currentUser) return;
    const synthIds = items.filter((i) => i.isSynthetic).map((i) => i.id);
    if (synthIds.length > 0) {
      setSyntheticReadIds((prev) => new Set([...prev, ...synthIds]));
    }
    const persistedIds = items
      .filter((i) => !i.isSynthetic && !i.read)
      .map((i) => i.id);
    if (persistedIds.length > 0) {
      void commitBatchOps(
        persistedIds.map((id) => (b) =>
          b.update(doc(db, 'notifications', id), {
            readByMemberIds: arrayUnion(currentUser.id),
          })
        )
      ).catch((err) => {
        reportSyncError(
          logFirestoreError(err, OperationType.UPDATE, 'notifications')
        );
      });
    }
  };

  const handleUploadDocument = (
    payload: Omit<DocumentArchiveItem, 'id' | 'uploadedAt'>
  ) => {
    const newDocPayload: Omit<DocumentArchiveItem, 'id'> = {
      ...payload,
      uploadedAt: new Date().toISOString().slice(0, 10),
    };
    void addCollectionDoc('documents', newDocPayload, reportSyncError);
    logAuditEvent({
      action: 'DOCUMENT_UPLOADED',
      module: 'Info & Archive',
      details: `Uploaded ${payload.docType} document: ${payload.titleEn}.`,
    });
  };

  const handleCreatePoll = (
    payload: Omit<EdirPoll, 'id' | 'createdAt' | 'status'>
  ) => {
    const newPollPayload: Omit<EdirPoll, 'id'> = {
      ...payload,
      status: 'open',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    void addCollectionDoc('polls', newPollPayload, reportSyncError);
    logAuditEvent({
      action: 'POLL_CREATED',
      module: 'PR & Member Voting',
      details: `Created ${payload.pollType} poll: ${payload.titleEn}.`,
    });
  };

  const handleTogglePollStatus = (
    pollId: string,
    nextStatus: EdirPoll['status']
  ) => {
    void updateCollectionDoc(
      'polls',
      pollId,
      { status: nextStatus },
      reportSyncError
    );
    logAuditEvent({
      action: 'POLL_STATUS_UPDATED',
      module: 'PR & Member Voting',
      details: `Updated poll ${pollId} status to ${nextStatus}.`,
    });
  };

  const handleCastVote = (pollId: string, optionId: string) => {
    if (!currentUser || currentUser.accessStatus !== 'active') return;
    const poll = state.polls.find((p) => p.id === pollId);
    if (!poll || poll.status !== 'open') return;
    const alreadyVoted = poll.options.some((o) =>
      o.voterIds.includes(currentUser.id)
    );
    if (alreadyVoted) return;

    const nextOptions = poll.options.map((o) =>
      o.id === optionId
        ? { ...o, voterIds: [...o.voterIds, currentUser.id] }
        : o
    );
    void updateCollectionDoc(
      'polls',
      pollId,
      { options: nextOptions },
      reportSyncError
    );
    logAuditEvent({
      action: 'MEMBER_VOTE_CAST',
      module: 'Member Voting',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) cast vote in poll ${pollId}.`,
    });
  };

  const handleResolveEmergency = (
    emgId: string,
    status: 'acknowledged' | 'resolved'
  ) => {
    void updateCollectionDoc(
      'emergencies',
      emgId,
      { status },
      reportSyncError
    );
    logAuditEvent({
      action: 'EMERGENCY_UPDATED',
      module: 'Emergency Queue',
      details: `Updated emergency alert ${emgId} to ${status}.`,
    });
  };

  const handleSyncFirebase = async () => {
    const res = await syncFullStateToFirestore(state);
    if (res.ok) {
      setFirebaseStatus({ connected: true });
      setFirestoreError(null);
    } else {
      setFirebaseStatus({ connected: false, note: res.error });
      if (res.error) setFirestoreError(res.error);
    }
    return res;
  };

  const handleUpdateBillingConfig = (config: BillingConfig) => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    void persistBillingConfig(config, reportSyncError);
    logAuditEvent({
      action: 'SYSTEM_BILLING_CONFIG_UPDATED',
      module: 'IT System Settings',
      details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) updated monthlyFee=${config.monthlyFee} ETB, latePenalty=${config.latePenaltyFee} ETB.`,
    });
  };

  const handleUpdateBenefitRule = (rule: BenefitRule) => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    void setCollectionDoc('benefitRules', rule, reportSyncError);
    logAuditEvent({
      action: 'BENEFIT_PAYOUT_RULE_UPDATED',
      module: 'IT System Settings',
      details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) updated benefit payout "${rule.categoryEn}" to ${rule.amount} ETB.`,
    });
  };

  const handleUpdateMemberRecord = (
    updated: MemberRecord,
    changeSummary: string
  ) => {
    if (!currentUser) return;
    const isAdmin = isItSystemAdmin(currentUser);
    const isSec = currentUser.role === 'secretary';
    if (!isAdmin && !isSec) return;

    const existing = state.members.find((m) => m.id === updated.id);
    if (!existing) return;

    const safeMember: MemberRecord = isAdmin
      ? updated
      : {
          ...updated,
          role: existing.role,
          accessStatus: existing.accessStatus,
          approvalStatus: existing.approvalStatus,
          isItAdmin: existing.isItAdmin,
          googleAdminPermission: existing.googleAdminPermission,
          locked: existing.locked,
          contributions: existing.contributions,
          paidMonths: existing.paidMonths,
          legacyPaidBalance: existing.legacyPaidBalance,
          legacyBalanceDueAdjustment: existing.legacyBalanceDueAdjustment,
          legacyImportNote: existing.legacyImportNote,
        };
    void setCollectionDoc('members', safeMember, reportSyncError);
    logAuditEvent({
      action: 'MEMBER_RECORD_UPDATED',
      module: isAdmin ? 'IT System Admin & Members' : 'Secretary & Members',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) ${changeSummary}`,
    });
  };

  const handleDeleteMember = (memberId: string, reason?: string) => {
    if (!currentUser) return;
    const isAdmin = isItSystemAdmin(currentUser);
    const isSec = currentUser.role === 'secretary';
    if (!isAdmin && !isSec) return;

    const target = state.members.find((m) => m.id === memberId);
    if (!target) return;
    if (target.id === currentUser.id || target.id === 'mem-auditor') return;
    if (!isAdmin && COMMITTEE_MEMBER_IDS.has(target.id)) return;

    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const cleanReason = reason?.trim();
    const deletedRecord: DeletedMemberRecord = {
      ...target,
      deletedAt: nowStamp,
      deletedBy: `${currentUser.fullNameEn} (${currentUser.memberCode})`,
      ...(cleanReason ? { deleteReason: cleanReason } : {}),
    };

    void persistDeleteMember(deletedRecord, reportSyncError);
    logAuditEvent({
      action: 'MEMBER_DELETED',
      module: isAdmin ? 'IT System Admin & Members' : 'Secretary & Members',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) deleted member ${target.fullNameEn} (${target.memberCode})${
        cleanReason ? ` — Reason: ${cleanReason}` : ''
      }.`,
    });
  };

  const handleRestoreMember = (memberId: string) => {
    if (!currentUser) return;
    const isAdmin = isItSystemAdmin(currentUser);
    const isSec = currentUser.role === 'secretary';
    if (!isAdmin && !isSec) return;

    const target = (state.deletedMembers || []).find((m) => m.id === memberId);
    if (!target) return;

    const {
      deletedAt: _da,
      deletedBy: _db,
      deleteReason: _dr,
      ...restoredMember
    } = target;

    void persistRestoreMember(restoredMember, reportSyncError);
    logAuditEvent({
      action: 'MEMBER_RESTORED',
      module: isAdmin ? 'IT System Admin & Members' : 'Secretary & Members',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) restored deleted member ${target.fullNameEn} (${target.memberCode}).`,
    });
  };

  const handlePermanentDeleteMember = (memberId: string) => {
    if (!currentUser || !isItSystemAdmin(currentUser)) return;
    const target = (state.deletedMembers || []).find((m) => m.id === memberId);
    if (!target) return;

    void persistPermanentDeleteMember(memberId, reportSyncError);
    logAuditEvent({
      action: 'MEMBER_PERMANENTLY_DELETED',
      module: 'IT System Admin & Members',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) permanently removed deleted member ${target.fullNameEn} (${target.memberCode}).`,
    });
  };

  const handleBulkSaveContributions = (
    updates: { memberId: string; contributions: ContributionLedger }[]
  ) => {
    if (!currentUser || !isItSystemAdmin(currentUser) || updates.length === 0) {
      return;
    }

    const effConfig = getEffectiveBillingConfig(state.billingConfig);
    const ops = updates.map((u) => (b: ReturnType<typeof writeBatch>) => {
      const paidMonths = derivePaidMonthsFromLedger(u.contributions, effConfig);
      b.update(
        doc(db, 'members', u.memberId),
        stripUndefinedDeep({
          contributions: u.contributions,
          paidMonths,
        })
      );
    });

    void commitBatchOps(ops).catch((err) => {
      reportSyncError(
        logFirestoreError(err, OperationType.UPDATE, 'members')
      );
    });

    logAuditEvent({
      action: 'BULK_CONTRIBUTIONS_UPDATED',
      module: 'Contributions & Ledger',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) updated contributions for ${updates.length} member(s).`,
    });
  };

  const handleClearTestData = async (
    options: ClearTestDataOptions
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isItSystemAdmin(currentUser) || !currentUser) {
      return { ok: false, error: 'Unauthorized: System Admin access required.' };
    }

    const collectionsToWipe: (keyof Omit<EdirState, 'billingConfig'>)[] = [
      'specialContributions',
      'paymentReceipts',
      'disbursements',
      'requests',
      'assetLogs',
      'meetings',
      'attendance',
      'announcements',
      'directives',
      'emergencies',
      'reconciliations',
      'polls',
      'notifications',
    ];

    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const removedMemberIds = options.removeNonCommitteeMembers
      ? state.members
          .filter((m) => !COMMITTEE_MEMBER_IDS.has(m.id))
          .map((m) => m.id)
      : [];

    const preservedMembers = options.removeNonCommitteeMembers
      ? state.members.filter((m) => COMMITTEE_MEMBER_IDS.has(m.id))
      : state.members;

    if (options.removeNonCommitteeMembers) {
      collectionsToWipe.push('deletedMembers');
    }

    const resetAssets = state.assets.map((a) => ({
      ...a,
      availableQuantity: a.totalQuantity,
    }));

    const nextBillingConfig: BillingConfig = {
      ...state.billingConfig,
      openingBalance:
        options.resetOpeningBalance !== undefined
          ? Math.max(0, options.resetOpeningBalance)
          : state.billingConfig.openingBalance,
      goLiveMeta: {
        ...(state.billingConfig.goLiveMeta || { isLive: false }),
        isLive: false,
        initialCommitteeSeeded: true,
        testDataClearedAt: nowStamp,
        testDataClearedBy: `${currentUser.fullNameEn} (${currentUser.memberCode})`,
      },
    };

    const auditEntry = createAuditEntry(
      currentUser.fullNameEn,
      currentUser.role,
      'TEST_DATA_CLEARED',
      'IT System Admin & Go-Live',
      `Cleared operational test transactions/collections (${removedMemberIds.length} non-committee member records removed). Opening balance=${nextBillingConfig.openingBalance} ETB.`,
      currentUser.memberCode
    );

    const nextState: EdirState = {
      ...state,
      members: preservedMembers,
      deletedMembers: options.removeNonCommitteeMembers
        ? []
        : state.deletedMembers || [],
      specialContributions: [],
      paymentReceipts: [],
      disbursements: [],
      requests: [],
      assets: resetAssets,
      assetLogs: [],
      meetings: [],
      attendance: [],
      announcements: [],
      directives: [],
      emergencies: [],
      reconciliations: [],
      polls: [],
      notifications: [],
      auditLogs: [auditEntry, ...state.auditLogs],
      billingConfig: nextBillingConfig,
    };

    return await clearCollectionsAndSyncState(
      collectionsToWipe,
      removedMemberIds,
      nextState
    );
  };

  const handleMigrateExcelMembers = (
    rows: ExcelMigrationRowInput[],
    duplicateMode: 'skip' | 'update'
  ): ExcelMigrationResult => {
    if (!isItSystemAdmin(currentUser) || !currentUser) {
      return { importedCount: 0, updatedCount: 0, skippedCount: rows.length };
    }

    const nowDate = new Date().toISOString().slice(0, 10);
    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    let maxCodeNum = state.members.reduce((max, m) => {
      const match = m.memberCode.match(/EAW-(\d+)/i);
      const n = match ? parseInt(match[1], 10) : 0;
      return Math.max(max, n);
    }, 0);

    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    const effConfig = getEffectiveBillingConfig(state.billingConfig);
    const sortedEcMonths = [...effConfig.activeBillingMonths].sort(
      compareEcMonthKeys
    );
    const months2017 = sortedEcMonths.filter((m) => /^EC-2017-/i.test(m));
    const months2018Plus = sortedEcMonths.filter((m) => !/^EC-2017-/i.test(m));

    const updatedMembersList = [...state.members];
    const patchedMembers: MemberRecord[] = [];
    const newlyCreated: MemberRecord[] = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const normCode = row.memberCode?.trim().toLowerCase();
      const normPhone = row.phone.replace(/\s+/g, '').toLowerCase();
      const normEmail = row.email.trim().toLowerCase();
      const normAmName = row.fullNameAm.trim().replace(/\s+/g, ' ');

      const existingIdx = updatedMembersList.findIndex((m) => {
        if (normCode && m.memberCode.toLowerCase() === normCode) return true;
        if (
          normPhone &&
          normPhone !== '+251900000000' &&
          m.phone.replace(/\s+/g, '').toLowerCase() === normPhone
        ) {
          return true;
        }
        if (
          normEmail &&
          !normEmail.endsWith('@aletawondoedir.org') &&
          m.email.toLowerCase() === normEmail
        ) {
          return true;
        }
        if (
          !normCode &&
          normAmName &&
          m.fullNameAm.trim().replace(/\s+/g, ' ') === normAmName
        ) {
          return true;
        }
        return false;
      });

      if (existingIdx >= 0) {
        if (duplicateMode === 'skip') {
          skippedCount++;
          continue;
        }
        const existing = updatedMembersList[existingIdx];
        const mf = row.mappedFields || {};
        const ledger = getMemberContributionLedger(existing, effConfig);

        if (mf.foundingPaid && row.foundingPaid !== undefined) {
          ledger.foundingPaid = row.foundingPaid;
        }
        if (mf.tentPaid && row.tentPaid !== undefined) {
          ledger.tentPaid = row.tentPaid;
        }
        if (mf.chairPaid && row.chairPaid !== undefined) {
          ledger.chairPaid = row.chairPaid;
        }
        if (mf.paid2017Monthly && row.paid2017Monthly !== undefined) {
          ledger.monthlyPayments = allocateMonthlyPayments(
            months2017,
            effConfig,
            row.paid2017Monthly,
            ledger.monthlyPayments
          );
        }
        if (mf.paid2018Monthly && row.paid2018Monthly !== undefined) {
          ledger.monthlyPayments = allocateMonthlyPayments(
            months2018Plus,
            effConfig,
            row.paid2018Monthly,
            ledger.monthlyPayments
          );
        }
        if (mf.paidMonths && row.paidMonths && row.paidMonths.length > 0) {
          for (const mKey of row.paidMonths) {
            if (/^EC-/i.test(mKey) && ledger.monthlyPayments[mKey] === undefined) {
              ledger.monthlyPayments[mKey] = getMonthlyRateForEcMonth(
                mKey,
                effConfig
              );
            }
          }
        }
        ledger.lastUpdatedAt = nowDate;

        const mergedFamily =
          mf.familyMembers && row.familyMembers && row.familyMembers.length > 0
            ? row.familyMembers
            : existing.familyMembers;
        const derivedPaidMonths = derivePaidMonthsFromLedger(ledger, effConfig);

        const patched: MemberRecord = {
          ...existing,
          fullNameAm: row.fullNameAm || existing.fullNameAm,
          fullNameEn: row.fullNameEn || existing.fullNameEn,
          phone: mf.phone && row.phone ? row.phone : existing.phone,
          email: mf.email && row.email ? row.email : existing.email,
          residenceZone: mf.residenceZone
            ? row.residenceZone || existing.residenceZone
            : existing.residenceZone,
          residenceCityAm:
            mf.city && row.residenceCityAm
              ? row.residenceCityAm
              : existing.residenceCityAm,
          residenceCityEn:
            mf.city && row.residenceCityEn
              ? row.residenceCityEn
              : existing.residenceCityEn,
          kebele: mf.kebele && row.kebele ? row.kebele : existing.kebele,
          joinedDate:
            mf.joinedDate && row.joinedDate ? row.joinedDate : existing.joinedDate,
          contributions: ledger,
          paidMonths: derivedPaidMonths,
          legacyPaidBalance:
            mf.legacyPaidBalance && row.legacyPaidBalance !== undefined
              ? row.legacyPaidBalance
              : existing.legacyPaidBalance,
          legacyBalanceDueAdjustment:
            mf.legacyBalanceDueAdjustment &&
            row.legacyBalanceDueAdjustment !== undefined
              ? row.legacyBalanceDueAdjustment
              : existing.legacyBalanceDueAdjustment,
          legacyImportNote:
            mf.legacyImportNote && row.legacyImportNote
              ? row.legacyImportNote
              : existing.legacyImportNote,
          familyMembers: mergedFamily,
        };
        updatedMembersList[existingIdx] = patched;
        patchedMembers.push(patched);
        updatedCount++;
        continue;
      }

      maxCodeNum++;
      const assignedCode =
        row.memberCode && /^EAW-\d+$/i.test(row.memberCode.trim())
          ? row.memberCode.trim().toUpperCase()
          : `EAW-${String(maxCodeNum).padStart(3, '0')}`;
      const newRef = doc(collection(db, 'members'));
      const emailVal =
        row.email.trim() ||
        `member.${assignedCode.toLowerCase()}@aletawondoedir.org`;

      let monthlyPayments: Record<string, number> = {};
      if (row.paid2017Monthly !== undefined) {
        monthlyPayments = allocateMonthlyPayments(
          months2017,
          effConfig,
          row.paid2017Monthly,
          monthlyPayments
        );
      }
      if (row.paid2018Monthly !== undefined) {
        monthlyPayments = allocateMonthlyPayments(
          months2018Plus,
          effConfig,
          row.paid2018Monthly,
          monthlyPayments
        );
      }
      for (const mKey of row.paidMonths || []) {
        if (/^EC-/i.test(mKey) && monthlyPayments[mKey] === undefined) {
          monthlyPayments[mKey] = getMonthlyRateForEcMonth(mKey, effConfig);
        }
      }
      const newLedger: ContributionLedger = {
        foundingPaid: row.foundingPaid ?? 0,
        tentPaid: row.tentPaid ?? 0,
        chairPaid: row.chairPaid ?? 0,
        monthlyPayments,
        lastUpdatedAt: nowDate,
      };
      const newPaidMonths = derivePaidMonthsFromLedger(newLedger, effConfig);

      const created: MemberRecord = {
        id: newRef.id,
        memberCode: assignedCode,
        fullNameAm: row.fullNameAm.trim() || row.fullNameEn.trim(),
        fullNameEn: row.fullNameEn.trim() || row.fullNameAm.trim(),
        email: emailVal,
        phone: row.phone.trim() || '+251900000000',
        role: 'member',
        accessStatus: 'active',
        approvalStatus: 'approved',
        residenceZone: row.residenceZone,
        residenceCityAm: row.residenceCityAm,
        residenceCityEn: row.residenceCityEn,
        kebele: row.kebele,
        joinedDate: row.joinedDate || nowDate,
        contributions: newLedger,
        paidMonths: newPaidMonths,
        familyMembers: row.familyMembers || [],
        registeredBy: `Historical Excel/CSV Migration (${currentUser.fullNameEn})`,
        approvedBy: 'Historical Ledger Cutover',
        qrToken: `EAW-ID:${assignedCode}:${newRef.id}`,
        mustChangePassword: true,
        defaultTempPassword: DEFAULT_TEMP_PASSWORD,
        legacyPaidBalance: row.legacyPaidBalance || 0,
        legacyBalanceDueAdjustment: row.legacyBalanceDueAdjustment || 0,
        legacyImportNote:
          row.legacyImportNote || `Migrated on ${nowDate}`,
      };
      updatedMembersList.push(created);
      newlyCreated.push(created);
      importedCount++;
    }

    const nextBillingConfig: BillingConfig = {
      ...state.billingConfig,
      goLiveMeta: {
        ...(state.billingConfig.goLiveMeta || { isLive: false }),
        initialCommitteeSeeded: true,
        legacyMigratedAt: nowStamp,
        legacyMigratedCount:
          (state.billingConfig.goLiveMeta?.legacyMigratedCount || 0) +
          importedCount +
          updatedCount,
      },
    };

    void (async () => {
      try {
        const digest =
          newlyCreated.length > 0
            ? await hashPassword(DEFAULT_TEMP_PASSWORD)
            : undefined;
        const ops = [
          ...patchedMembers.map((m) => (b: ReturnType<typeof writeBatch>) =>
            b.set(doc(db, 'members', m.id), stripUndefinedDeep(m))
          ),
          ...newlyCreated.map((m) => (b: ReturnType<typeof writeBatch>) =>
            b.set(
              doc(db, 'members', m.id),
              stripUndefinedDeep({
                ...m,
                ...(digest ? { passwordHash: digest } : {}),
              })
            )
          ),
          (b: ReturnType<typeof writeBatch>) =>
            b.set(
              doc(db, 'settings', 'billingConfig'),
              stripUndefinedDeep(nextBillingConfig),
              { merge: true }
            ),
        ];
        await commitBatchOps(ops);
      } catch (err) {
        reportSyncError(logFirestoreError(err, OperationType.WRITE, 'members'));
      }
    })();

    logAuditEvent({
      action: 'EXCEL_LEGACY_MIGRATION',
      module: 'IT System Admin & Migration',
      details: `Migrated historical Excel/CSV records: imported=${importedCount}, updated=${updatedCount}, skipped=${skippedCount}.`,
    });

    return { importedCount, updatedCount, skippedCount };
  };

  const handleActivateGoLive = () => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const nextBillingConfig: BillingConfig = {
      ...state.billingConfig,
      goLiveMeta: {
        ...(state.billingConfig.goLiveMeta || { isLive: false }),
        isLive: true,
        initialCommitteeSeeded: true,
        wentLiveAt: nowStamp,
        wentLiveBy: `${currentUser.fullNameEn} (${currentUser.memberCode})`,
      },
    };
    void persistBillingConfig(nextBillingConfig, reportSyncError);
    logAuditEvent({
      action: 'SYSTEM_GO_LIVE_ACTIVATED',
      module: 'IT System Admin & Go-Live',
      details: `${currentUser.fullNameEn} (${currentUser.memberCode}) certified readiness and marked system LIVE at ${nowStamp}.`,
    });
  };

  // ============================================================================
  // RENDER LOGIN IF NOT SIGNED IN
  // ============================================================================
  if (!currentUser) {
    return (
      <LoginView
        lang={lang}
        members={state.members}
        isSyncingInitial={Boolean(firebaseUser) && !firestoreReady && !firestoreError}
        firestoreError={firestoreError}
        googleAuthNotice={googleAuthNotice}
        onRetrySync={() => {
          setFirestoreError(null);
          setSyncAttempt((n) => n + 1);
        }}
        onResetAuth={handleSignOut}
        onLoginSuccess={handleLoginSuccess}
        onGoogleSignIn={handleGoogleSignIn}
      />
    );
  }

  const isCommitteeUser = currentUser.role !== 'member';

  const getCommitteeHeaderMeta = (): {
    label: string;
    subtitle: string;
    icon: React.ReactNode;
  } => {
    switch (currentUser.role) {
      case 'chairman':
        return {
          label: getText(lang, 'ዋና ሰብሳቢ', 'Chairman'),
          subtitle: getText(
            lang,
            'መልዕክት፣ ስብሰባ ጥሪ፣ አባልነት እና ንብረት ማጽደቂያ',
            'Directives, Meeting Calls, Member & Property Approvals'
          ),
          icon: <ShieldCheck className="w-4 h-4" />,
        };
      case 'vice_chairman':
        return {
          label: getText(lang, 'ምክትል ሰብሳቢ', 'Vice Chair'),
          subtitle: getText(
            lang,
            'ክፍያ መፍቀድ፣ ደረሰኝ ማረጋገጫ፣ ንብረት መላክ እና LOV ሪፖርት',
            'Authorize Payments, Receipts, Property & LOV Reports'
          ),
          icon: <UserCheck className="w-4 h-4" />,
        };
      case 'secretary':
        return {
          label: getText(lang, 'ፀሀፊ', 'Secretary'),
          subtitle: getText(
            lang,
            'አባል መመዝገብ፣ QR አቴንዳንስ እና ቃለ ጉባኤ መዛግብት',
            'Member Registration, QR Attendance & Minutes Archive'
          ),
          icon: <PenTool className="w-4 h-4" />,
        };
      case 'cashier':
        return {
          label: getText(lang, 'ፋይናንስ', 'Finance'),
          subtitle: getText(
            lang,
            'ደረሰኝ ማረጋገጫ፣ ክፍያ መፈጸም እና ባንክ ማመሳከሪያ',
            'Verify Receipts, Execute Payouts & Bank Reconciliation'
          ),
          icon: <Landmark className="w-4 h-4" />,
        };
      case 'auditor':
        return {
          label: getText(lang, 'ኦዲት እና IT', 'Audit & IT'),
          subtitle: getText(
            lang,
            'ኦዲት እና ሪፖርት፣ የተጠቃሚ መብት እና ፓስወርድ አስተዳደር',
            'Audit & Reports, User Access & Password Management'
          ),
          icon: <UserCog className="w-4 h-4" />,
        };
      case 'pr':
        return {
          label: getText(lang, 'ህዝብ ግንኙነት', 'PR'),
          subtitle: getText(
            lang,
            'ማስታወቂያ፣ መተዳደሪያ ደንብ፣ ቃለ ጉባኤ፣ ውስጠ ደንብ እና የአባላት ድምጽ መስጫ',
            'Announcements, Bylaws/Minutes/Rules & Member Voting'
          ),
          icon: <Megaphone className="w-4 h-4" />,
        };
      case 'committee':
        return {
          label: getText(lang, 'ንብረት', 'Property'),
          subtitle: getText(
            lang,
            'ንብረት ወጪ-ገቢ እና የዝግጅት / ሀዘን ድጋፍ',
            'Asset Check-Out/In & Event Support'
          ),
          icon: <Package className="w-4 h-4" />,
        };
      default:
        return {
          label: getText(lang, 'ዳሽቦርድ', 'Dashboard'),
          subtitle: getText(lang, ORG_NAME.am, ORG_NAME.en),
          icon: <LayoutDashboard className="w-4 h-4" />,
        };
    }
  };

  const memberHeaderModules: {
    id: PortalTab;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'status_id',
      label: getText(lang, 'ዳሽቦርድ', 'Dashboard'),
      subtitle: getText(
        lang,
        'የአባልነት ሁኔታ፣ የሂሳብ ማጠቃለያ እና ዲጂታል መታወቂያ',
        'Membership status, summary cards, and Digital ID Card'
      ),
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'pay_receipt',
      label: getText(lang, 'ክፍያ', 'Payments'),
      subtitle: getText(
        lang,
        'ወርሃዊ እና ልዩ መዋጮ፣ CBE/Coop ባንክ ክፍያ እና ደረሰኝ መላኪያ',
        'Monthly dues & penalties, special contributions, and receipt upload'
      ),
      icon: <CreditCard className="w-4 h-4" />,
    },
    {
      id: 'family_requests',
      label: getText(lang, 'አገልግሎት', 'Services'),
      subtitle: getText(
        lang,
        'የቤተሰብ መዝገብ፣ የንብረት ጥያቄ እና አስቸኳይ የሀዘን ማሳወቂያ',
        'Family registry, property/general requests, and bereavement alert'
      ),
      icon: <HeartHandshake className="w-4 h-4" />,
    },
    {
      id: 'records_alerts',
      label: getText(lang, 'መረጃ', 'Info'),
      subtitle: getText(
        lang,
        'መተዳደሪያ ደንብ፣ የዕድሩ አቋም፣ መልዕክቶች እና QR አቴንዳንስ',
        'Bylaws & minutes, Edir standing, committee messages, and QR scanner'
      ),
      icon: <BookOpen className="w-4 h-4" />,
    },
  ];

  const committeeMeta = getCommitteeHeaderMeta();
  const activeMemberModule =
    memberHeaderModules.find((m) => m.id === memberPortalTab) ||
    memberHeaderModules[0];

  const activeBannerTitle =
    currentUser.role === 'member'
      ? activeMemberModule.label
      : showPersonalPortal
      ? getText(lang, 'የእኔ አባልነት', 'My Membership')
      : committeeMeta.label;

  const activeBannerSubtitle =
    currentUser.role === 'member'
      ? activeMemberModule.subtitle
      : showPersonalPortal
      ? getText(
          lang,
          'በመደብ የተደራጁ የአባልነት፣ የፋይናንስ፣ የቤተሰብ እና የመዛግብት ሞጁሎች',
          'Organized modules for membership status, payments, family services, and records'
        )
      : committeeMeta.subtitle;

  const renderRoleWorkspace = () => {
    if (currentUser.role === 'member') {
      return (
        <MemberSelfServicePortal
          lang={lang}
          currentUser={currentUser}
          state={state}
          onSubmitReceipt={handleSubmitReceipt}
          onSubmitEmergency={handleSubmitEmergency}
          onSubmitRequest={handleSubmitRequest}
          onUpdateFamily={handleUpdateFamily}
          onUpdatePhoto={handleUpdatePhoto}
          onScanAttendance={handleScanAttendance}
          onCastVote={handleCastVote}
          activeTab={memberPortalTab}
          onTabChange={setMemberPortalTab}
          hideTabNav
        />
      );
    }

    if (showPersonalPortal) {
      return (
        <MemberSelfServicePortal
          lang={lang}
          currentUser={currentUser}
          state={state}
          onSubmitReceipt={handleSubmitReceipt}
          onSubmitEmergency={handleSubmitEmergency}
          onSubmitRequest={handleSubmitRequest}
          onUpdateFamily={handleUpdateFamily}
          onUpdatePhoto={handleUpdatePhoto}
          onScanAttendance={handleScanAttendance}
          onCastVote={handleCastVote}
          activeTab={memberPortalTab}
          onTabChange={setMemberPortalTab}
        />
      );
    }

    switch (currentUser.role) {
      case 'chairman':
        return (
          <ChairmanModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            onIssueDirective={handleIssueDirective}
            onCreateMeeting={handleCreateMeeting}
            onCloseMeeting={handleCloseMeeting}
            onApproveMember={handleApproveMember}
            onAdvanceRequest={handleAdvanceRequest}
            onResolveEmergency={handleResolveEmergency}
            onAuthorizeDisbursement={handleAuthorizeDisbursement}
            onCreateDisbursement={handleCreateDisbursement}
          />
        );
      case 'vice_chairman':
        return (
          <ViceChairmanModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            onCreateDisbursement={handleCreateDisbursement}
            onAuthorizeDisbursement={handleAuthorizeDisbursement}
            onVerifyMemberReceipt={handleVerifyReceipt}
            onUpdateReceiptExtraction={handleUpdateReceiptExtraction}
            onAdvanceRequest={handleAdvanceRequest}
          />
        );
      case 'secretary':
        return (
          <SecretaryModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            onRegisterMember={handleRegisterMember}
            onImportLegacyMembers={handleImportLegacyMembers}
            onUpdateMember={handleUpdateMemberRecord}
            onDeleteMember={handleDeleteMember}
            onRestoreMember={handleRestoreMember}
            onUpdatePhoto={handleUpdatePhoto}
            onMarkAttendance={handleMarkAttendance}
            onScanAttendance={handleScanAttendance}
            onUploadDocument={handleUploadDocument}
          />
        );
      case 'cashier':
        return (
          <CashierModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            onVerifyReceipt={handleVerifyReceipt}
            onUpdateReceiptExtraction={handleUpdateReceiptExtraction}
            onCreateSpecialContribution={handleCreateSpecialContribution}
            onCreateDisbursement={handleCreateDisbursement}
            onExecuteDisbursement={handleExecuteDisbursement}
            onSaveReconciliation={handleSaveReconciliation}
            onSendPaymentReminder={handleSendPaymentReminder}
          />
        );
      case 'auditor':
        return (
          <AuditorAdminModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            firebaseStatus={firebaseStatus}
            onManageAccess={handleManageAccess}
            onResetPasswordAndUnlock={handleResetPasswordAndUnlock}
            onUpdateBillingConfig={handleUpdateBillingConfig}
            onUpdateBenefitRule={handleUpdateBenefitRule}
            onUpdateMember={handleUpdateMemberRecord}
            onDeleteMember={handleDeleteMember}
            onRestoreMember={handleRestoreMember}
            onPermanentDeleteMember={handlePermanentDeleteMember}
            onBulkSaveContributions={handleBulkSaveContributions}
            onClearTestData={handleClearTestData}
            onMigrateExcelMembers={handleMigrateExcelMembers}
            onActivateGoLive={handleActivateGoLive}
            onSyncFirebase={handleSyncFirebase}
          />
        );
      case 'pr':
        return (
          <PrModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            onPublishAnnouncement={handlePublishAnnouncement}
            onUploadDocument={handleUploadDocument}
            onCreatePoll={handleCreatePoll}
            onTogglePollStatus={handleTogglePollStatus}
          />
        );
      case 'committee':
        return (
          <CommitteeOpsModule
            lang={lang}
            currentUser={currentUser}
            state={state}
            onAssetAction={handleAssetAction}
            onAddAsset={handleAddAsset}
            onCreateDisbursement={handleCreateDisbursement}
            onResolveEmergency={handleResolveEmergency}
          />
        );
      default:
        return (
          <MemberSelfServicePortal
            lang={lang}
            currentUser={currentUser}
            state={state}
            onSubmitReceipt={handleSubmitReceipt}
            onSubmitEmergency={handleSubmitEmergency}
            onSubmitRequest={handleSubmitRequest}
            onUpdateFamily={handleUpdateFamily}
            onUpdatePhoto={handleUpdatePhoto}
            onScanAttendance={handleScanAttendance}
            onCastVote={handleCastVote}
            activeTab={memberPortalTab}
            onTabChange={setMemberPortalTab}
            hideTabNav
          />
        );
    }
  };

  const userDisplayName = getText(lang, currentUser.fullNameAm, currentUser.fullNameEn);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Branded Sticky Top Header — Deep Forest Green (#064E3B), Gold (#D97706/#F59E0B), Crisp White */}
      <header className="sticky top-0 z-30 bg-[#064E3B] text-white border-b-2 border-[#D97706] shadow-md shadow-[#064E3B]/15 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 min-h-16 py-2 flex items-center justify-between gap-3">
          {/* Header Left: Emblem + Bilingual Edir Title */}
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/logo_27d4fad1.png"
              alt="Edir Logo"
              className="w-10 h-10 rounded-full object-cover border-2 border-[#F59E0B] bg-white shrink-0 shadow-xs"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0 leading-tight">
              <h1 className="text-xs sm:text-sm font-bold text-white truncate">
                {ORG_NAME.am}
              </h1>
              <p className="text-[10px] sm:text-[11px] text-[#F59E0B] font-semibold truncate">
                {ORG_NAME.en}
              </p>
            </div>
          </div>

          {/* Header Center: Short Role-Filtered Module Navigation */}
          <nav
            aria-label="Primary Modules"
            className="hidden lg:flex items-center gap-1.5 bg-white/5 border border-white/10 rounded-xl p-1"
          >
            {isCommitteeUser ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowPersonalPortal(false)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    !showPersonalPortal
                      ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                      : 'text-white/90 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {committeeMeta.icon}
                  <span>{committeeMeta.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPersonalPortal(true)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    showPersonalPortal
                      ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                      : 'text-white/90 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <IdCard className="w-4 h-4" />
                  <span>{getText(lang, 'የእኔ አባልነት', 'My Portal')}</span>
                </button>
              </>
            ) : (
              memberHeaderModules.map((mod) => {
                const active = memberPortalTab === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => setMemberPortalTab(mod.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                        : 'text-white/90 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {mod.icon}
                    <span>{mod.label}</span>
                  </button>
                );
              })
            )}
          </nav>

          {/* Header Right: Notification Bell, Full Name Badge, Install App, Language, Change Password, Logout */}
          <div className="flex items-center gap-2 shrink-0">
            <NotificationBell
              lang={lang}
              currentUser={currentUser}
              state={state}
              syntheticReadIds={syntheticReadIds}
              onMarkRead={handleMarkNotificationRead}
              onMarkAllRead={handleMarkAllNotificationsRead}
              onNavigateAction={(actionTab) => {
                if (!actionTab) return;
                if (currentUser.role !== 'member') {
                  setShowPersonalPortal(true);
                }
                setMemberPortalTab(actionTab);
              }}
            />

            {/* Logged-in User Full Name Badge */}
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 bg-white/10 border border-white/15 rounded-lg">
              <span className="w-6 h-6 rounded-full bg-[#F59E0B] text-[#064E3B] text-xs font-bold flex items-center justify-center shrink-0">
                {userDisplayName.charAt(0)}
              </span>
              <span className="text-xs font-semibold text-white max-w-[140px] truncate">
                {userDisplayName}
              </span>
            </div>

            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setForcePasswordChange(false);
                  setShowChangePassword(true);
                }}
                title={COPY[lang].changePassword}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/15 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#F59E0B]" />
                <span className="hidden xl:inline">{COPY[lang].changePassword}</span>
              </button>
            </div>

            {/* Mobile Hamburger Menu Button */}
            <div className="lg:hidden relative">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle Menu"
                aria-expanded={mobileMenuOpen}
                className="inline-flex items-center justify-center p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>

              {mobileMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 top-full mt-2 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#064E3B] border border-white/20 shadow-2xl p-2.5 z-50 space-y-1.5">
                    {/* Clearer, Slightly Larger Navigation Links */}
                    <div className="space-y-1">
                      {isCommitteeUser ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setShowPersonalPortal(false);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-bold rounded-xl text-left cursor-pointer transition-colors ${
                              !showPersonalPortal
                                ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                                : 'text-white/95 hover:bg-white/10'
                            }`}
                          >
                            {committeeMeta.icon}
                            <span className="truncate">{committeeMeta.label}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowPersonalPortal(true);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-bold rounded-xl text-left cursor-pointer transition-colors ${
                              showPersonalPortal
                                ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                                : 'text-white/95 hover:bg-white/10'
                            }`}
                          >
                            <IdCard className="w-4 h-4 shrink-0" />
                            <span className="truncate">{getText(lang, 'የእኔ አባልነት', 'My Portal')}</span>
                          </button>
                        </>
                      ) : (
                        memberHeaderModules.map((mod) => {
                          const active = memberPortalTab === mod.id;
                          return (
                            <button
                              key={mod.id}
                              type="button"
                              onClick={() => {
                                setMemberPortalTab(mod.id);
                                setMobileMenuOpen(false);
                              }}
                              className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-bold rounded-xl text-left cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#F59E0B] text-[#064E3B] shadow-xs'
                                  : 'text-white/95 hover:bg-white/10'
                              }`}
                            >
                              {mod.icon}
                              <span className="truncate">{mod.label}</span>
                            </button>
                          );
                        })
                      )}
                    </div>

                    {/* Change Password Only on Small Screens Where Top Header Hides It */}
                    <div className="sm:hidden pt-1.5 border-t border-white/15">
                      <button
                        type="button"
                        onClick={() => {
                          setForcePasswordChange(false);
                          setShowChangePassword(true);
                          setMobileMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold text-white/95 hover:bg-white/10 rounded-xl text-left cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4 text-[#F59E0B] shrink-0" />
                        <span>{COPY[lang].changePassword}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Single-Owner Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {firestoreError && (
          <div
            role="alert"
            className="bg-amber-50 text-amber-950 border border-amber-300 border-l-4 border-l-amber-600 rounded-xl px-4 py-3 shadow-xs flex items-start justify-between gap-3 no-print"
          >
            <div className="min-w-0 text-xs">
              <p className="font-bold">
                {getText(
                  lang,
                  'የFirestore የቀጥታ ግንኙነት ማስጠንቀቂያ',
                  'Firestore Live Sync Warning'
                )}
              </p>
              <p className="mt-0.5 text-amber-900">{firestoreError}</p>
            </div>
            <button
              type="button"
              onClick={() => setFirestoreError(null)}
              className="text-amber-700 hover:text-amber-950 p-1 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {liveToast && (
          <div
            role="status"
            className="bg-[#064E3B] text-white border-l-4 border-[#F59E0B] rounded-xl px-4 py-3 shadow-md flex items-start justify-between gap-3 no-print"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <BellRing className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-bold">
                  {getText(lang, liveToast.titleAm, liveToast.titleEn)}
                </p>
                <p className="text-[11px] text-white/85 mt-0.5">
                  {getText(lang, liveToast.bodyAm, liveToast.bodyEn)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              className="text-white/75 hover:text-white p-1 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Crisp Active Workspace Banner */}
        <section className="bg-white border border-slate-200 border-l-4 border-l-[#064E3B] rounded-xl px-5 py-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-[#064E3B] truncate">
                {activeBannerTitle}
              </h2>
              <span className="px-2 py-0.5 text-[11px] font-bold bg-[#F59E0B]/15 text-[#D97706] rounded">
                {ROLE_LABELS[currentUser.role][lang]}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">{activeBannerSubtitle}</p>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2.5 text-xs font-mono text-slate-600 shrink-0">
            <div className="flex items-center gap-2">
              <span className="font-bold text-[#064E3B]">{userDisplayName}</span>
              <span aria-hidden="true">·</span>
              <span>{currentUser.memberCode}</span>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-sans text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{COPY[lang].signOut}</span>
            </button>
          </div>
        </section>

        {renderRoleWorkspace()}
      </main>

      {/* In-App Change Password Modal (Mandatory on First Default-Password Sign-in, Voluntary Anytime) */}
      {showChangePassword && (
        <ChangePasswordModal
          lang={lang}
          currentUser={currentUser}
          forced={forcePasswordChange}
          onClose={() => {
            if (!forcePasswordChange) {
              setShowChangePassword(false);
            }
          }}
          onPasswordUpdated={handleUpdatePassword}
        />
      )}
      <OfflineIndicator lang={lang} />
    </div>
  );
}
