import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { ref as rtdbRef, set as rtdbSet, onValue } from 'firebase/database';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, rtdb, storage } from '../firebase';
import {
  DEFAULT_CONTRIBUTION_TARGETS,
  DEFAULT_EC_ACTIVE_MONTHS,
  DEFAULT_RATE_TIMELINE,
  INITIAL_EDIR_STATE,
} from '../data/seedData';
import {
  AuditLogEntry,
  DeletedMemberRecord,
  EdirState,
  MemberRecord,
  Role,
} from '../types';

const LOCAL_CACHE_KEY = 'aleta_wondo_edir_state_v1';
const DELETED_IDS_CACHE_KEY = 'aleta_wondo_deleted_ids_v1';
const LEGACY_CSV_V2_CACHE_FLAG = 'aleta_wondo_csv_v2_imported';
const LEGACY_ENAGU_PAYMENTS_CACHE_FLAG = 'aleta_wondo_enagu_2017_2019_v1';
const CSV_AND_PAYMENTS_PURGED_FLAG = 'aleta_wondo_csv_payments_purged_v1';
const KIFYA_2017_2019_V3_FLAG = 'aleta_wondo_kifya_2017_2019_v3_imported';
const TENT_CHAIR_V4_FLAG = 'aleta_wondo_tent_chair_v4_imported';
const OPENING_BALANCE_ZERO_V5_FLAG = 'aleta_wondo_opening_balance_zero_v5';
const ASSET_VALUE_ZERO_V6_FLAG = 'aleta_wondo_asset_value_zero_v6';
const LATE_PENALTY_100_V7_FLAG = 'aleta_wondo_late_penalty_100_v7';

const DEFAULT_SEED_ASSET_IDS = new Set(['ast-1', 'ast-2', 'ast-3', 'ast-4']);

export const COMMITTEE_MEMBER_IDS = new Set([
  'mem-chairman',
  'mem-vc',
  'mem-sec',
  'mem-cashier',
  'mem-auditor',
  'mem-pr',
  'mem-committee',
]);

// Permanently blocked legacy sample/dummy member IDs — never allowed back into state or Firestore
export const DUMMY_MEMBER_IDS = new Set([
  'mem-sample',
  'mem-diaspora',
  'mem-pending-1',
]);

// Legacy sample record IDs from initial prototype seeding (purged permanently)
const LEGACY_DUMMY_DOC_IDS: Partial<
  Record<keyof Omit<EdirState, 'billingConfig'>, Set<string>>
> = {
  members: DUMMY_MEMBER_IDS,
  specialContributions: new Set(['spec-1']),
  paymentReceipts: new Set(['rec-1', 'rec-2', 'rec-3']),
  disbursements: new Set(['dis-1']),
  requests: new Set(['req-1', 'req-2']),
  assetLogs: new Set(['alog-1']),
  meetings: new Set(['mtg-1']),
  attendance: new Set(['att-1', 'att-2']),
  announcements: new Set(['ann-1', 'ann-2']),
  directives: new Set(['dir-1']),
  emergencies: new Set(['emg-1']),
  documents: new Set(['doc-2', 'doc-3']),
  reconciliations: new Set(['recon-1']),
  auditLogs: new Set(['aud-1', 'aud-2']),
  polls: new Set(['poll-1']),
};

// Collections that can legitimately become empty (e.g. after Clear Test Data)
const CLEARABLE_COLLECTIONS = new Set<keyof Omit<EdirState, 'billingConfig'>>([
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
  'deletedMembers',
]);

const COLLECTION_KEYS: (keyof Omit<EdirState, 'billingConfig'>)[] = [
  'members',
  'deletedMembers',
  'specialContributions',
  'paymentReceipts',
  'benefitRules',
  'disbursements',
  'requests',
  'assets',
  'assetLogs',
  'meetings',
  'attendance',
  'announcements',
  'directives',
  'emergencies',
  'documents',
  'reconciliations',
  'auditLogs',
  'polls',
  'notifications',
];

export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedDeep(v);
    }
  }
  return out as T;
}

export function readLocalDeletedTracking(): {
  deletedIds: Set<string>;
  permDeletedIds: Set<string>;
} {
  try {
    if (typeof localStorage === 'undefined') {
      return { deletedIds: new Set(), permDeletedIds: new Set() };
    }
    const raw = localStorage.getItem(DELETED_IDS_CACHE_KEY);
    if (!raw) return { deletedIds: new Set(), permDeletedIds: new Set() };
    const parsed = JSON.parse(raw) as {
      deletedIds?: unknown;
      permDeletedIds?: unknown;
    };
    return {
      deletedIds: new Set(
        Array.isArray(parsed.deletedIds)
          ? parsed.deletedIds.filter((x): x is string => typeof x === 'string')
          : []
      ),
      permDeletedIds: new Set(
        Array.isArray(parsed.permDeletedIds)
          ? parsed.permDeletedIds.filter((x): x is string => typeof x === 'string')
          : []
      ),
    };
  } catch {
    return { deletedIds: new Set(), permDeletedIds: new Set() };
  }
}

