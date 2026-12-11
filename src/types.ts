export type Language = 'am' | 'en';

export type Role =
  | 'chairman'
  | 'vice_chairman'
  | 'secretary'
  | 'cashier'
  | 'auditor'
  | 'pr'
  | 'committee'
  | 'member';

export type AccessStatus = 'active' | 'pending' | 'suspended';

export type ResidenceZone = 'aleta_wondo' | 'outside';

export type MemberApprovalStatus = 'pending_chairman' | 'approved' | 'rejected';

export interface FamilyMember {
  id: string;
  fullNameAm: string;
  fullNameEn: string;
  relationship: 'spouse' | 'child' | 'parent' | 'sibling' | 'dependent';
  age: number;
  notes?: string;
}

export interface MemberRecord {
  id: string;
  memberCode: string; // e.g., EAW-001
  fullNameAm: string;
  fullNameEn: string;
  email: string;
  phone: string;
  role: Role;
  accessStatus: AccessStatus;
  approvalStatus: MemberApprovalStatus;
  residenceZone: ResidenceZone;
  residenceCityAm: string;
  residenceCityEn: string;
  kebele?: string;
  joinedDate: string; // YYYY-MM-DD
  paidMonths: string[]; // ['2026-07', '2026-08', ...]
  familyMembers: FamilyMember[];
  registeredBy: string;
  approvedBy?: string;
  photoUrl?: string;
  qrToken: string;
  googleEmail?: string;
  googleAdminPermission?: boolean;
  isItAdmin?: boolean;
  locked?: boolean;
  passwordHash?: string;
  mustChangePassword?: boolean;
  defaultTempPassword?: string;
  lastPasswordResetAt?: string;
  lastPasswordResetBy?: string;
  legacyPaidBalance?: number;
  legacyBalanceDueAdjustment?: number;
  legacyImportNote?: string;
  contributions?: ContributionLedger;
}

export interface DeletedMemberRecord extends MemberRecord {
  deletedAt: string;
  deletedBy: string;
  deleteReason?: string;
}

export type ContributionStatus = 'paid_full' | 'partial' | 'unpaid';

export interface ContributionLedger {
  foundingPaid: number;
  tentPaid: number;
  chairPaid: number;
  tentTargetOverride?: number;
  chairTargetOverride?: number;
  monthlyPayments: Record<string, number>;
  lastUpdatedAt?: string;
}

export interface MonthlyRatePeriod {
  id: string;
  labelAm: string;
  labelEn: string;
  startMonthKey: string; // e.g. 'EC-2017-04'
  endMonthKey?: string; // inclusive, e.g. 'EC-2017-12'; omitted = onwards
  monthlyRate: number;
}

export interface ContributionTargets {
  foundingFee: number; // 1000 ETB
  tentFee: number; // 3000 ETB
  chairFee: number; // 1300 ETB
}

export interface SpecialContribution {
  id: string;
  category: 'wedding' | 'bereavement' | 'chairs' | 'tents' | 'other';
  titleAm: string;
  titleEn: string;
  amount: number;
  dueDate: string;
  createdAt: string;
  createdBy: string;
  paidMemberIds: string[];
}

export type SinglePaymentType =
  | 'monthly'
  | 'founding'
  | 'tent'
  | 'chair'
  | 'special'
  | 'penalty_settlement';

export interface PaymentLineItem {
  paymentType: SinglePaymentType;
  amount: number;
  targetMonths?: string[];
  specialContributionId?: string;
}

export interface ReceiptAttachmentItem {
  id: string;
  fileName: string;
  dataUrl: string;
  fileHash?: string;
  channel: 'CBE' | 'Coop';
  referenceNumber: string;
  paymentDate: string;
  receiptTotalAmount?: number;
  transferredAmount?: number;
  bankCommission?: number;
  extractedTransactionId?: string;
  extractedReferenceNumber?: string;
  extractedPayerName?: string;
  extractedPayeeName?: string;
  extractedPayeeAccount?: string;
  extractedPaymentDate?: string;
}

export interface PaymentReceipt {
  id: string;
  memberId: string;
  memberCode: string;
  memberNameAm: string;
  memberNameEn: string;
  paymentType: SinglePaymentType | 'combined';
  items?: PaymentLineItem[];
  targetMonths?: string[];
  specialContributionId?: string;
  amount: number;
  receiptTotalAmount?: number;
  bankCommissionAmount?: number;
  penaltyIncluded: number;
  channel: 'CBE' | 'Coop';
  referenceNumber: string;
  paymentDate: string;
  receiptFileName?: string;
  receiptDataUrl?: string;
  fileHash?: string;
  attachments?: ReceiptAttachmentItem[];
  extractedAmount?: number;
  extractedTransactionId?: string;
  extractedReferenceNumber?: string;
  extractedPayerName?: string;
  extractedPayeeName?: string;
  extractedPayeeAccount?: string;
  extractedPaymentDate?: string;
  status: 'pending' | 'verified' | 'rejected';
  reviewerNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  authorizedByVc?: string;
  authorizedAtVc?: string;
  submittedAt: string;
}

