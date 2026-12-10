import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  BookOpen,
  CreditCard,
  Globe,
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
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from './firebase';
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
  ResidenceZone,
  Role,
  SpecialContribution,
} from './types';
import { COPY, ORG_NAME, ROLE_LABELS, formatETB, formatMonthLabel, getText } from './i18n';
import {
  COMMITTEE_MEMBER_IDS,
  broadcastLiveAlert,
  clearCollectionsAndSyncState,
  createAuditEntry,
  loadCachedState,
  persistBillingConfig,
  persistCollectionDoc,
  persistDeleteMember,
  persistPermanentDeleteMember,
  persistRestoreMember,
  readLocalDeletedTracking,
  saveCachedState,
  seedFirestoreIfEmpty,
  subscribeToEdirFirestore,
  syncFullStateToFirestore,
  testFirebaseConnection,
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
  markAllLocalNotifsRead,
  markLocalNotifRead,
  showBrowserPushNotification,
} from './utils/pushNotifications';
import { findDuplicateReceipt } from './utils/receiptUtils';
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
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { NotificationBell } from './components/NotificationBell';

const isItSystemAdmin = (user: MemberRecord | null): boolean =>
  Boolean(user && (user.role === 'auditor' || user.isItAdmin));

export default function App() {
  const [lang, setLang] = useState<Language>('am');
  const [state, setState] = useState<EdirState>(() => loadCachedState());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [showPersonalPortal, setShowPersonalPortal] = useState(false);
  const [memberPortalTab, setMemberPortalTab] = useState<PortalTab>('status_id');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  useEffect(() => {
    let disposed = false;
    let unsubscribeFirestore = () => {};

    seedFirestoreIfEmpty()
      .then((res) => {
        if (!disposed) {
          setFirebaseStatus({ connected: res.connected, note: res.error });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (disposed) return;
        unsubscribeFirestore = subscribeToEdirFirestore(
          (patch) => {
            setState((prev) => {
              const merged = { ...prev, ...patch };
              const tracking = readLocalDeletedTracking();
              const blockedIds = new Set<string>([
                ...tracking.deletedIds,
                ...tracking.permDeletedIds,
                ...(merged.deletedMembers || []).map((d) => d.id),
              ]);
              const cleanDeletedMembers = (merged.deletedMembers || []).filter(
                (d) => !tracking.permDeletedIds.has(d.id)
              );
              const next: EdirState = {
                ...merged,
                members: merged.members.filter((m) => !blockedIds.has(m.id)),
                deletedMembers: cleanDeletedMembers,
              };
              saveCachedState(next);
              return next;
            });
          },
          (connected, note) => {
            setFirebaseStatus({ connected, note });
          }
        );
      });

    testFirebaseConnection()
      .then((res) => {
        if (!disposed) {
          setFirebaseStatus((prev) => ({
            connected: res.connected || prev.connected,
            note: res.error,
          }));
        }
      })
      .catch(() => {});

    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser?.email) {
        const emailLower = fbUser.email.toLowerCase();
        setState((prev) => {
          const matched = prev.members.find(
            (m) =>
              m.email.toLowerCase() === emailLower ||
              (m.googleEmail && m.googleEmail.toLowerCase() === emailLower)
          );
          if (
            matched &&
            matched.accessStatus === 'active' &&
            matched.approvalStatus === 'approved' &&
            !matched.locked
          ) {
            setCurrentUserId((cur) => cur || matched.id);
          }
          return prev;
        });
      }
    });

    return () => {
      disposed = true;
      unsubscribeFirestore();
      unsubAuth();
    };
  }, []);

  const currentUser = useMemo(
    () => state.members.find((m) => m.id === currentUserId) || null,
    [state.members, currentUserId]
  );

  const commitState = (
    updater: (prev: EdirState) => EdirState,
    audit?: { action: string; module: string; details: string }
  ) => {
    setState((prev) => {
      const updated = updater(prev);
      let finalState = updated;
      if (audit && currentUser) {
        const entry = createAuditEntry(
          currentUser.fullNameEn,
          currentUser.role,
          audit.action,
          audit.module,
          audit.details,
          currentUser.memberCode
        );
        finalState = {
          ...updated,
          auditLogs: [entry, ...updated.auditLogs],
        };
        persistCollectionDoc('auditLogs', entry);
      }
      saveCachedState(finalState);
      return finalState;
    });
  };

  const dispatchInAppAndPushNotification = (notif: EdirNotification) => {
    persistCollectionDoc('notifications', notif);
    broadcastLiveAlert('notification', notif as unknown as Record<string, unknown>);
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
  ): { ok: boolean; messageAm?: string; messageEn?: string } => {
    const emailLower = payload.email.trim().toLowerCase();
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
      persistCollectionDoc('members', upgraded);
      const entry = createAuditEntry(
        upgraded.fullNameEn,
        upgraded.role,
        upgraded.isItAdmin ? 'GOOGLE_IT_ADMIN_SIGNIN' : 'GOOGLE_SIGNIN',
        'Authentication',
        `Signed in via Google (${payload.email}).`,
        upgraded.memberCode
      );
      persistCollectionDoc('auditLogs', entry);
      setState((prev) => {
        const next: EdirState = {
          ...prev,
          members: prev.members.map((m) =>
            m.id === upgraded.id ? upgraded : m
          ),
          auditLogs: [entry, ...prev.auditLogs],
        };
        saveCachedState(next);
        return next;
      });
      setCurrentUserId(upgraded.id);
      setShowPersonalPortal(false);
      return { ok: true };
    }

    if (isOwnerAdmin) {
      const code = `EAW-${String(state.members.length + 1).padStart(3, '0')}`;
      const id = `mem-gadmin-${Date.now()}`;
      const newAdmin: MemberRecord = {
        id,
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
        qrToken: `EAW-ID:${code}:${id}`,
      };
      const entry = createAuditEntry(
        newAdmin.fullNameEn,
        newAdmin.role,
        'GOOGLE_IT_ADMIN_SIGNIN',
        'Authentication',
        `Provisioned and signed in Misgana Tesfaye (${payload.email}) as Auditor & IT System Admin.`,
        newAdmin.memberCode
      );
      persistCollectionDoc('members', newAdmin);
      persistCollectionDoc('auditLogs', entry);
      setState((prev) => {
        const next = {
          ...prev,
          members: [...prev.members, newAdmin],
          auditLogs: [entry, ...prev.auditLogs],
        };
        saveCachedState(next);
        return next;
      });
      setCurrentUserId(newAdmin.id);
      setShowPersonalPortal(false);
      return { ok: true };
    }

    const code = `EAW-${String(state.members.length + 1).padStart(3, '0')}`;
    const id = `mem-greq-${Date.now()}`;
    const pendingUser: MemberRecord = {
      id,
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
      qrToken: `EAW-ID:${code}:${id}`,
      mustChangePassword: true,
      defaultTempPassword: DEFAULT_TEMP_PASSWORD,
    };
    persistCollectionDoc('members', pendingUser);
    setState((prev) => {
      const next = { ...prev, members: [...prev.members, pendingUser] };
      saveCachedState(next);
      return next;
    });
    return {
      ok: false,
      messageAm: `የGoogle መለያዎ (${payload.email}) በመጠባበቅ ላይ ተመዝግቧል። ዋና ሰብሳቢው ሲያጸድቁ እና የሲስተም አስተዳዳሪው (ምስጋና ተስፋዬ) ፈቃድ ሲሰጥዎ መግባት ይችላሉ።`,
      messageEn: `Your Google account (${payload.email}) has been queued for Chairman approval and IT System Admin (Misgana Tesfaye) access activation.`,
    };
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
    } catch {
      // Ignore if session was local quick-switch
    }
    setCurrentUserId(null);
    setForcePasswordChange(false);
    setShowChangePassword(false);
    setShowPersonalPortal(false);
    setMemberPortalTab('status_id');
    setMobileMenuOpen(false);
  };

  // ============================================================================
  // HANDLERS (Persisted to Firestore + RTDB + Immutable Audit Log)
  // ============================================================================
  const handleUpdatePassword = (newPasswordHash: string) => {
    if (!currentUser) return;
    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    commitState(
      (prev) => {
        const members = prev.members.map((m) =>
          m.id === currentUser.id
            ? {
                ...m,
                passwordHash: newPasswordHash,
                mustChangePassword: false,
                defaultTempPassword: undefined,
                lastPasswordResetAt: nowStamp,
              }
            : m
        );
        const updated = members.find((m) => m.id === currentUser.id);
        if (updated) persistCollectionDoc('members', updated);
        return { ...prev, members };
      },
      {
        action: 'USER_PASSWORD_CHANGED',
        module: 'Authentication',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) set a new personal password in-app at ${nowStamp}.`,
      }
    );
    setForcePasswordChange(false);
    setShowChangePassword(false);
  };

  const handleSubmitReceipt = (
    payload: Omit<PaymentReceipt, 'id' | 'status' | 'submittedAt'>
  ): { ok: boolean; errorAm?: string; errorEn?: string } => {
    const dup = findDuplicateReceipt(state.paymentReceipts, {
      fileHash: payload.fileHash,
      transactionId: payload.referenceNumber,
    });
    if (dup.isDuplicate) {
      return dup.reason === 'file_hash'
        ? {
            ok: false,
            errorAm:
              'ተመሳሳይ የክፍያ ደረሰኝ ፋይል ቀደም ብሎ ተልኳል። አንድን ደረሰኝ ሁለት ጊዜ መላክ አይቻልም።',
            errorEn:
              'Duplicate receipt detected: this exact receipt file was already submitted.',
          }
        : {
            ok: false,
            errorAm: `ይህ ትራንዛክሽን ID (${payload.referenceNumber}) ቀደም ብሎ ተመዝግቧል። ተደጋጋሚ ደረሰኝ መላክ አይቻልም።`,
            errorEn: `Duplicate Transaction ID (${payload.referenceNumber}): this receipt reference has already been submitted.`,
          };
    }

    const newRec: PaymentReceipt = {
      ...payload,
      id: `rec-${Date.now()}`,
      status: 'pending',
      submittedAt: new Date().toISOString().slice(0, 10),
    };
    persistCollectionDoc('paymentReceipts', newRec);
    commitState(
      (prev) => ({
        ...prev,
        paymentReceipts: [newRec, ...prev.paymentReceipts],
      }),
      {
        action: 'RECEIPT_SUBMITTED',
        module: 'Finance',
        details: `${payload.memberCode} submitted ${payload.amount} ETB via ${payload.channel} (${payload.referenceNumber}).`,
      }
    );
    return { ok: true };
  };

  const handleSubmitEmergency = (
    payload: Omit<EmergencyAlert, 'id' | 'status' | 'createdAt'>
  ) => {
    const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const newAlert: EmergencyAlert = {
      ...payload,
      id: `emg-${Date.now()}`,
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
    persistCollectionDoc('emergencies', newAlert);
    broadcastLiveAlert('emergency', newAlert as unknown as Record<string, unknown>);
    dispatchInAppAndPushNotification(notif);
    commitState(
      (prev) => ({
        ...prev,
        emergencies: [newAlert, ...prev.emergencies],
        notifications: [notif, ...(prev.notifications || [])],
      }),
      {
        action: 'EMERGENCY_ALERT_SENT',
        module: 'Emergency Notification',
        details: `${payload.memberNameEn} (${payload.memberCode}) reported ${payload.emergencyType}: ${payload.relationAffected}.`,
      }
    );
  };

  const handleSubmitRequest = (
    payload: Omit<EdirRequest, 'id' | 'status' | 'createdAt'>
  ) => {
    const newReq: EdirRequest = {
      ...payload,
      id: `req-${Date.now()}`,
      status: 'submitted',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    persistCollectionDoc('requests', newReq);
    commitState(
      (prev) => ({
        ...prev,
        requests: [newReq, ...prev.requests],
      }),
      {
        action: 'REQUEST_SUBMITTED',
        module: 'Operations & Property',
        details: `${payload.memberNameEn} submitted ${payload.requestType} request: ${payload.subjectEn}.`,
      }
    );
  };

  const handleUpdateFamily = (
    memberId: string,
    familyMembers: FamilyMember[]
  ) => {
    commitState(
      (prev) => {
        const members = prev.members.map((m) =>
          m.id === memberId ? { ...m, familyMembers } : m
        );
        const updated = members.find((m) => m.id === memberId);
        if (updated) persistCollectionDoc('members', updated);
        return { ...prev, members };
      },
      {
        action: 'FAMILY_REGISTRY_UPDATED',
        module: 'Members & Family',
        details: `Updated family registry (${familyMembers.length} dependents) for ${memberId}.`,
      }
    );
  };

  const handleUpdatePhoto = (memberId: string, photoUrl: string) => {
    commitState(
      (prev) => {
        const members = prev.members.map((m) =>
          m.id === memberId ? { ...m, photoUrl } : m
        );
        const updated = members.find((m) => m.id === memberId);
        if (updated) persistCollectionDoc('members', updated);
        return { ...prev, members };
      },
      {
        action: 'MEMBER_PHOTO_UPDATED',
        module: 'Digital ID',
        details: `Updated Digital ID photo for ${memberId}.`,
      }
    );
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
    persistCollectionDoc('attendance', record);
    commitState(
      (prev) => ({
        ...prev,
        attendance: [
          record,
          ...prev.attendance.filter((a) => a.id !== attId),
        ],
      }),
      {
        action: 'QR_ATTENDANCE_CHECKIN',
        module: 'Meetings',
        details: `QR check-in recorded for ${targetMember.fullNameEn} (${targetMember.memberCode}).`,
      }
    );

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
    const newDir: CommitteeDirective = {
      ...d,
      id: `dir-${Date.now()}`,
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
    persistCollectionDoc('directives', newDir);
    dispatchInAppAndPushNotification(notif);
    commitState(
      (prev) => ({
        ...prev,
        directives: [newDir, ...prev.directives],
        notifications: [notif, ...(prev.notifications || [])],
      }),
      {
        action: 'DIRECTIVE_ISSUED',
        module: 'Executive Console',
        details: `Chairman issued directive: ${d.titleEn}`,
      }
    );
  };

  const handleApproveMember = (
    memberId: string,
    decision: 'approved' | 'rejected'
  ) => {
    commitState(
      (prev) => {
        const members = prev.members.map((m) =>
          m.id === memberId
            ? {
                ...m,
                approvalStatus: decision,
                approvedBy: currentUser?.fullNameEn,
              }
            : m
        );
        const updated = members.find((m) => m.id === memberId);
        if (updated) persistCollectionDoc('members', updated);
        return { ...prev, members };
      },
      {
        action: decision === 'approved' ? 'MEMBER_APPROVED' : 'MEMBER_REJECTED',
        module: 'Members & Approvals',
        details: `Chairman ${decision} member application ${memberId}.`,
      }
    );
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
    const num = state.members.length + 1;
    const code = `EAW-${String(num).padStart(3, '0')}`;
    const id = `mem-${Date.now()}`;
    const tempPwd = payload.defaultTempPassword || DEFAULT_TEMP_PASSWORD;
    const newMem: MemberRecord = {
      ...payload,
      id,
      memberCode: code,
      joinedDate: new Date().toISOString().slice(0, 10),
      qrToken: `EAW-ID:${code}:${id}`,
      paidMonths: [],
      registeredBy: currentUser?.fullNameEn || 'Zenaye Tesema (Secretary)',
      accessStatus: 'pending',
      approvalStatus: 'pending_chairman',
      mustChangePassword: true,
      defaultTempPassword: tempPwd,
    };

    hashPassword(tempPwd).then((digest) => {
      const withHash: MemberRecord = { ...newMem, passwordHash: digest };
      persistCollectionDoc('members', withHash);
      setState((prev) => {
        const next = {
          ...prev,
          members: prev.members.map((m) => (m.id === id ? withHash : m)),
        };
        saveCachedState(next);
        return next;
      });
    });

    persistCollectionDoc('members', newMem);
    commitState(
      (prev) => ({ ...prev, members: [...prev.members, newMem] }),
      {
        action: 'MEMBER_REGISTERED',
        module: 'Members & Registration',
        details: `Registered ${newMem.fullNameEn} (${code}, ${newMem.residenceCityEn}) with silent default temp password.`,
      }
    );
    return newMem;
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
    const startNum = state.members.length + 1;
    const today = new Date().toISOString().slice(0, 10);
    const created: MemberRecord[] = rows.map((row, idx) => {
      const code = `EAW-${String(startNum + idx).padStart(3, '0')}`;
      const id = `mem-imp-${Date.now()}-${idx}`;
      const m: MemberRecord = {
        ...row,
        id,
        memberCode: code,
        role: 'member',
        joinedDate: today,
        qrToken: `EAW-ID:${code}:${id}`,
        paidMonths: [],
        familyMembers: [],
        registeredBy: currentUser?.fullNameEn || 'Zenaye Tesema (Secretary)',
        accessStatus: 'pending',
        approvalStatus: 'pending_chairman',
        mustChangePassword: true,
        defaultTempPassword: DEFAULT_TEMP_PASSWORD,
      };
      persistCollectionDoc('members', m);
      return m;
    });
    commitState(
      (prev) => ({ ...prev, members: [...prev.members, ...created] }),
      {
        action: 'LEGACY_CSV_IMPORT',
        module: 'Members & Registration',
        details: `Imported ${created.length} legacy members via CSV with silent temporary password.`,
      }
    );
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
    const roleChanged = Boolean(role && target && role !== target.role);
    const auditAction = roleChanged
      ? 'USER_ROLE_CHANGED'
      : accessStatus === 'active'
      ? 'USER_ACCESS_GRANTED'
      : accessStatus === 'suspended'
      ? 'USER_ACCESS_SUSPENDED'
      : 'USER_ACCESS_UPDATED';

    const applyUpdate = (digest?: string) => {
      commitState(
        (prev) => {
          const members = prev.members.map((m) => {
            if (m.id !== memberId) return m;
            const nextRole = role ?? m.role;
            return {
              ...m,
              accessStatus,
              role: nextRole,
              locked: accessStatus === 'active' ? false : m.locked,
              isItAdmin: nextRole === 'auditor' ? true : m.isItAdmin,
              ...(digest
                ? {
                    passwordHash: digest,
                    mustChangePassword: true,
                    defaultTempPassword: tempPassword || DEFAULT_TEMP_PASSWORD,
                  }
                : {}),
            };
          });
          const updated = members.find((m) => m.id === memberId);
          if (updated) persistCollectionDoc('members', updated);
          return { ...prev, members };
        },
        {
          action: auditAction,
          module: 'IT System Admin & Access',
          details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) updated ${
            target?.fullNameEn || memberId
          } (${target?.memberCode || memberId}): access=${accessStatus}${
            role ? `, role=${target?.role}→${role}` : ''
          }${tempPassword ? ' (silent temp password assigned)' : ''} at ${new Date().toISOString()}.`,
        }
      );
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
    const nowStamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const effectivePwd = tempPassword || DEFAULT_TEMP_PASSWORD;

    const applyReset = (digest?: string) => {
      commitState(
        (prev) => {
          const members = prev.members.map((m) => {
            if (m.id !== memberId) return m;
            return {
              ...m,
              locked: false,
              accessStatus:
                mode === 'unlock' && m.accessStatus === 'suspended'
                  ? 'active'
                  : m.accessStatus,
              ...(mode === 'reset'
                ? {
                    passwordHash: digest || m.passwordHash,
                    mustChangePassword: true,
                    defaultTempPassword: effectivePwd,
                    lastPasswordResetAt: nowStamp,
                    lastPasswordResetBy: `${currentUser.fullNameEn} (${currentUser.memberCode})`,
                  }
                : {}),
            };
          });
          const updated = members.find((m) => m.id === memberId);
          if (updated) persistCollectionDoc('members', updated);
          return { ...prev, members };
        },
        {
          action:
            mode === 'reset'
              ? 'SILENT_TEMP_PASSWORD_ASSIGNED'
              : 'ACCOUNT_UNLOCKED',
          module: 'IT System Admin & Security',
          details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) ${
            mode === 'reset'
              ? 'assigned silent temporary password & cleared lock (no email sent)'
              : 'unlocked account'
          } for ${target?.fullNameEn || memberId} (${target?.memberCode || memberId}) at ${nowStamp}.`,
        }
      );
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
    commitState(
      (prev) => {
        const requests = prev.requests.map((r) =>
          r.id === reqId
            ? {
                ...r,
                status: nextStatus,
                reviewedByVc:
                  nextStatus === 'vice_chairman_reviewed'
                    ? currentUser?.fullNameEn
                    : r.reviewedByVc,
                viceChairmanNote:
                  nextStatus === 'vice_chairman_reviewed'
                    ? note || r.viceChairmanNote
                    : r.viceChairmanNote,
                approvedByChairman:
                  nextStatus === 'chairman_approved'
                    ? currentUser?.fullNameEn
                    : r.approvedByChairman,
              }
            : r
        );
        const updated = requests.find((r) => r.id === reqId);
        if (updated) persistCollectionDoc('requests', updated);
        return { ...prev, requests };
      },
      {
        action: 'REQUEST_STAGE_UPDATED',
        module: 'Operations & Property',
        details: `Request ${reqId} moved to ${nextStatus}.`,
      }
    );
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
    commitState(
      (prev) => {
        const disbursements = prev.disbursements.map((d) =>
          d.id === disId
            ? {
                ...d,
                status: decision,
                authorizedBy: actorLabel,
                authorizedAt: new Date().toISOString().slice(0, 10),
              }
            : d
        );
        const updated = disbursements.find((d) => d.id === disId);
        if (updated) persistCollectionDoc('disbursements', updated);
        return { ...prev, disbursements };
      },
      {
        action:
          decision === 'authorized_for_cashier'
            ? 'DISBURSEMENT_AUTHORIZED'
            : 'DISBURSEMENT_REJECTED',
        module: 'Finance',
        details: `${ROLE_LABELS[currentUser.role].en} ${currentUser.fullNameEn} ${decision} disbursement ${disId}.`,
      }
    );
  };

  const handleCreateDisbursement = (
    payload: Omit<DisbursementRequest, 'id' | 'status' | 'createdAt'>
  ) => {
    const category = payload.category || 'benefit';
    const newDis: DisbursementRequest = {
      ...payload,
      category,
      requestedBy: payload.requestedBy || currentUser?.fullNameEn,
      requestedByRole: payload.requestedByRole || currentUser?.role,
      id: `dis-${Date.now()}`,
      status: 'pending_vice_chairman',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    persistCollectionDoc('disbursements', newDis);
    commitState(
      (prev) => ({ ...prev, disbursements: [newDis, ...prev.disbursements] }),
      {
        action: 'DISBURSEMENT_REQUESTED',
        module: 'Finance',
        details: `Created ${category} (${payload.benefitType}) request for ${payload.memberNameEn} (${payload.amount} ETB).`,
      }
    );
  };

  const handleExecuteDisbursement = (disId: string, payoutRef: string) => {
    commitState(
      (prev) => {
        const target = prev.disbursements.find((d) => d.id === disId);
        if (!target || target.status === 'paid') return prev;
        const today = new Date().toISOString().slice(0, 10);
        const disbursements = prev.disbursements.map((d) =>
          d.id === disId
            ? {
                ...d,
                status: 'paid' as const,
                paidBy: currentUser?.fullNameEn,
                paidAt: today,
                payoutRef,
              }
            : d
        );
        const updated = disbursements.find((d) => d.id === disId);
        if (updated) persistCollectionDoc('disbursements', updated);

        let nextAssets = prev.assets;
        if (target.category === 'asset_purchase') {
          const existingAsset =
            target.assetId && target.assetId !== 'new'
              ? prev.assets.find((a) => a.id === target.assetId)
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
            const updatedAsset: EdirAsset = {
              ...existingAsset,
              totalQuantity: nextTotalQty,
              availableQuantity: nextAvailQty,
              unitValue: nextUnitValue,
            };
            persistCollectionDoc('assets', updatedAsset);
            nextAssets = prev.assets.map((a) =>
              a.id === updatedAsset.id ? updatedAsset : a
            );
          } else {
            const qty = Math.max(1, target.assetQuantity || 1);
            const newAsset: EdirAsset = {
              id:
                target.assetId && target.assetId !== 'new'
                  ? target.assetId
                  : `ast-${Date.now()}`,
              nameAm: target.assetNameAm || target.benefitType,
              nameEn: target.assetNameEn || target.benefitType,
              category: target.assetCategory || 'other',
              totalQuantity: qty,
              availableQuantity: qty,
              conditionSummaryAm: 'በወጪ ግዥ የተመዘገበ',
              conditionSummaryEn: 'Recorded via paid purchase expense',
              unitValue: target.amount / qty,
            };
            persistCollectionDoc('assets', newAsset);
            nextAssets = [...prev.assets, newAsset];
          }
        }

        return { ...prev, disbursements, assets: nextAssets };
      },
      {
        action: 'DISBURSEMENT_PAID',
        module: 'Finance',
        details: `Cashier executed disbursement ${disId} (Ref: ${payoutRef}).`,
      }
    );
  };

  const handleVerifyReceipt = (
    receiptId: string,
    decision: 'verified' | 'rejected',
    note?: string
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const isVc = currentUser?.role === 'vice_chairman';
    const existingReceipt = state.paymentReceipts.find((r) => r.id === receiptId);
    let receiptNotif: EdirNotification | null = null;
    if (existingReceipt) {
      receiptNotif = {
        id: `notif-rec-${Date.now()}`,
        recipientMemberId: existingReceipt.memberId,
        category: 'receipt_status',
        priority: decision === 'rejected' ? 'urgent' : 'normal',
        titleAm:
          decision === 'verified'
            ? `የክፍያ ደረሰኝ ተረጋግጧል (${formatETB(existingReceipt.amount, 'am')})`
            : `የክፍያ ደረሰኝ ተመልሷል (${formatETB(existingReceipt.amount, 'am')})`,
        titleEn:
          decision === 'verified'
            ? `Payment Receipt Verified (${formatETB(existingReceipt.amount, 'en')})`
            : `Payment Receipt Rejected (${formatETB(existingReceipt.amount, 'en')})`,
        bodyAm:
          decision === 'verified'
            ? `በ ${existingReceipt.channel} (Ref: ${existingReceipt.referenceNumber}) የላኩት ክፍያ በመዝገብዎ ላይ ተካቷል።`
            : `በ ${existingReceipt.channel} (Ref: ${existingReceipt.referenceNumber}) የላኩት ደረሰኝ አልጸደቀም።${note ? ` ምክንያት: ${note}` : ''}`,
        bodyEn:
          decision === 'verified'
            ? `Your ${existingReceipt.channel} receipt (Ref: ${existingReceipt.referenceNumber}) has been verified and credited to your ledger.`
            : `Your ${existingReceipt.channel} receipt (Ref: ${existingReceipt.referenceNumber}) was rejected.${note ? ` Note: ${note}` : ''}`,
        createdAt: today,
        createdBy: currentUser?.fullNameEn || 'Cashier',
        actorRole: currentUser?.role,
        readByMemberIds: [],
        actionTab: 'pay_receipt',
      };
      dispatchInAppAndPushNotification(receiptNotif);
    }

    commitState(
      (prev) => {
        const target = prev.paymentReceipts.find((r) => r.id === receiptId);
        const paymentReceipts = prev.paymentReceipts.map((r) =>
          r.id === receiptId
            ? {
                ...r,
                status: decision,
                reviewerNote: note,
                reviewedBy: currentUser?.fullNameEn,
                reviewedAt: today,
                ...(isVc
                  ? {
                      authorizedByVc: currentUser?.fullNameEn,
                      authorizedAtVc: today,
                    }
                  : {}),
              }
            : r
        );
        const updatedRec = paymentReceipts.find((r) => r.id === receiptId);
        if (updatedRec) persistCollectionDoc('paymentReceipts', updatedRec);

        let members = prev.members;
        let specialContributions = prev.specialContributions;

        if (decision === 'verified' && target && target.status !== 'verified') {
          const effConfig = getEffectiveBillingConfig(prev.billingConfig);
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
            members = prev.members.map((m) => {
              if (m.id !== target.memberId) return m;
              const ledger = getMemberContributionLedger(m, effConfig);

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
              const updatedMem: MemberRecord = {
                ...m,
                contributions: ledger,
                paidMonths: updatedPaidMonths,
              };
              persistCollectionDoc('members', updatedMem);
              return updatedMem;
            });
          }

          const specialIds = Array.from(
            new Set([
              ...lineItems
                .filter(
                  (it) =>
                    it.paymentType === 'special' && it.specialContributionId
                )
                .map((it) => it.specialContributionId as string),
              ...(target.specialContributionId
                ? [target.specialContributionId]
                : []),
            ])
          );

          if (specialIds.length > 0) {
            specialContributions = prev.specialContributions.map((sc) => {
              if (!specialIds.includes(sc.id)) return sc;
              const updatedSc = {
                ...sc,
                paidMemberIds: Array.from(
                  new Set([...sc.paidMemberIds, target.memberId])
                ),
              };
              persistCollectionDoc('specialContributions', updatedSc);
              return updatedSc;
            });
          }
        }
        return {
          ...prev,
          paymentReceipts,
          members,
          specialContributions,
          notifications: receiptNotif
            ? [receiptNotif, ...(prev.notifications || [])]
            : prev.notifications,
        };
      },
      {
        action:
          decision === 'verified'
            ? isVc
              ? 'RECEIPT_AUTHORIZED_BY_VC'
              : 'RECEIPT_VERIFIED'
            : 'RECEIPT_REJECTED',
        module: 'Finance',
        details: `${
          isVc ? 'Vice Chairman' : 'Cashier'
        } ${decision} receipt ${receiptId}.`,
      }
    );
  };

  const handleCreateSpecialContribution = (
    payload: Omit<SpecialContribution, 'id' | 'createdAt' | 'paidMemberIds'>
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const newSc: SpecialContribution = {
      ...payload,
      id: `spec-${Date.now()}`,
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
    persistCollectionDoc('specialContributions', newSc);
    dispatchInAppAndPushNotification(notif);
    commitState(
      (prev) => ({
        ...prev,
        specialContributions: [newSc, ...prev.specialContributions],
        notifications: [notif, ...(prev.notifications || [])],
      }),
      {
        action: 'SPECIAL_CONTRIBUTION_CREATED',
        module: 'Finance',
        details: `Published ${payload.category} contribution: ${payload.titleEn} (${payload.amount} ETB).`,
      }
    );
  };

  const handleSaveReconciliation = (
    payload: Omit<BankReconciliation, 'id' | 'createdAt'>
  ) => {
    const newRecon: BankReconciliation = {
      ...payload,
      id: `recon-${Date.now()}`,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    persistCollectionDoc('reconciliations', newRecon);
    commitState(
      (prev) => ({
        ...prev,
        reconciliations: [newRecon, ...prev.reconciliations],
      }),
      {
        action: 'BANK_RECONCILIATION_LOGGED',
        module: 'Finance',
        details: `Bank=${payload.bankStatementBalance} ETB vs System=${payload.systemCalculatedBalance} ETB (Variance: ${payload.variance} ETB).`,
      }
    );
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

    const newLog: AssetMovementLog = {
      id: `alog-${Date.now()}`,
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
    persistCollectionDoc('assetLogs', newLog);

    commitState(
      (prev) => {
        const assets = prev.assets.map((a) => {
          if (a.id !== assetId) return a;
          const nextAvail =
            action === 'issued'
              ? Math.max(0, a.availableQuantity - payload.quantity)
              : Math.min(a.totalQuantity, a.availableQuantity + payload.quantity);
          const updatedAsset = { ...a, availableQuantity: nextAvail };
          persistCollectionDoc('assets', updatedAsset);
          return updatedAsset;
        });

        let requests = prev.requests;
        if (payload.requestId) {
          requests = prev.requests.map((r) => {
            if (r.id !== payload.requestId) return r;
            const updatedReq = {
              ...r,
              status:
                action === 'issued'
                  ? ('issued' as const)
                  : ('returned' as const),
            };
            persistCollectionDoc('requests', updatedReq);
            return updatedReq;
          });
        }

        return {
          ...prev,
          assets,
          requests,
          assetLogs: [newLog, ...prev.assetLogs],
        };
      },
      {
        action: action === 'issued' ? 'ASSET_ISSUED' : 'ASSET_RETURNED',
        module: 'Operations & Property',
        details: `${action.toUpperCase()} ${payload.quantity} × ${asset.nameEn} (${member.fullNameEn}).`,
      }
    );
  };

  const handleAddAsset = (payload: Omit<EdirAsset, 'id'>) => {
    const newAsset: EdirAsset = {
      ...payload,
      id: `ast-${Date.now()}`,
    };
    persistCollectionDoc('assets', newAsset);
    commitState(
      (prev) => ({ ...prev, assets: [...prev.assets, newAsset] }),
      {
        action: 'ASSET_ADDED',
        module: 'Operations & Property',
        details: `Added ${payload.totalQuantity} × ${payload.nameEn}.`,
      }
    );
  };

  const handleCreateMeeting = (
    payload: Omit<MeetingSession, 'id' | 'qrCodeValue' | 'createdAt' | 'status'>
  ) => {
    if (!currentUser || currentUser.role !== 'chairman') return;
    const id = `mtg-${Date.now()}`;
    const today = new Date().toISOString().slice(0, 10);
    const newMtg: MeetingSession = {
      ...payload,
      id,
      status: 'active',
      qrCodeValue: `EAW-MEETING:${id}:${payload.date}`,
      createdAt: today,
    };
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
    persistCollectionDoc('meetings', newMtg);
    broadcastLiveAlert('meeting', newMtg as unknown as Record<string, unknown>);
    dispatchInAppAndPushNotification(notif);
    commitState(
      (prev) => ({
        ...prev,
        meetings: [
          newMtg,
          ...prev.meetings.map((m) => ({ ...m, status: 'closed' as const })),
        ],
        notifications: [notif, ...(prev.notifications || [])],
      }),
      {
        action: 'MEETING_INITIATED',
        module: 'Operations & Meetings',
        details: `Initiated meeting "${payload.titleEn}" on ${payload.date}.`,
      }
    );
  };

  const handleCloseMeeting = (meetingId: string) => {
    if (!currentUser || currentUser.role !== 'chairman') return;
    commitState(
      (prev) => {
        const meetings = prev.meetings.map((m) =>
          m.id === meetingId ? { ...m, status: 'closed' as const } : m
        );
        const updated = meetings.find((m) => m.id === meetingId);
        if (updated) persistCollectionDoc('meetings', updated);
        return { ...prev, meetings };
      },
      {
        action: 'MEETING_CLOSED',
        module: 'Operations & Meetings',
        details: `Closed meeting ${meetingId}.`,
      }
    );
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
    persistCollectionDoc('attendance', rec);
    commitState(
      (prev) => ({
        ...prev,
        attendance: [rec, ...prev.attendance.filter((a) => a.id !== attId)],
      }),
      {
        action: 'ATTENDANCE_MARKED',
        module: 'Operations & Meetings',
        details: `Marked ${m.fullNameEn} as ${status} for meeting ${meetingId}.`,
      }
    );
  };

  const handlePublishAnnouncement = (
    payload: Omit<Announcement, 'id' | 'createdAt'>
  ) => {
    if (!currentUser) return;
    if (payload.category === 'meeting' && currentUser.role !== 'chairman') return;
    const today = new Date().toISOString().slice(0, 10);
    const newAnn: Announcement = {
      ...payload,
      id: `ann-${Date.now()}`,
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
    persistCollectionDoc('announcements', newAnn);
    dispatchInAppAndPushNotification(notif);
    commitState(
      (prev) => ({
        ...prev,
        announcements: [newAnn, ...prev.announcements],
        notifications: [notif, ...(prev.notifications || [])],
      }),
      {
        action: 'ANNOUNCEMENT_PUBLISHED',
        module: 'Info & Communications',
        details: `Published ${payload.priority} ${payload.category} announcement: ${payload.titleEn}.`,
      }
    );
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

      const notif: EdirNotification = {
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
      persistCollectionDoc('notifications', notif);
      broadcastLiveAlert('notification', notif as unknown as Record<string, unknown>);
      return notif;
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

    commitState(
      (prev) => ({
        ...prev,
        notifications: [...batchNotifs, ...(prev.notifications || [])],
      }),
      {
        action: 'IN_APP_PAYMENT_REMINDERS_SENT',
        module: 'Finance & Notifications',
        details: `Sent in-app & push payment/penalty reminders to ${batchNotifs.length} member(s) (zero email).`,
      }
    );
    return batchNotifs.length;
  };

  const handleMarkNotificationRead = (notifId: string, isSynthetic: boolean) => {
    if (!currentUser) return;
    if (isSynthetic) {
      markLocalNotifRead(currentUser.id, notifId);
      setState((prev) => ({ ...prev }));
      return;
    }
    markLocalNotifRead(currentUser.id, notifId);
    setState((prev) => {
      const notifications = (prev.notifications || []).map((n) => {
        if (n.id !== notifId) return n;
        if (n.readByMemberIds?.includes(currentUser.id)) return n;
        const updated: EdirNotification = {
          ...n,
          readByMemberIds: [...(n.readByMemberIds || []), currentUser.id],
        };
        persistCollectionDoc('notifications', updated);
        return updated;
      });
      const next = { ...prev, notifications };
      saveCachedState(next);
      return next;
    });
  };

  const handleMarkAllNotificationsRead = (items: FeedNotificationItem[]) => {
    if (!currentUser) return;
    markAllLocalNotifsRead(
      currentUser.id,
      items.map((i) => i.id)
    );
    const persistedIds = new Set(
      items.filter((i) => !i.isSynthetic).map((i) => i.id)
    );
    setState((prev) => {
      const notifications = (prev.notifications || []).map((n) => {
        if (!persistedIds.has(n.id)) return n;
        if (n.readByMemberIds?.includes(currentUser.id)) return n;
        const updated: EdirNotification = {
          ...n,
          readByMemberIds: [...(n.readByMemberIds || []), currentUser.id],
        };
        persistCollectionDoc('notifications', updated);
        return updated;
      });
      const next = { ...prev, notifications };
      saveCachedState(next);
      return next;
    });
  };

  const handleUploadDocument = (
    payload: Omit<DocumentArchiveItem, 'id' | 'uploadedAt'>
  ) => {
    const newDoc: DocumentArchiveItem = {
      ...payload,
      id: `doc-${Date.now()}`,
      uploadedAt: new Date().toISOString().slice(0, 10),
    };
    persistCollectionDoc('documents', newDoc);
    commitState(
      (prev) => ({ ...prev, documents: [newDoc, ...prev.documents] }),
      {
        action: 'DOCUMENT_UPLOADED',
        module: 'Info & Archive',
        details: `Uploaded ${payload.docType} document: ${payload.titleEn}.`,
      }
    );
  };

  const handleCreatePoll = (
    payload: Omit<EdirPoll, 'id' | 'createdAt' | 'status'>
  ) => {
    const newPoll: EdirPoll = {
      ...payload,
      id: `poll-${Date.now()}`,
      status: 'open',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    persistCollectionDoc('polls', newPoll);
    commitState(
      (prev) => ({ ...prev, polls: [newPoll, ...prev.polls] }),
      {
        action: 'POLL_CREATED',
        module: 'PR & Member Voting',
        details: `Created ${payload.pollType} poll: ${payload.titleEn}.`,
      }
    );
  };

  const handleTogglePollStatus = (
    pollId: string,
    nextStatus: EdirPoll['status']
  ) => {
    commitState(
      (prev) => {
        const polls = prev.polls.map((p) =>
          p.id === pollId ? { ...p, status: nextStatus } : p
        );
        const updated = polls.find((p) => p.id === pollId);
        if (updated) persistCollectionDoc('polls', updated);
        return { ...prev, polls };
      },
      {
        action: 'POLL_STATUS_UPDATED',
        module: 'PR & Member Voting',
        details: `Updated poll ${pollId} status to ${nextStatus}.`,
      }
    );
  };

  const handleCastVote = (pollId: string, optionId: string) => {
    if (!currentUser || currentUser.accessStatus !== 'active') return;
    commitState(
      (prev) => {
        const polls = prev.polls.map((p) => {
          if (p.id !== pollId || p.status !== 'open') return p;
          const alreadyVoted = p.options.some((o) =>
            o.voterIds.includes(currentUser.id)
          );
          if (alreadyVoted) return p;
          const updatedPoll: EdirPoll = {
            ...p,
            options: p.options.map((o) =>
              o.id === optionId
                ? { ...o, voterIds: [...o.voterIds, currentUser.id] }
                : o
            ),
          };
          persistCollectionDoc('polls', updatedPoll);
          return updatedPoll;
        });
        return { ...prev, polls };
      },
      {
        action: 'MEMBER_VOTE_CAST',
        module: 'Member Voting',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) cast vote in poll ${pollId}.`,
      }
    );
  };

  const handleResolveEmergency = (
    emgId: string,
    status: 'acknowledged' | 'resolved'
  ) => {
    commitState(
      (prev) => {
        const emergencies = prev.emergencies.map((e) =>
          e.id === emgId ? { ...e, status } : e
        );
        const updated = emergencies.find((e) => e.id === emgId);
        if (updated) persistCollectionDoc('emergencies', updated);
        return { ...prev, emergencies };
      },
      {
        action: 'EMERGENCY_UPDATED',
        module: 'Emergency Queue',
        details: `Updated emergency alert ${emgId} to ${status}.`,
      }
    );
  };

  const handleSyncFirebase = async () => {
    const res = await syncFullStateToFirestore(state);
    if (res.ok) {
      setFirebaseStatus({ connected: true });
    } else {
      setFirebaseStatus({ connected: false, note: res.error });
    }
    return res;
  };

  const handleUpdateBillingConfig = (config: BillingConfig) => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    persistBillingConfig(config);
    commitState(
      (prev) => ({ ...prev, billingConfig: config }),
      {
        action: 'SYSTEM_BILLING_CONFIG_UPDATED',
        module: 'IT System Settings',
        details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) updated monthlyFee=${config.monthlyFee} ETB, latePenalty=${config.latePenaltyFee} ETB.`,
      }
    );
  };

  const handleUpdateBenefitRule = (rule: BenefitRule) => {
    if (!isItSystemAdmin(currentUser) || !currentUser) return;
    persistCollectionDoc('benefitRules', rule);
    commitState(
      (prev) => ({
        ...prev,
        benefitRules: prev.benefitRules.map((b) =>
          b.id === rule.id ? rule : b
        ),
      }),
      {
        action: 'BENEFIT_PAYOUT_RULE_UPDATED',
        module: 'IT System Settings',
        details: `Admin ${currentUser.fullNameEn} (${currentUser.memberCode}) updated benefit payout "${rule.categoryEn}" to ${rule.amount} ETB.`,
      }
    );
  };

  const handleUpdateMemberRecord = (
    updated: MemberRecord,
    changeSummary: string
  ) => {
    if (!currentUser) return;
    const isAdmin = isItSystemAdmin(currentUser);
    const isSec = currentUser.role === 'secretary';
    if (!isAdmin && !isSec) return;

    commitState(
      (prev) => {
        const existing = prev.members.find((m) => m.id === updated.id);
        if (!existing) return prev;
        // Enforce RBAC: only IT System Admin may change role, accessStatus, approvalStatus, lock state, or historical contribution ledger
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
        persistCollectionDoc('members', safeMember);
        return {
          ...prev,
          members: prev.members.map((m) =>
            m.id === safeMember.id ? safeMember : m
          ),
        };
      },
      {
        action: 'MEMBER_RECORD_UPDATED',
        module: isAdmin ? 'IT System Admin & Members' : 'Secretary & Members',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) ${changeSummary}`,
      }
    );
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

    void persistDeleteMember(deletedRecord);

    commitState(
      (prev) => {
        if (!prev.members.some((m) => m.id === memberId)) return prev;
        return {
          ...prev,
          members: prev.members.filter((m) => m.id !== memberId),
          deletedMembers: [
            deletedRecord,
            ...(prev.deletedMembers || []).filter((d) => d.id !== memberId),
          ],
        };
      },
      {
        action: 'MEMBER_DELETED',
        module: isAdmin ? 'IT System Admin & Members' : 'Secretary & Members',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) deleted member ${target.fullNameEn} (${target.memberCode})${
          cleanReason ? ` — Reason: ${cleanReason}` : ''
        }.`,
      }
    );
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

    void persistRestoreMember(restoredMember);

    commitState(
      (prev) => ({
        ...prev,
        members: prev.members.some((m) => m.id === memberId)
          ? prev.members
          : [...prev.members, restoredMember],
        deletedMembers: (prev.deletedMembers || []).filter(
          (d) => d.id !== memberId
        ),
      }),
      {
        action: 'MEMBER_RESTORED',
        module: isAdmin ? 'IT System Admin & Members' : 'Secretary & Members',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) restored deleted member ${target.fullNameEn} (${target.memberCode}).`,
      }
    );
  };

  const handlePermanentDeleteMember = (memberId: string) => {
    if (!currentUser || !isItSystemAdmin(currentUser)) return;
    const target = (state.deletedMembers || []).find((m) => m.id === memberId);
    if (!target) return;

    void persistPermanentDeleteMember(memberId);

    commitState(
      (prev) => ({
        ...prev,
        deletedMembers: (prev.deletedMembers || []).filter(
          (d) => d.id !== memberId
        ),
      }),
      {
        action: 'MEMBER_PERMANENTLY_DELETED',
        module: 'IT System Admin & Members',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) permanently removed deleted member ${target.fullNameEn} (${target.memberCode}).`,
      }
    );
  };

  const handleBulkSaveContributions = (
    updates: { memberId: string; contributions: ContributionLedger }[]
  ) => {
    if (!currentUser || !isItSystemAdmin(currentUser) || updates.length === 0) {
      return;
    }

    const updateMap = new Map(updates.map((u) => [u.memberId, u.contributions]));
    commitState(
      (prev) => {
        const effConfig = getEffectiveBillingConfig(prev.billingConfig);
        const members = prev.members.map((m) => {
          const nextLedger = updateMap.get(m.id);
          if (!nextLedger) return m;
          const updatedMem: MemberRecord = {
            ...m,
            contributions: nextLedger,
            paidMonths: derivePaidMonthsFromLedger(nextLedger, effConfig),
          };
          persistCollectionDoc('members', updatedMem);
          return updatedMem;
        });
        return { ...prev, members };
      },
      {
        action: 'BULK_CONTRIBUTIONS_UPDATED',
        module: 'Contributions & Ledger',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) updated contributions for ${updates.length} member(s).`,
      }
    );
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

    setState(nextState);
    saveCachedState(nextState);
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
    const newlyCreatedForHash: MemberRecord[] = [];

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
          residenceCityAm: mf.city && row.residenceCityAm
            ? row.residenceCityAm
            : existing.residenceCityAm,
          residenceCityEn: mf.city && row.residenceCityEn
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
        persistCollectionDoc('members', patched);
        updatedCount++;
        continue;
      }

      maxCodeNum++;
      const assignedCode =
        row.memberCode && /^EAW-\d+$/i.test(row.memberCode.trim())
          ? row.memberCode.trim().toUpperCase()
          : `EAW-${String(maxCodeNum).padStart(3, '0')}`;
      const id = `mem-mig-${Date.now()}-${idx}`;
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
        id,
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
        qrToken: `EAW-ID:${assignedCode}:${id}`,
        mustChangePassword: true,
        defaultTempPassword: DEFAULT_TEMP_PASSWORD,
        legacyPaidBalance: row.legacyPaidBalance || 0,
        legacyBalanceDueAdjustment: row.legacyBalanceDueAdjustment || 0,
        legacyImportNote:
          row.legacyImportNote || `Migrated on ${nowDate}`,
      };
      updatedMembersList.push(created);
      newlyCreatedForHash.push(created);
      persistCollectionDoc('members', created);
      importedCount++;
    }

    if (newlyCreatedForHash.length > 0) {
      hashPassword(DEFAULT_TEMP_PASSWORD).then((digest) => {
        const createdIds = new Set(newlyCreatedForHash.map((m) => m.id));
        setState((prev) => {
          const members = prev.members.map((m) => {
            if (!createdIds.has(m.id)) return m;
            const withHash = { ...m, passwordHash: digest };
            persistCollectionDoc('members', withHash);
            return withHash;
          });
          const next = { ...prev, members };
          saveCachedState(next);
          return next;
        });
      });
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
    persistBillingConfig(nextBillingConfig);

    commitState(
      (prev) => ({
        ...prev,
        members: updatedMembersList,
        billingConfig: nextBillingConfig,
      }),
      {
        action: 'EXCEL_LEGACY_MIGRATION',
        module: 'IT System Admin & Migration',
        details: `Migrated historical Excel/CSV records: imported=${importedCount}, updated=${updatedCount}, skipped=${skippedCount}.`,
      }
    );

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
    persistBillingConfig(nextBillingConfig);
    commitState(
      (prev) => ({ ...prev, billingConfig: nextBillingConfig }),
      {
        action: 'SYSTEM_GO_LIVE_ACTIVATED',
        module: 'IT System Admin & Go-Live',
        details: `${currentUser.fullNameEn} (${currentUser.memberCode}) certified readiness and marked system LIVE at ${nowStamp}.`,
      }
    );
  };

  // ============================================================================
  // RENDER LOGIN IF NOT SIGNED IN
  // ============================================================================
  if (!currentUser) {
    return (
      <LoginView
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'am' ? 'en' : 'am'))}
        members={state.members}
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
              <PWAInstallButton lang={lang} variant="darkHeader" />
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
              <button
                type="button"
                onClick={() => setLang((l) => (l === 'am' ? 'en' : 'am'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#064E3B] bg-[#F59E0B] hover:bg-[#D97706] hover:text-white rounded-lg cursor-pointer whitespace-nowrap transition-colors"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{COPY[lang].languageToggle}</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                title={COPY[lang].signOut}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white/90 hover:text-white bg-white/10 hover:bg-red-600/80 border border-white/15 rounded-lg cursor-pointer whitespace-nowrap transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">{COPY[lang].signOut}</span>
              </button>
            </div>

            {/* Mobile Hamburger Menu Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle Menu"
              className="lg:hidden inline-flex items-center justify-center p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Responsive Mobile Brand Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-[#064E3B] border-t border-white/15 px-4 py-4 space-y-4">
            {/* Mobile User Name Card */}
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/10 border border-white/15">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-[#F59E0B] text-[#064E3B] text-sm font-bold flex items-center justify-center shrink-0">
                  {userDisplayName.charAt(0)}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">
                    {userDisplayName}
                  </p>
                  <p className="text-[11px] text-[#F59E0B] truncate">
                    {ROLE_LABELS[currentUser.role][lang]} · {currentUser.memberCode}
                  </p>
                </div>
              </div>
            </div>

            {/* Mobile Module Buttons */}
            <div className="grid grid-cols-2 gap-2">
              {isCommitteeUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPersonalPortal(false);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center justify-center gap-2 px-3 py-3 text-xs font-bold rounded-xl cursor-pointer ${
                      !showPersonalPortal
                        ? 'bg-[#F59E0B] text-[#064E3B]'
                        : 'bg-white/10 text-white border border-white/15'
                    }`}
                  >
                    {committeeMeta.icon}
                    <span>{committeeMeta.label}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPersonalPortal(true);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center justify-center gap-2 px-3 py-3 text-xs font-bold rounded-xl cursor-pointer ${
                      showPersonalPortal
                        ? 'bg-[#F59E0B] text-[#064E3B]'
                        : 'bg-white/10 text-white border border-white/15'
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
                      onClick={() => {
                        setMemberPortalTab(mod.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex items-center justify-center gap-2 px-3 py-3 text-xs font-bold rounded-xl cursor-pointer ${
                        active
                          ? 'bg-[#F59E0B] text-[#064E3B]'
                          : 'bg-white/10 text-white border border-white/15'
                      }`}
                    >
                      {mod.icon}
                      <span>{mod.label}</span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Mobile Utility Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/15">
              <PWAInstallButton lang={lang} variant="darkHeader" />
              <button
                type="button"
                onClick={() => {
                  setForcePasswordChange(false);
                  setShowChangePassword(true);
                  setMobileMenuOpen(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-white/10 border border-white/15 rounded-lg cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#F59E0B]" />
                <span>{COPY[lang].changePassword}</span>
              </button>
              <button
                type="button"
                onClick={() => setLang((l) => (l === 'am' ? 'en' : 'am'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#064E3B] bg-[#F59E0B] rounded-lg cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{COPY[lang].languageToggle}</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600/80 rounded-lg cursor-pointer ml-auto"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{COPY[lang].signOut}</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Single-Owner Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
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
          <div className="flex items-center gap-2 text-xs font-mono text-slate-600 shrink-0">
            <span className="font-bold text-[#064E3B]">{userDisplayName}</span>
            <span aria-hidden="true">·</span>
            <span>{currentUser.memberCode}</span>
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