export function writeLocalDeletedTracking(
  deletedIds: Set<string>,
  permDeletedIds: Set<string>
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      DELETED_IDS_CACHE_KEY,
      JSON.stringify({
        deletedIds: Array.from(deletedIds),
        permDeletedIds: Array.from(permDeletedIds),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function filterLegacyDummyDocs<T extends { id: string }>(
  key: keyof Omit<EdirState, 'billingConfig'>,
  items: T[]
): T[] {
  const blocked = LEGACY_DUMMY_DOC_IDS[key];
  return items.filter((item) => {
    if (blocked && blocked.has(item.id)) return false;
    if (key === 'members' && item.id.startsWith('mem-csv-')) return false;
    return true;
  });
}

function sanitizeMemberRecord(m: MemberRecord): MemberRecord {
  if (
    m.id === 'mem-auditor' ||
    m.email?.toLowerCase() === 'misganalead28@gmail.com' ||
    m.googleEmail?.toLowerCase() === 'misganalead28@gmail.com'
  ) {
    return {
      ...m,
      googleEmail: 'misganalead28@gmail.com',
      googleAdminPermission: true,
      isItAdmin: true,
      accessStatus: 'active' as const,
      approvalStatus: 'approved' as const,
    };
  }
  return m;
}

function mergeKifya94Members(existingMembers: MemberRecord[]): MemberRecord[] {
  const existingById = new Map(existingMembers.map((m) => [m.id, m]));
  return INITIAL_EDIR_STATE.members.map((seedMember) => {
    const existing = existingById.get(seedMember.id);
    if (!existing) return sanitizeMemberRecord(seedMember);
    const merged: MemberRecord = {
      ...seedMember,
      ...(existing.photoUrl ? { photoUrl: existing.photoUrl } : {}),
      ...(existing.googleEmail ? { googleEmail: existing.googleEmail } : {}),
      ...(existing.googleAdminPermission !== undefined
        ? { googleAdminPermission: existing.googleAdminPermission }
        : {}),
      ...(existing.isItAdmin !== undefined
        ? { isItAdmin: existing.isItAdmin }
        : {}),
      ...(existing.passwordHash
        ? {
            passwordHash: existing.passwordHash,
            mustChangePassword: existing.mustChangePassword,
          }
        : {}),
      ...(existing.lastPasswordResetAt
        ? { lastPasswordResetAt: existing.lastPasswordResetAt }
        : {}),
      ...(existing.lastPasswordResetBy
        ? { lastPasswordResetBy: existing.lastPasswordResetBy }
        : {}),
    };
    return sanitizeMemberRecord(merged);
  });
}

function mergeTentChairV4Members(existingMembers: MemberRecord[]): MemberRecord[] {
  const existingById = new Map(existingMembers.map((m) => [m.id, m]));
  const result: MemberRecord[] = [];
  const handledIds = new Set<string>();

  for (const seedMember of INITIAL_EDIR_STATE.members) {
    handledIds.add(seedMember.id);
    const existing = existingById.get(seedMember.id);
    if (!existing) {
      result.push(sanitizeMemberRecord(seedMember));
      continue;
    }

    const seedContrib = seedMember.contributions;
    const existingContrib = existing.contributions;
    const nextContrib = seedContrib
      ? {
          foundingPaid: existingContrib?.foundingPaid ?? seedContrib.foundingPaid,
          tentPaid: seedContrib.tentPaid,
          chairPaid: seedContrib.chairPaid,
          ...(seedContrib.tentTargetOverride !== undefined
            ? { tentTargetOverride: seedContrib.tentTargetOverride }
            : {}),
          ...(seedContrib.chairTargetOverride !== undefined
            ? { chairTargetOverride: seedContrib.chairTargetOverride }
            : {}),
          monthlyPayments:
            existingContrib?.monthlyPayments &&
            Object.keys(existingContrib.monthlyPayments).length > 0
              ? existingContrib.monthlyPayments
              : seedContrib.monthlyPayments,
          lastUpdatedAt: seedContrib.lastUpdatedAt || '2026-11-29',
        }
      : existingContrib;

    result.push(
      sanitizeMemberRecord({
        ...existing,
        phone: existing.phone || seedMember.phone,
        ...(nextContrib ? { contributions: nextContrib } : {}),
      })
    );
  }

  // Preserve any extra members added manually in the app
  for (const existing of existingMembers) {
    if (!handledIds.has(existing.id)) {
      result.push(sanitizeMemberRecord(existing));
    }
  }
  return result;
}

export function loadCachedState(): EdirState {
  try {
    const alreadyPurged =
      localStorage.getItem(CSV_AND_PAYMENTS_PURGED_FLAG) === 'true';
    const kifyaV3Applied =
      localStorage.getItem(KIFYA_2017_2019_V3_FLAG) === 'true';
    const tentChairV4Applied =
      localStorage.getItem(TENT_CHAIR_V4_FLAG) === 'true';
    const openingBalanceZeroV5Applied =
      localStorage.getItem(OPENING_BALANCE_ZERO_V5_FLAG) === 'true';
    const assetValueZeroV6Applied =
      localStorage.getItem(ASSET_VALUE_ZERO_V6_FLAG) === 'true';
    const latePenalty100V7Applied =
      localStorage.getItem(LATE_PENALTY_100_V7_FLAG) === 'true';
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    const tracking = readLocalDeletedTracking();

    if (raw) {
      const parsed = JSON.parse(raw) as Partial<EdirState>;
      const rawNormalizedBillingConfig = normalizeBillingConfig({
        ...INITIAL_EDIR_STATE.billingConfig,
        ...(parsed.billingConfig || {}),
      });
      const step5Config = !openingBalanceZeroV5Applied
        ? { ...rawNormalizedBillingConfig, openingBalance: 0 }
        : rawNormalizedBillingConfig;
      const normalizedBillingConfig = !latePenalty100V7Applied
        ? { ...step5Config, latePenaltyFee: 100 }
        : step5Config;

      const parsedDeleted = filterLegacyDummyDocs(
        'deletedMembers',
        parsed.deletedMembers || INITIAL_EDIR_STATE.deletedMembers
      ).filter((d) => !tracking.permDeletedIds.has(d.id));

      const deletedSet = new Set<string>([
        ...tracking.deletedIds,
        ...tracking.permDeletedIds,
        ...parsedDeleted.map((d) => d.id),
      ]);
      // Keep local tracking synced with any cached deletedMembers records
      const mergedDeletedTracking = new Set<string>([
        ...tracking.deletedIds,
        ...parsedDeleted.map((d) => d.id),
      ]);
      writeLocalDeletedTracking(mergedDeletedTracking, tracking.permDeletedIds);

      if (!alreadyPurged || !kifyaV3Applied) {
        const merged94Members = mergeKifya94Members(parsed.members || []).filter(
          (m) => !deletedSet.has(m.id)
        );
        const filteredAuditLogs = filterLegacyDummyDocs(
          'auditLogs',
          parsed.auditLogs || INITIAL_EDIR_STATE.auditLogs
        ).filter((entry) => entry.action !== 'ENAGU_2017_2019_LEDGER_MIGRATED');

        const purgedState: EdirState = {
          ...INITIAL_EDIR_STATE,
          ...parsed,
          members: merged94Members,
          deletedMembers: parsedDeleted,
          specialContributions: !alreadyPurged
            ? []
            : filterLegacyDummyDocs(
                'specialContributions',
                parsed.specialContributions || INITIAL_EDIR_STATE.specialContributions
              ),
          paymentReceipts: !alreadyPurged
            ? []
            : filterLegacyDummyDocs(
                'paymentReceipts',
                parsed.paymentReceipts || INITIAL_EDIR_STATE.paymentReceipts
              ),
          disbursements: !alreadyPurged
            ? []
            : filterLegacyDummyDocs(
                'disbursements',
                parsed.disbursements || INITIAL_EDIR_STATE.disbursements
              ),
          reconciliations: !alreadyPurged
            ? []
            : filterLegacyDummyDocs(
                'reconciliations',
                parsed.reconciliations || INITIAL_EDIR_STATE.reconciliations
              ),
          requests: filterLegacyDummyDocs(
            'requests',
            parsed.requests || INITIAL_EDIR_STATE.requests
          ),
          assetLogs: filterLegacyDummyDocs(
            'assetLogs',
            parsed.assetLogs || INITIAL_EDIR_STATE.assetLogs
          ),
          meetings: filterLegacyDummyDocs(
            'meetings',
            parsed.meetings || INITIAL_EDIR_STATE.meetings
          ),
          attendance: filterLegacyDummyDocs(
            'attendance',
            parsed.attendance || INITIAL_EDIR_STATE.attendance
          ),
          announcements: filterLegacyDummyDocs(
            'announcements',
            parsed.announcements || INITIAL_EDIR_STATE.announcements
          ),
          directives: filterLegacyDummyDocs(
            'directives',
            parsed.directives || INITIAL_EDIR_STATE.directives
          ),
          emergencies: filterLegacyDummyDocs(
            'emergencies',
            parsed.emergencies || INITIAL_EDIR_STATE.emergencies
          ),
          documents: filterLegacyDummyDocs(
            'documents',
            parsed.documents || INITIAL_EDIR_STATE.documents
          ),
          auditLogs: filteredAuditLogs,
          polls: filterLegacyDummyDocs(
            'polls',
            parsed.polls || INITIAL_EDIR_STATE.polls
          ),
          notifications: filterLegacyDummyDocs(
            'notifications',
            parsed.notifications || INITIAL_EDIR_STATE.notifications
          ),
          billingConfig: normalizedBillingConfig,
        };

        localStorage.removeItem(LEGACY_CSV_V2_CACHE_FLAG);
        localStorage.removeItem(LEGACY_ENAGU_PAYMENTS_CACHE_FLAG);
        localStorage.setItem(CSV_AND_PAYMENTS_PURGED_FLAG, 'true');
        localStorage.setItem(KIFYA_2017_2019_V3_FLAG, 'true');
        localStorage.setItem(TENT_CHAIR_V4_FLAG, 'true');
        localStorage.setItem(OPENING_BALANCE_ZERO_V5_FLAG, 'true');
        localStorage.setItem(ASSET_VALUE_ZERO_V6_FLAG, 'true');
        localStorage.setItem(LATE_PENALTY_100_V7_FLAG, 'true');
        saveCachedState(purgedState);
        return purgedState;
      }

      const rawMembers = parsed.members || INITIAL_EDIR_STATE.members;
      const cleanedMembers = filterLegacyDummyDocs('members', rawMembers)
        .filter((m) => !deletedSet.has(m.id))
        .map(sanitizeMemberRecord);
      const baseMembers =
        cleanedMembers.length > 0
          ? cleanedMembers
          : INITIAL_EDIR_STATE.members.filter((m) => !deletedSet.has(m.id));
      const members = (!tentChairV4Applied
        ? mergeTentChairV4Members(baseMembers)
        : baseMembers
      ).filter((m) => !deletedSet.has(m.id));

      const cachedDisbursements = filterLegacyDummyDocs(
        'disbursements',
        parsed.disbursements || INITIAL_EDIR_STATE.disbursements
      );
      const paidPurchaseAssetIds = new Set(
        cachedDisbursements
          .filter((d) => d.status === 'paid' && d.category === 'asset_purchase' && d.assetId)
          .map((d) => d.assetId as string)
      );
      const rawAssets = parsed.assets || INITIAL_EDIR_STATE.assets;
      const assets = !assetValueZeroV6Applied
        ? rawAssets.map((a) =>
            DEFAULT_SEED_ASSET_IDS.has(a.id) && !paidPurchaseAssetIds.has(a.id)
              ? { ...a, unitValue: 0 }
              : a
          )
        : rawAssets;

      const rawDocs = filterLegacyDummyDocs(
        'documents',
        parsed.documents || INITIAL_EDIR_STATE.documents
      );
      const documents = !latePenalty100V7Applied
        ? rawDocs.map((docItem) =>
            docItem.id === 'doc-1' && docItem.textPreview?.includes('50 ብር')
              ? {
                  ...docItem,
                  textPreview: docItem.textPreview.replace('50 ብር', '100 ብር'),
                }
              : docItem
          )
        : rawDocs;

      const nextState: EdirState = {
        ...INITIAL_EDIR_STATE,
        ...parsed,
        members,
        deletedMembers: parsedDeleted,
        assets,
        specialContributions: filterLegacyDummyDocs(
          'specialContributions',
          parsed.specialContributions || INITIAL_EDIR_STATE.specialContributions
        ),
        paymentReceipts: filterLegacyDummyDocs(
          'paymentReceipts',
          parsed.paymentReceipts || INITIAL_EDIR_STATE.paymentReceipts
        ),
        disbursements: cachedDisbursements,
        requests: filterLegacyDummyDocs(
          'requests',
          parsed.requests || INITIAL_EDIR_STATE.requests
        ),
        assetLogs: filterLegacyDummyDocs(
          'assetLogs',
          parsed.assetLogs || INITIAL_EDIR_STATE.assetLogs
        ),
        meetings: filterLegacyDummyDocs(
          'meetings',
          parsed.meetings || INITIAL_EDIR_STATE.meetings
        ),
        attendance: filterLegacyDummyDocs(
          'attendance',
          parsed.attendance || INITIAL_EDIR_STATE.attendance
        ),
        announcements: filterLegacyDummyDocs(
          'announcements',
          parsed.announcements || INITIAL_EDIR_STATE.announcements
        ),
        directives: filterLegacyDummyDocs(
          'directives',
          parsed.directives || INITIAL_EDIR_STATE.directives
        ),
        emergencies: filterLegacyDummyDocs(
          'emergencies',
          parsed.emergencies || INITIAL_EDIR_STATE.emergencies
        ),
        documents,
        reconciliations: filterLegacyDummyDocs(
          'reconciliations',
          parsed.reconciliations || INITIAL_EDIR_STATE.reconciliations
        ),
        auditLogs: filterLegacyDummyDocs(
          'auditLogs',
          parsed.auditLogs || INITIAL_EDIR_STATE.auditLogs
        ),
        polls: filterLegacyDummyDocs(
          'polls',
          parsed.polls || INITIAL_EDIR_STATE.polls
        ),
        notifications: filterLegacyDummyDocs(
          'notifications',
          parsed.notifications || INITIAL_EDIR_STATE.notifications
        ),
        billingConfig: normalizedBillingConfig,
      };

      if (
        !tentChairV4Applied ||
        !openingBalanceZeroV5Applied ||
        !assetValueZeroV6Applied ||
        !latePenalty100V7Applied
      ) {
        localStorage.setItem(TENT_CHAIR_V4_FLAG, 'true');
        localStorage.setItem(OPENING_BALANCE_ZERO_V5_FLAG, 'true');
        localStorage.setItem(ASSET_VALUE_ZERO_V6_FLAG, 'true');
        localStorage.setItem(LATE_PENALTY_100_V7_FLAG, 'true');
        saveCachedState(nextState);
      }

      return nextState;
    }
  } catch {
    // Ignore storage read errors
  }
  try {
    localStorage.removeItem(LEGACY_CSV_V2_CACHE_FLAG);
    localStorage.removeItem(LEGACY_ENAGU_PAYMENTS_CACHE_FLAG);
    localStorage.setItem(CSV_AND_PAYMENTS_PURGED_FLAG, 'true');
    localStorage.setItem(KIFYA_2017_2019_V3_FLAG, 'true');
    localStorage.setItem(TENT_CHAIR_V4_FLAG, 'true');
    localStorage.setItem(OPENING_BALANCE_ZERO_V5_FLAG, 'true');
    localStorage.setItem(ASSET_VALUE_ZERO_V6_FLAG, 'true');
    localStorage.setItem(LATE_PENALTY_100_V7_FLAG, 'true');
  } catch {
    // Ignore
  }
  return INITIAL_EDIR_STATE;
}

function normalizeBillingConfig(
  cfg: EdirState['billingConfig']
): EdirState['billingConfig'] {
  const hasEcMonths = (cfg.activeBillingMonths || []).some((m) =>
    /^EC-/i.test(m)
  );
  return {
    ...cfg,
    latePenaltyFee:
      typeof cfg.latePenaltyFee === 'number' ? cfg.latePenaltyFee : 100,
    penaltyStartMonthKey: cfg.penaltyStartMonthKey || 'EC-2019-01',
    autoPenaltyEnabled: cfg.autoPenaltyEnabled ?? true,
    activeBillingMonths: hasEcMonths
      ? cfg.activeBillingMonths
      : DEFAULT_EC_ACTIVE_MONTHS,
    contributionTargets: {
      foundingFee:
        cfg.contributionTargets?.foundingFee ??
        DEFAULT_CONTRIBUTION_TARGETS.foundingFee,
      tentFee:
        cfg.contributionTargets?.tentFee ??
        DEFAULT_CONTRIBUTION_TARGETS.tentFee,
      chairFee:
        cfg.contributionTargets?.chairFee ??
        DEFAULT_CONTRIBUTION_TARGETS.chairFee,
    },
    rateTimeline:
      cfg.rateTimeline && cfg.rateTimeline.length > 0
        ? cfg.rateTimeline
        : DEFAULT_RATE_TIMELINE,
    cbeAccountNumber:
      !cfg.cbeAccountNumber || cfg.cbeAccountNumber === '1000482910384'
        ? '1000772333898'
        : cfg.cbeAccountNumber,
    coopAccountNumber: cfg.coopAccountNumber || '1062700129895',
    goLiveMeta: {
      isLive: false,
      initialCommitteeSeeded: true,
      ...(cfg.goLiveMeta || {}),
    },
  };
}

export function saveCachedState(state: EdirState): void {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors on large attachments
  }
}

export function createAuditEntry(
  actorName: string,
  actorRole: Role,
  action: string,
  module: string,
  details: string,
  actorId?: string
): AuditLogEntry {
  const now = new Date();
  const timestamp = now.toISOString().replace('T', ' ').slice(0, 16);
  return {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actorId,
    actorName,
    actorRole,
    action,
    module,
    details,
    timestamp,
  };
}

async function commitBatchOps(
  ops: ((batch: ReturnType<typeof writeBatch>) => void)[]
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const op of slice) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function seedFirestoreIfEmpty(): Promise<{ connected: boolean; error?: string }> {
  try {
    const metaRef = doc(db, 'settings', 'systemMeta');
    const [metaSnap, membersSnap, deletedSnap] = await Promise.all([
      getDoc(metaRef),
      getDocs(collection(db, 'members')),
      getDocs(collection(db, 'deletedMembers')),
    ]);

    const metaData = metaSnap.exists() ? metaSnap.data() : null;
    const isSeedLocked = Boolean(metaData?.seedLocked);
    const localTracking = readLocalDeletedTracking();

    const metaDeletedIds: string[] = Array.isArray(metaData?.deletedMemberIds)
      ? (metaData.deletedMemberIds as string[])
      : [];
    const metaPermDeletedIds: string[] = Array.isArray(
      metaData?.permanentlyDeletedMemberIds
    )
      ? (metaData.permanentlyDeletedMemberIds as string[])
      : [];

    const deletedDocIds = new Set(deletedSnap.docs.map((d) => d.id));
    const permDeletedSet = new Set([
      ...metaPermDeletedIds,
      ...localTracking.permDeletedIds,
    ]);
    const allBlockedMemberIds = new Set<string>([
      ...DUMMY_MEMBER_IDS,
      ...deletedDocIds,
      ...metaDeletedIds,
      ...permDeletedSet,
      ...localTracking.deletedIds,
    ]);

    if (membersSnap.empty && !isSeedLocked && deletedSnap.empty) {
      // Fresh empty database: initialize ONLY the 7 official Executive Committee accounts & baseline config
      const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const key of COLLECTION_KEYS) {
        const items = INITIAL_EDIR_STATE[key] as { id: string }[];
        for (const item of items) {
          if (key === 'members' && allBlockedMemberIds.has(item.id)) continue;
          ops.push((b) =>
            b.set(doc(db, key, item.id), stripUndefinedDeep(item))
          );
        }
      }
      ops.push((b) =>
        b.set(
          doc(db, 'settings', 'billingConfig'),
          stripUndefinedDeep(INITIAL_EDIR_STATE.billingConfig)
        )
      );
      ops.push((b) =>
        b.set(metaRef, {
          initialCommitteeSeeded: true,
          seedLocked: true,
          dummyPurged: true,
          csvAndPaymentsPurgedV1: true,
          kifya2017_2019V3Imported: true,
          tentChairV4Imported: true,
          openingBalanceZeroV5Reset: true,
          assetValueZeroV6Reset: true,
          latePenalty100V7Reset: true,
          deletedMemberIds: [],
          permanentlyDeletedMemberIds: [],
          lockedAt: new Date().toISOString(),
        })
      );
      await commitBatchOps(ops);
    } else {
      const purgeOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      const needsFullCsvAndPaymentsPurge = !metaData?.csvAndPaymentsPurgedV1;
      const needsKifyaV3Import = !metaData?.kifya2017_2019V3Imported;
      const needsTentChairV4Import = !metaData?.tentChairV4Imported;
      const needsOpeningBalanceZeroV5 = !metaData?.openingBalanceZeroV5Reset;
      const needsAssetValueZeroV6 = !metaData?.assetValueZeroV6Reset;
      const needsLatePenalty100V7 = !metaData?.latePenalty100V7Reset;

      if (needsFullCsvAndPaymentsPurge || needsKifyaV3Import) {
        const existingMembers = membersSnap.docs.map((d) => d.data() as MemberRecord);
        const merged94Members = mergeKifya94Members(existingMembers).filter(
          (m) => !allBlockedMemberIds.has(m.id)
        );
        const targetMemberIds = new Set(merged94Members.map((m) => m.id));

        for (const d of membersSnap.docs) {
          if (!targetMemberIds.has(d.id) || allBlockedMemberIds.has(d.id)) {
            purgeOps.push((b) => b.delete(doc(db, 'members', d.id)));
          }
        }

        for (const mem of merged94Members) {
          purgeOps.push((b) =>
            b.set(doc(db, 'members', mem.id), stripUndefinedDeep(mem))
          );
        }

        if (needsFullCsvAndPaymentsPurge) {
          const paymentCollectionsToWipe: (keyof Omit<EdirState, 'billingConfig'>)[] = [
            'paymentReceipts',
            'specialContributions',
            'reconciliations',
            'disbursements',
          ];

          const [colSnaps, auditSnap] = await Promise.all([
            Promise.all(paymentCollectionsToWipe.map((c) => getDocs(collection(db, c)))),
            getDocs(collection(db, 'auditLogs')),
          ]);

          colSnaps.forEach((snap, idx) => {
            const colName = paymentCollectionsToWipe[idx];
            for (const d of snap.docs) {
              purgeOps.push((b) => b.delete(doc(db, colName, d.id)));
            }
          });

          for (const d of auditSnap.docs) {
            const data = d.data() as Partial<AuditLogEntry>;
            if (
              data.action === 'ENAGU_2017_2019_LEDGER_MIGRATED' ||
              LEGACY_DUMMY_DOC_IDS.auditLogs?.has(d.id)
            ) {
              purgeOps.push((b) => b.delete(doc(db, 'auditLogs', d.id)));
            }
          }
        }

        const auditEntry = createAuditEntry(
          'IT System Admin',
          'auditor',
          'KIFYA_2017_2019_94_MEMBERS_IMPORTED',
          'Members & Payments',
          'Imported 94 aligned members (7 Executive Committee + 87 members) with 2017-2019 founding, monthly, tent, and chair contribution ledgers.'
        );
        purgeOps.push((b) =>
          b.set(doc(db, 'auditLogs', auditEntry.id), stripUndefinedDeep(auditEntry))
        );
      } else if (needsTentChairV4Import) {
        const existingMembers = membersSnap.docs
          .map((d) => d.data() as MemberRecord)
          .filter(
            (m) =>
              !allBlockedMemberIds.has(m.id) && !m.id.startsWith('mem-csv-')
          );
        const updatedMembers = mergeTentChairV4Members(existingMembers).filter(
          (m) => !allBlockedMemberIds.has(m.id)
        );
        for (const mem of updatedMembers) {
          purgeOps.push((b) =>
            b.set(doc(db, 'members', mem.id), stripUndefinedDeep(mem))
          );
        }
        for (const d of membersSnap.docs) {
          if (allBlockedMemberIds.has(d.id) || d.id.startsWith('mem-csv-')) {
            purgeOps.push((b) => b.delete(doc(db, 'members', d.id)));
          }
        }
        const auditEntry = createAuditEntry(
          'IT System Admin',
          'auditor',
          'TENT_CHAIR_2017_2019_IMPORTED',
          'Members & Payments',
          'Imported Tent (197,600 ETB) and Chair (25,000 ETB) contributions across 94 members (84 active, 10 inactive after 2017) with phone backfills.'
        );
        purgeOps.push((b) =>
          b.set(doc(db, 'auditLogs', auditEntry.id), stripUndefinedDeep(auditEntry))
        );
      } else {
        for (const d of membersSnap.docs) {
          if (allBlockedMemberIds.has(d.id) || d.id.startsWith('mem-csv-')) {
            purgeOps.push((b) => b.delete(doc(db, 'members', d.id)));
          }
        }
      }

      // Clean any permanently deleted records lingering in deletedMembers
      for (const d of deletedSnap.docs) {
        if (permDeletedSet.has(d.id) || DUMMY_MEMBER_IDS.has(d.id)) {
          purgeOps.push((b) => b.delete(doc(db, 'deletedMembers', d.id)));
        }
      }

      if (needsOpeningBalanceZeroV5) {
        purgeOps.push((b) =>
          b.set(
            doc(db, 'settings', 'billingConfig'),
            { openingBalance: 0 },
            { merge: true }
          )
        );
      }

      if (needsAssetValueZeroV6) {
        const [assetsSnap, disbSnap] = await Promise.all([
          getDocs(collection(db, 'assets')),
          getDocs(collection(db, 'disbursements')),
        ]);
        const paidAssetIds = new Set(
          disbSnap.docs
            .map((d) => d.data() as { status?: string; category?: string; assetId?: string })
            .filter((d) => d.status === 'paid' && d.category === 'asset_purchase' && d.assetId)
            .map((d) => d.assetId as string)
        );
        for (const d of assetsSnap.docs) {
          if (DEFAULT_SEED_ASSET_IDS.has(d.id) && !paidAssetIds.has(d.id)) {
            purgeOps.push((b) =>
              b.set(doc(db, 'assets', d.id), { unitValue: 0 }, { merge: true })
            );
          }
        }
      }

      if (needsLatePenalty100V7) {
        purgeOps.push((b) =>
          b.set(
            doc(db, 'settings', 'billingConfig'),
            { latePenaltyFee: 100 },
            { merge: true }
          )
        );
        const doc1Snap = await getDoc(doc(db, 'documents', 'doc-1'));
        if (doc1Snap.exists()) {
          const docData = doc1Snap.data() as { textPreview?: string };
          if (docData.textPreview?.includes('50 ብር')) {
            purgeOps.push((b) =>
              b.set(
                doc(db, 'documents', 'doc-1'),
                { textPreview: docData.textPreview?.replace('50 ብር', '100 ብር') },
                { merge: true }
              )
            );
          }
        }
      }

      if (!metaData?.dummyPurged) {
        for (const [colKey, blockedIds] of Object.entries(LEGACY_DUMMY_DOC_IDS)) {
          if (!blockedIds || colKey === 'members') continue;
          for (const docId of blockedIds) {
            purgeOps.push((b) => b.delete(doc(db, colKey, docId)));
          }
        }
      }

      if (
        !isSeedLocked ||
        !metaData?.dummyPurged ||
        needsFullCsvAndPaymentsPurge ||
        needsKifyaV3Import ||
        needsTentChairV4Import ||
        needsOpeningBalanceZeroV5 ||
        needsAssetValueZeroV6 ||
        needsLatePenalty100V7
      ) {
        purgeOps.push((b) =>
          b.set(
            metaRef,
            {
              initialCommitteeSeeded: true,
              seedLocked: true,
              dummyPurged: true,
              csvV2MembersImported: false,
              enaguPayments2017_2019Imported: false,
              csvAndPaymentsPurgedV1: true,
              kifya2017_2019V3Imported: true,
              tentChairV4Imported: true,
              openingBalanceZeroV5Reset: true,
              assetValueZeroV6Reset: true,
              latePenalty100V7Reset: true,
              latePenalty100V7ResetAt:
                metaData?.latePenalty100V7ResetAt || new Date().toISOString(),
              assetValueZeroV6ResetAt:
                metaData?.assetValueZeroV6ResetAt || new Date().toISOString(),
              openingBalanceZeroV5ResetAt:
                metaData?.openingBalanceZeroV5ResetAt || new Date().toISOString(),
              tentChairV4ImportedAt:
                metaData?.tentChairV4ImportedAt || new Date().toISOString(),
              kifyaV3ImportedAt:
                metaData?.kifyaV3ImportedAt || new Date().toISOString(),
              lockedAt: metaData?.lockedAt || new Date().toISOString(),
            },
            { merge: true }
          )
        );
      }

      if (purgeOps.length > 0) {
        await commitBatchOps(purgeOps);
      }
    }
    return { connected: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Firestore connection error';
    return { connected: false, error: msg };
  }
}

export async function testFirebaseConnection(): Promise<{
  connected: boolean;
  error?: string;
}> {
  try {
    await getDocFromServer(doc(db, 'settings', 'billingConfig'));
    return { connected: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach Firestore';
    return { connected: false, error: msg };
  }
}

export async function syncFullStateToFirestore(
  state: EdirState
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
    const [existingMembersSnap, existingDeletedSnap] = await Promise.all([
      getDocs(collection(db, 'members')),
      getDocs(collection(db, 'deletedMembers')),
    ]);

    const currentMemberIds = new Set(state.members.map((m) => m.id));
    const currentDeletedIds = new Set((state.deletedMembers || []).map((d) => d.id));

    for (const d of existingMembersSnap.docs) {
      if (!currentMemberIds.has(d.id)) {
        ops.push((b) => b.delete(doc(db, 'members', d.id)));
      }
    }
    for (const d of existingDeletedSnap.docs) {
      if (!currentDeletedIds.has(d.id)) {
        ops.push((b) => b.delete(doc(db, 'deletedMembers', d.id)));
      }
    }

    for (const key of COLLECTION_KEYS) {
      const items = filterLegacyDummyDocs(
        key,
        state[key] as { id: string }[]
      );
      for (const item of items) {
        ops.push((b) => b.set(doc(db, key, item.id), stripUndefinedDeep(item)));
      }
    }
    ops.push((b) =>
      b.set(
        doc(db, 'settings', 'billingConfig'),
        stripUndefinedDeep(state.billingConfig)
      )
    );
    ops.push((b) =>
      b.set(
        doc(db, 'settings', 'systemMeta'),
        {
          initialCommitteeSeeded: true,
          seedLocked: true,
          dummyPurged: true,
          openingBalanceZeroV5Reset: true,
          deletedMemberIds: Array.from(currentDeletedIds),
        },
        { merge: true }
      )
    );
    await commitBatchOps(ops);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sync failed';
    return { ok: false, error: msg };
  }
}

export async function clearCollectionsAndSyncState(
  collectionsToWipe: (keyof Omit<EdirState, 'billingConfig'>)[],
  memberIdsToDelete: string[],
  nextState: EdirState
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];

    for (const colKey of collectionsToWipe) {
      const snap = await getDocs(collection(db, colKey));
      for (const d of snap.docs) {
        ops.push((b) => b.delete(doc(db, colKey, d.id)));
      }
    }

    for (const memId of memberIdsToDelete) {
      ops.push((b) => b.delete(doc(db, 'members', memId)));
    }

    if (collectionsToWipe.includes('deletedMembers')) {
      const tracking = readLocalDeletedTracking();
      writeLocalDeletedTracking(new Set(), tracking.permDeletedIds);
    }

    // Re-persist preserved state (committee/kept members, assets, billingConfig, auditLogs)
    for (const m of nextState.members) {
      ops.push((b) => b.set(doc(db, 'members', m.id), stripUndefinedDeep(m)));
    }
    for (const asset of nextState.assets) {
      ops.push((b) =>
        b.set(doc(db, 'assets', asset.id), stripUndefinedDeep(asset))
      );
    }
    for (const entry of nextState.auditLogs.slice(0, 50)) {
      ops.push((b) =>
        b.set(doc(db, 'auditLogs', entry.id), stripUndefinedDeep(entry))
      );
    }
    ops.push((b) =>
      b.set(
        doc(db, 'settings', 'billingConfig'),
        stripUndefinedDeep(nextState.billingConfig)
      )
    );
    ops.push((b) =>
      b.set(
        doc(db, 'settings', 'systemMeta'),
        {
          initialCommitteeSeeded: true,
          seedLocked: true,
          dummyPurged: true,
          openingBalanceZeroV5Reset: true,
          ...(collectionsToWipe.includes('deletedMembers')
            ? { deletedMemberIds: [] }
            : {}),
          lastClearedAt: new Date().toISOString(),
        },
        { merge: true }
      )
    );

    await commitBatchOps(ops);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to clear Firestore data';
    return { ok: false, error: msg };
  }
}