export interface BenefitRule {
  id: string;
  categoryAm: string;
  categoryEn: string;
  descriptionAm: string;
  descriptionEn: string;
  amount: number;
  eligibilityNoteAm: string;
  eligibilityNoteEn: string;
}

export type DisbursementCategory = 'benefit' | 'asset_purchase' | 'misc_expense';

export interface DisbursementRequest {
  id: string;
  memberId: string;
  memberNameAm: string;
  memberNameEn: string;
  category?: DisbursementCategory;
  benefitType: string;
  reasonAm: string;
  reasonEn: string;
  amount: number;
  assetId?: string;
  assetNameAm?: string;
  assetNameEn?: string;
  assetCategory?: EdirAsset['category'];
  assetQuantity?: number;
  requestedBy?: string;
  requestedByRole?: Role;
  status: 'pending_vice_chairman' | 'authorized_for_cashier' | 'paid' | 'rejected';
  createdAt: string;
  authorizedBy?: string;
  authorizedAt?: string;
  paidBy?: string;
  paidAt?: string;
  payoutRef?: string;
  rejectionNote?: string;
}

export interface EdirRequest {
  id: string;
  memberId: string;
  memberCode: string;
  memberNameAm: string;
  memberNameEn: string;
  requestType: 'property' | 'support' | 'inquiry';
  assetId?: string;
  assetNameAm?: string;
  assetNameEn?: string;
  quantity?: number;
  neededFrom?: string;
  neededUntil?: string;
  subjectAm: string;
  subjectEn: string;
  details: string;
  status:
    | 'submitted'
    | 'vice_chairman_reviewed'
    | 'chairman_approved'
    | 'issued'
    | 'returned'
    | 'rejected';
  createdAt: string;
  viceChairmanNote?: string;
  chairmanNote?: string;
  reviewedByVc?: string;
  approvedByChairman?: string;
}

export interface EdirAsset {
  id: string;
  nameAm: string;
  nameEn: string;
  category: 'tent' | 'chair' | 'utensil' | 'audio' | 'other';
  totalQuantity: number;
  availableQuantity: number;
  conditionSummaryAm: string;
  conditionSummaryEn: string;
  unitValue: number;
}

export interface AssetMovementLog {
  id: string;
  assetId: string;
  assetNameAm: string;
  assetNameEn: string;
  requestId?: string;
  memberId: string;
  memberNameAm: string;
  memberNameEn: string;
  quantity: number;
  action: 'issued' | 'returned';
  date: string;
  expectedReturnDate?: string;
  condition?: 'good' | 'damaged';
  notes: string;
  recordedBy: string;
}

export interface MeetingSession {
  id: string;
  titleAm: string;
  titleEn: string;
  date: string;
  time: string;
  venueAm: string;
  venueEn: string;
  status: 'active' | 'closed';
  qrCodeValue: string;
  createdBy: string;
  createdAt: string;
}

export interface AttendanceRecord {
  id: string;
  meetingId: string;
  memberId: string;
  memberCode: string;
  memberNameAm: string;
  memberNameEn: string;
  residenceZone: ResidenceZone;
  status: 'present' | 'absent' | 'exempt';
  method?: 'qr_scan' | 'manual' | 'auto_exempt';
  checkedInAt?: string;
  checkedInBy?: string;
}

export interface Announcement {
  id: string;
  category: 'general' | 'bereavement' | 'celebration' | 'meeting' | 'financial';
  priority: 'normal' | 'urgent';
  titleAm: string;
  titleEn: string;
  bodyAm: string;
  bodyEn: string;
  authorName: string;
  authorRole: Role;
  createdAt: string;
}

export interface CommitteeDirective {
  id: string;
  titleAm: string;
  titleEn: string;
  instructionAm: string;
  instructionEn: string;
  targetRole: Role | 'all_committee';
  issuedBy: string;
  issuedAt: string;
  status: 'open' | 'acknowledged';
}

export interface EmergencyAlert {
  id: string;
  memberId: string;
  memberCode: string;
  memberNameAm: string;
  memberNameEn: string;
  phone: string;
  emergencyType: 'bereavement' | 'medical' | 'urgent_support';
  relationAffected: string;
  location: string;
  message: string;
  status: 'active' | 'acknowledged' | 'resolved';
  createdAt: string;
}