export function subscribeToEdirFirestore(
  onPatch: (patch: Partial<EdirState>) => void,
  onSyncStatus: (connected: boolean, note?: string) => void
): () => void {
  const unsubs: (() => void)[] = [];
  let isSystemMetaPresent = false;
  let metaDeletedIds = new Set<string>();
  let metaPermDeletedIds = new Set<string>();
  let deletedCollectionIds = new Set<string>();
  let latestRawMembers: MemberRecord[] | null = null;

  const emitFilteredMembers = () => {
    if (!latestRawMembers) return;
    const tracking = readLocalDeletedTracking();
    const blocked = new Set<string>([
      ...DUMMY_MEMBER_IDS,
      ...metaDeletedIds,
      ...metaPermDeletedIds,
      ...deletedCollectionIds,
      ...tracking.deletedIds,
      ...tracking.permDeletedIds,
    ]);
    const finalMembers = filterLegacyDummyDocs('members', latestRawMembers)
      .filter((m) => !blocked.has(m.id))
      .map(sanitizeMemberRecord);
    if (finalMembers.length > 0 || isSystemMetaPresent) {
      onPatch({ members: finalMembers });
    }
  };

  const unsubMeta = onSnapshot(
    doc(db, 'settings', 'systemMeta'),
    (metaSnap) => {
      if (metaSnap.exists()) {
        isSystemMetaPresent = true;
        const data = metaSnap.data() || {};
        metaDeletedIds = new Set(
          Array.isArray(data.deletedMemberIds)
            ? (data.deletedMemberIds as string[])
            : []
        );
        metaPermDeletedIds = new Set(
          Array.isArray(data.permanentlyDeletedMemberIds)
            ? (data.permanentlyDeletedMemberIds as string[])
            : []
        );
        const tracking = readLocalDeletedTracking();
        writeLocalDeletedTracking(
          new Set([...tracking.deletedIds, ...metaDeletedIds]),
          new Set([...tracking.permDeletedIds, ...metaPermDeletedIds])
        );
        emitFilteredMembers();
      }
    },
    () => {
      // Optional listener
    }
  );
  unsubs.push(unsubMeta);

  for (const key of COLLECTION_KEYS) {
    const unsub = onSnapshot(
      collection(db, key),
      (snapshot) => {
        onSyncStatus(true);
        if (key === 'members') {
          if (!snapshot.empty) {
            latestRawMembers = snapshot.docs.map((d) => d.data() as MemberRecord);
            emitFilteredMembers();
          }
          return;
        }
        if (key === 'deletedMembers') {
          const tracking = readLocalDeletedTracking();
          const permBlocked = new Set([
            ...metaPermDeletedIds,
            ...tracking.permDeletedIds,
          ]);
          const rawItems = snapshot.docs.map(
            (d) => d.data() as DeletedMemberRecord
          );
          const filtered = filterLegacyDummyDocs('deletedMembers', rawItems).filter(
            (d) => !permBlocked.has(d.id)
          );
          deletedCollectionIds = new Set(filtered.map((d) => d.id));
          writeLocalDeletedTracking(
            new Set([...deletedCollectionIds, ...metaDeletedIds]),
            permBlocked
          );
          if (!snapshot.empty || isSystemMetaPresent) {
            onPatch({ deletedMembers: filtered });
          }
          emitFilteredMembers();
          return;
        }

        if (!snapshot.empty) {
          const rawItems = snapshot.docs.map((d) => d.data() as { id: string });
          const filtered = filterLegacyDummyDocs(key, rawItems);
          onPatch({ [key]: filtered } as Partial<EdirState>);
        } else if (isSystemMetaPresent && CLEARABLE_COLLECTIONS.has(key)) {
          onPatch({ [key]: [] } as Partial<EdirState>);
        }
      },
      (err) => {
        onSyncStatus(false, err.message);
      }
    );
    unsubs.push(unsub);
  }

  const unsubConfig = onSnapshot(
    doc(db, 'settings', 'billingConfig'),
    (docSnap) => {
      if (docSnap.exists()) {
        onPatch({
          billingConfig: normalizeBillingConfig(
            docSnap.data() as EdirState['billingConfig']
          ),
        });
      }
    },
    () => {
      // Handled by collection listeners
    }
  );
  unsubs.push(unsubConfig);

  try {
    const liveRef = rtdbRef(rtdb, 'live_alerts');
    const unsubRtdb = onValue(
      liveRef,
      () => {
        // Live RTDB channel active
      },
      () => {
        // RTDB optional if rules restrict
      }
    );
    unsubs.push(unsubRtdb);
  } catch {
    // Ignore RTDB init error
  }

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export async function persistDeleteMember(
  deletedRecord: DeletedMemberRecord
): Promise<void> {
  const tracking = readLocalDeletedTracking();
  tracking.deletedIds.add(deletedRecord.id);
  tracking.permDeletedIds.delete(deletedRecord.id);
  writeLocalDeletedTracking(tracking.deletedIds, tracking.permDeletedIds);

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'members', deletedRecord.id));
    batch.set(
      doc(db, 'deletedMembers', deletedRecord.id),
      stripUndefinedDeep(deletedRecord)
    );
    batch.set(
      doc(db, 'settings', 'systemMeta'),
      {
        deletedMemberIds: arrayUnion(deletedRecord.id),
        permanentlyDeletedMemberIds: arrayRemove(deletedRecord.id),
      },
      { merge: true }
    );
    await batch.commit();
  } catch {
    // Local cache and deleted-ID tracking already updated optimistically
  }
}