export interface DocumentArchiveItem {
  id: string;
  titleAm: string;
  titleEn: string;
  docType: 'bylaws' | 'minutes' | 'financial' | 'policy' | 'legacy_import';
  year: string;
  fileName: string;
  fileSizeLabel: string;
  fileDataUrl?: string;
  textPreview?: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface BankReconciliation {
  id: string;
  reconciliationDate: string;
  periodLabel: string;
  systemCalculatedBalance: number;
  bankStatementBalance: number;
  variance: number;
  bankName: string;
  accountLast4: string;
  notes: string;
  reconciledBy: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId?: string;
  actorName: string;
  actorRole: Role;
  action: string;
  module: string;
  details: string;
  timestamp: string;
}

export interface PollOption {
  id: string;
  labelAm: string;
  labelEn: string;
  voterIds: string[];
}

export interface EdirPoll {
  id: string;
  pollType: 'decision' | 'election';
  titleAm: string;
  titleEn: string;
  descriptionAm: string;
  descriptionEn: string;
  options: PollOption[];
  status: 'open' | 'closed';
  closesAt: string;
  createdBy: string;
  createdAt: string;
}

export interface GoLiveMeta {
  isLive: boolean;
  initialCommitteeSeeded?: boolean;
  testDataClearedAt?: string;
  testDataClearedBy?: string;
  legacyMigratedAt?: string;
  legacyMigratedCount?: number;
  wentLiveAt?: string;
  wentLiveBy?: string;
}

export interface EdirNotification {
  id: string;
  recipientMemberId: string | 'all_members' | 'all_committee' | Role;
  category:
    | 'payment_reminder'
    | 'penalty_alert'
    | 'receipt_status'
    | 'announcement'
    | 'meeting'
    | 'directive'
    | 'emergency';
  priority: 'normal' | 'urgent';
  titleAm: string;
  titleEn: string;
  bodyAm: string;
  bodyEn: string;
  createdAt: string;
  createdBy: string;
  actorRole?: Role;
  readByMemberIds: string[];
  actionTab?: 'status_id' | 'pay_receipt' | 'family_requests' | 'records_alerts';
}

export interface BillingConfig {
  monthlyFee: number;
  latePenaltyFee: number;
  penaltyStartMonthKey?: string; // Default: 'EC-2019-01' (Grace period through Nehase 2018 E.C.)
  autoPenaltyEnabled?: boolean; // Default: true
  activeBillingMonths: string[]; // e.g., ['EC-2017-04', ..., 'EC-2019-03']
  openingBalance: number;
  cbeAccountNumber?: string;
  cbeAccountName?: string;
  coopAccountNumber?: string;
  contributionTargets?: ContributionTargets;
  rateTimeline?: MonthlyRatePeriod[];
  goLiveMeta?: GoLiveMeta;
}

export interface EdirState {
  members: MemberRecord[];
  deletedMembers: DeletedMemberRecord[];
  specialContributions: SpecialContribution[];
  paymentReceipts: PaymentReceipt[];
  benefitRules: BenefitRule[];
  disbursements: DisbursementRequest[];
  requests: EdirRequest[];
  assets: EdirAsset[];
  assetLogs: AssetMovementLog[];
  meetings: MeetingSession[];
  attendance: AttendanceRecord[];
  announcements: Announcement[];
  directives: CommitteeDirective[];
  emergencies: EmergencyAlert[];
  documents: DocumentArchiveItem[];
  reconciliations: BankReconciliation[];
  auditLogs: AuditLogEntry[];
  polls: EdirPoll[];
  notifications: EdirNotification[];
  billingConfig: BillingConfig;
}

export interface ClearTestDataOptions {
  removeNonCommitteeMembers: boolean;
  resetOpeningBalance?: number;
}

export interface ExcelMigrationRowInput {
  memberCode?: string;
  fullNameAm: string;
  fullNameEn: string;
  phone: string;
  email: string;
  residenceZone: ResidenceZone;
  residenceCityAm: string;
  residenceCityEn: string;
  kebele?: string;
  joinedDate?: string;
  paidMonths?: string[];
  legacyPaidBalance?: number;
  legacyBalanceDueAdjustment?: number;
  legacyImportNote?: string;
  familyMembers?: FamilyMember[];
  foundingPaid?: number;
  tentPaid?: number;
  chairPaid?: number;
  paid2017Monthly?: number;
  paid2018Monthly?: number;
  monthlyPayments?: Record<string, number>;
  mappedFields?: {
    foundingPaid?: boolean;
    tentPaid?: boolean;
    chairPaid?: boolean;
    paid2017Monthly?: boolean;
    paid2018Monthly?: boolean;
    paidMonths?: boolean;
    legacyPaidBalance?: boolean;
    legacyBalanceDueAdjustment?: boolean;
    phone?: boolean;
    email?: boolean;
    residenceZone?: boolean;
    city?: boolean;
    kebele?: boolean;
    joinedDate?: boolean;
    familyMembers?: boolean;
    legacyImportNote?: boolean;
  };
}

export interface ExcelMigrationResult {
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
}