export async function persistRestoreMember(
  restoredMember: MemberRecord
): Promise<void> {
  const tracking = readLocalDeletedTracking();
  tracking.deletedIds.delete(restoredMember.id);
  tracking.permDeletedIds.delete(restoredMember.id);
  writeLocalDeletedTracking(tracking.deletedIds, tracking.permDeletedIds);

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'members', restoredMember.id),
      stripUndefinedDeep(restoredMember)
    );
    batch.delete(doc(db, 'deletedMembers', restoredMember.id));
    batch.set(
      doc(db, 'settings', 'systemMeta'),
      {
        deletedMemberIds: arrayRemove(restoredMember.id),
        permanentlyDeletedMemberIds: arrayRemove(restoredMember.id),
      },
      { merge: true }
    );
    await batch.commit();
  } catch {
    // Local cache and deleted-ID tracking already updated optimistically
  }
}

export async function persistPermanentDeleteMember(
  memberId: string
): Promise<void> {
  const tracking = readLocalDeletedTracking();
  tracking.deletedIds.delete(memberId);
  tracking.permDeletedIds.add(memberId);
  writeLocalDeletedTracking(tracking.deletedIds, tracking.permDeletedIds);

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'members', memberId));
    batch.delete(doc(db, 'deletedMembers', memberId));
    batch.set(
      doc(db, 'settings', 'systemMeta'),
      {
        deletedMemberIds: arrayRemove(memberId),
        permanentlyDeletedMemberIds: arrayUnion(memberId),
      },
      { merge: true }
    );
    await batch.commit();
  } catch {
    // Local cache and deleted-ID tracking already updated optimistically
  }
}

export async function persistCollectionDoc<T extends { id: string }>(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  item: T
): Promise<void> {
  try {
    await setDoc(doc(db, collectionName, item.id), stripUndefinedDeep(item));
  } catch {
    // Local cache already updated optimistically
  }
}

export async function deleteCollectionDoc(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  docId: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, collectionName, docId));
  } catch {
    // Local cache already updated optimistically
  }
}

export async function persistBillingConfig(
  config: EdirState['billingConfig']
): Promise<void> {
  try {
    await setDoc(doc(db, 'settings', 'billingConfig'), stripUndefinedDeep(config));
  } catch {
    // Local cache already updated
  }
}

export async function broadcastLiveAlert(
  channel: 'emergency' | 'meeting' | 'notification',
  payload: Record<string, unknown>
): Promise<void> {
  try {
    await rtdbSet(rtdbRef(rtdb, `live_alerts/${channel}`), {
      ...payload,
      updatedAt: Date.now(),
    });
  } catch {
    // Fallback handled via Firestore/local state
  }
}

async function readFileAsCompactDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

  if (!rawDataUrl || !file.type.startsWith('image/')) {
    return rawDataUrl;
  }

  // Compress large phone receipt images so they fit cleanly in Firestore & local cache
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = rawDataUrl;
    });
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;
    ctx.drawImage(img, 0, 0, width, height);
    const compressed = canvas.toDataURL('image/jpeg', 0.78);
    return compressed.length < rawDataUrl.length ? compressed : rawDataUrl;
  } catch {
    return rawDataUrl;
  }
}

export async function uploadFileToStorage(
  folder: 'receipts' | 'archives' | 'avatars',
  file: File
): Promise<{ url: string; viaFirebaseStorage: boolean }> {
  const localDataUrl = await readFileAsCompactDataUrl(file);

  try {
    const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const fileRef = storageRef(storage, `${folder}/${safeName}`);
    const uploadPromise = (async () => {
      await uploadBytes(fileRef, file);
      return await getDownloadURL(fileRef);
    })();
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Storage upload timeout')), 2500)
    );
    const url = await Promise.race([uploadPromise, timeoutPromise]);
    return { url, viaFirebaseStorage: true };
  } catch {
    return { url: localDataUrl, viaFirebaseStorage: false };
  }
}
