import {
  addDoc,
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
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { auth, db, storage } from '../firebase';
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

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
}

export function logFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo.error;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const COMMITTEE_MEMBER_IDS = new Set([
  'mem-chairman',
  'mem-vc',
  'mem-sec',
  'mem-cashier',
  'mem-auditor',
  'mem-pr',
  'mem-committee',
]);

// Permanently blocked legacy sample/dummy member IDs — never allowed back into Firestore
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

export const COLLECTION_KEYS: (keyof Omit<EdirState, 'billingConfig'>)[] = [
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

export const EMPTY_EDIR_STATE: EdirState = {
  billingConfig: normalizeBillingConfig(INITIAL_EDIR_STATE.billingConfig),
  members: [],
  deletedMembers: [],
  specialContributions: [],
  paymentReceipts: [],
  benefitRules: [],
  disbursements: [],
  requests: [],
  assets: [],
  assetLogs: [],
  meetings: [],
  attendance: [],
  announcements: [],
  directives: [],
  emergencies: [],
  documents: [],
  reconciliations: [],
  auditLogs: [],
  polls: [],
  notifications: [],
};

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

function sortCollectionItems(
  key: keyof Omit<EdirState, 'billingConfig'>,
  items: { id: string }[]
): { id: string }[] {
  const arr = [...items];
  if (key === 'members') {
    return (arr as MemberRecord[]).sort((a, b) =>
      (a.memberCode || '').localeCompare(b.memberCode || '', undefined, {
        numeric: true,
      })
    );
  }
  const timeFieldByKey: Partial<
    Record<keyof Omit<EdirState, 'billingConfig'>, string[]>
  > = {
    paymentReceipts: ['submittedAt'],
    auditLogs: ['timestamp'],
    assetLogs: ['date'],
    attendance: ['checkedInAt'],
    directives: ['issuedAt'],
    documents: ['uploadedAt'],
    deletedMembers: ['deletedAt'],
  };
  const fields = timeFieldByKey[key] || ['createdAt'];
  return arr.sort((a, b) => {
    const recA = a as Record<string, unknown>;
    const recB = b as Record<string, unknown>;
    for (const f of fields) {
      const va = typeof recA[f] === 'string' ? (recA[f] as string) : '';
      const vb = typeof recB[f] === 'string' ? (recB[f] as string) : '';
      if (va !== vb) return vb.localeCompare(va);
    }
    return b.id.localeCompare(a.id);
  });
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

export async function commitBatchOps(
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

export async function testFirebaseConnection(): Promise<{
  connected: boolean;
  error?: string;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { connected: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.', msg);
      return { connected: false, error: msg };
    }
    return { connected: true };
  }
}

export async function seedFirestoreIfEmpty(): Promise<{
  connected: boolean;
  error?: string;
}> {
  let currentOp: OperationType = OperationType.GET;
  try {
    const metaRef = doc(db, 'settings', 'systemMeta');
    const metaSnap = await getDoc(metaRef);
    const metaData = metaSnap.exists() ? metaSnap.data() : null;
    const isSeedLocked = Boolean(metaData?.seedLocked);

    if (
      isSeedLocked &&
      metaData?.dummyPurged &&
      metaData?.csvAndPaymentsPurgedV1 &&
      metaData?.kifya2017_2019V3Imported &&
      metaData?.tentChairV4Imported &&
      metaData?.openingBalanceZeroV5Reset &&
      metaData?.assetValueZeroV6Reset &&
      metaData?.latePenalty100V7Reset
    ) {
      return { connected: true };
    }

    const [membersSnap, deletedSnap] = await Promise.all([
      getDocs(collection(db, 'members')),
      getDocs(collection(db, 'deletedMembers')),
    ]);

    const metaDeletedIds: string[] = Array.isArray(metaData?.deletedMemberIds)
      ? (metaData.deletedMemberIds as string[])
      : [];
    const metaPermDeletedIds: string[] = Array.isArray(
      metaData?.permanentlyDeletedMemberIds
    )
      ? (metaData.permanentlyDeletedMemberIds as string[])
      : [];

    const deletedDocIds = new Set(deletedSnap.docs.map((d) => d.id));
    const permDeletedSet = new Set(metaPermDeletedIds);
    const allBlockedMemberIds = new Set<string>([
      ...DUMMY_MEMBER_IDS,
      ...deletedDocIds,
      ...metaDeletedIds,
      ...permDeletedSet,
    ]);

    if (membersSnap.empty && !isSeedLocked && deletedSnap.empty) {
      const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const key of COLLECTION_KEYS) {
        const items = INITIAL_EDIR_STATE[key] as { id: string }[];
        for (const item of items) {
          if (key === 'members' && allBlockedMemberIds.has(item.id)) continue;
          const cleanItem =
            key === 'members'
              ? sanitizeMemberRecord(item as MemberRecord)
              : item;
          ops.push((b) =>
            b.set(doc(db, key, item.id), stripUndefinedDeep(cleanItem))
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
      currentOp = OperationType.WRITE;
      await commitBatchOps(ops);
    } else {
      const purgeOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];

      for (const d of membersSnap.docs) {
        if (allBlockedMemberIds.has(d.id) || d.id.startsWith('mem-csv-')) {
          purgeOps.push((b) => b.delete(doc(db, 'members', d.id)));
        }
      }
      for (const d of deletedSnap.docs) {
        if (permDeletedSet.has(d.id) || DUMMY_MEMBER_IDS.has(d.id)) {
          purgeOps.push((b) => b.delete(doc(db, 'deletedMembers', d.id)));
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

      if (!isSeedLocked || !metaData?.dummyPurged) {
        purgeOps.push((b) =>
          b.set(
            metaRef,
            {
              initialCommitteeSeeded: true,
              seedLocked: true,
              dummyPurged: true,
              csvAndPaymentsPurgedV1: true,
              kifya2017_2019V3Imported: true,
              tentChairV4Imported: true,
              openingBalanceZeroV5Reset: true,
              assetValueZeroV6Reset: true,
              latePenalty100V7Reset: true,
              lockedAt: metaData?.lockedAt || new Date().toISOString(),
            },
            { merge: true }
          )
        );
      }

      if (purgeOps.length > 0) {
        currentOp = OperationType.WRITE;
        await commitBatchOps(purgeOps);
      }
    }
    return { connected: true };
  } catch (err) {
    const msg = logFirestoreError(err, currentOp, 'settings/systemMeta');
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
    const currentDeletedIds = new Set(
      (state.deletedMembers || []).map((d) => d.id)
    );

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
    const msg = logFirestoreError(err, OperationType.WRITE, 'full_sync');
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
    const msg = logFirestoreError(err, OperationType.DELETE, 'clear_collections');
    return { ok: false, error: msg };
  }
}

export function subscribeToEdirFirestore(
  onPatch: (patch: Partial<EdirState>, hydratedCollection?: string) => void,
  onSyncStatus: (connected: boolean, note?: string) => void
): () => void {
  const unsubs: (() => void)[] = [];
  let metaDeletedIds = new Set<string>();
  let metaPermDeletedIds = new Set<string>();
  let deletedCollectionIds = new Set<string>();
  let latestRawMembers: MemberRecord[] | null = null;

  const emitFilteredMembers = () => {
    if (!latestRawMembers) return;
    const blocked = new Set<string>([
      ...DUMMY_MEMBER_IDS,
      ...metaDeletedIds,
      ...metaPermDeletedIds,
      ...deletedCollectionIds,
    ]);
    const finalMembers = sortCollectionItems(
      'members',
      filterLegacyDummyDocs('members', latestRawMembers)
        .filter((m) => !blocked.has(m.id))
        .map(sanitizeMemberRecord)
    ) as MemberRecord[];
    onPatch({ members: finalMembers }, 'members');
  };

  const unsubMeta = onSnapshot(
    doc(db, 'settings', 'systemMeta'),
    (metaSnap) => {
      onSyncStatus(true);
      if (metaSnap.exists()) {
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
        emitFilteredMembers();
      }
    },
    (err) => {
      const msg = logFirestoreError(err, OperationType.GET, 'settings/systemMeta');
      onSyncStatus(false, msg);
    }
  );
  unsubs.push(unsubMeta);

  for (const key of COLLECTION_KEYS) {
    const unsub = onSnapshot(
      collection(db, key),
      (snapshot) => {
        onSyncStatus(true);
        const rawDocs = snapshot.docs.map((d) => ({
          ...(d.data() as Record<string, unknown>),
          id: d.id,
        })) as { id: string }[];

        if (key === 'members') {
          latestRawMembers = rawDocs as MemberRecord[];
          emitFilteredMembers();
          return;
        }

        if (key === 'deletedMembers') {
          const filtered = sortCollectionItems(
            'deletedMembers',
            filterLegacyDummyDocs(
              'deletedMembers',
              rawDocs as DeletedMemberRecord[]
            ).filter((d) => !metaPermDeletedIds.has(d.id))
          ) as DeletedMemberRecord[];
          deletedCollectionIds = new Set(filtered.map((d) => d.id));
          onPatch({ deletedMembers: filtered }, 'deletedMembers');
          emitFilteredMembers();
          return;
        }

        const filtered = sortCollectionItems(
          key,
          filterLegacyDummyDocs(key, rawDocs)
        );
        onPatch({ [key]: filtered } as Partial<EdirState>, key);
      },
      (err) => {
        const msg = logFirestoreError(err, OperationType.LIST, key);
        onSyncStatus(false, msg);
      }
    );
    unsubs.push(unsub);
  }

  const unsubConfig = onSnapshot(
    doc(db, 'settings', 'billingConfig'),
    (docSnap) => {
      onSyncStatus(true);
      if (docSnap.exists()) {
        onPatch(
          {
            billingConfig: normalizeBillingConfig(
              docSnap.data() as EdirState['billingConfig']
            ),
          },
          'billingConfig'
        );
      }
    },
    (err) => {
      const msg = logFirestoreError(
        err,
        OperationType.GET,
        'settings/billingConfig'
      );
      onSyncStatus(false, msg);
    }
  );
  unsubs.push(unsubConfig);

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export async function addCollectionDoc<T extends object>(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  data: T,
  onError?: (msg: string) => void
): Promise<string | null> {
  try {
    const cleanData = stripUndefinedDeep(data) as Record<string, unknown>;
    const docRef = await addDoc(collection(db, collectionName), cleanData);
    await updateDoc(docRef, { id: docRef.id });
    return docRef.id;
  } catch (err) {
    const msg = logFirestoreError(err, OperationType.CREATE, collectionName);
    onError?.(msg);
    return null;
  }
}

export async function setCollectionDoc<T extends { id: string }>(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  item: T,
  onError?: (msg: string) => void
): Promise<boolean> {
  try {
    await setDoc(doc(db, collectionName, item.id), stripUndefinedDeep(item));
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.WRITE,
      `${collectionName}/${item.id}`
    );
    onError?.(msg);
    return false;
  }
}

export async function updateCollectionDoc(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  docId: string,
  partial: Record<string, unknown>,
  onError?: (msg: string) => void
): Promise<boolean> {
  try {
    await updateDoc(
      doc(db, collectionName, docId),
      stripUndefinedDeep(partial)
    );
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.UPDATE,
      `${collectionName}/${docId}`
    );
    onError?.(msg);
    return false;
  }
}

export async function markNotificationReadInFirestore(
  notifId: string,
  memberId: string,
  onError?: (msg: string) => void
): Promise<boolean> {
  try {
    await updateDoc(doc(db, 'notifications', notifId), {
      readByMemberIds: arrayUnion(memberId),
    });
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.UPDATE,
      `notifications/${notifId}`
    );
    onError?.(msg);
    return false;
  }
}

export async function deleteCollectionDoc(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  docId: string,
  onError?: (msg: string) => void
): Promise<boolean> {
  try {
    await deleteDoc(doc(db, collectionName, docId));
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.DELETE,
      `${collectionName}/${docId}`
    );
    onError?.(msg);
    return false;
  }
}

export async function persistDeleteMember(
  deletedRecord: DeletedMemberRecord,
  onError?: (msg: string) => void
): Promise<boolean> {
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
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.DELETE,
      `members/${deletedRecord.id}`
    );
    onError?.(msg);
    return false;
  }
}

export async function persistRestoreMember(
  restoredMember: MemberRecord,
  onError?: (msg: string) => void
): Promise<boolean> {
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
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.WRITE,
      `members/${restoredMember.id}`
    );
    onError?.(msg);
    return false;
  }
}

export async function persistPermanentDeleteMember(
  memberId: string,
  onError?: (msg: string) => void
): Promise<boolean> {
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
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.DELETE,
      `deletedMembers/${memberId}`
    );
    onError?.(msg);
    return false;
  }
}

export async function persistBillingConfig(
  config: EdirState['billingConfig'],
  onError?: (msg: string) => void
): Promise<boolean> {
  try {
    await setDoc(
      doc(db, 'settings', 'billingConfig'),
      stripUndefinedDeep(config),
      { merge: true }
    );
    return true;
  } catch (err) {
    const msg = logFirestoreError(
      err,
      OperationType.WRITE,
      'settings/billingConfig'
    );
    onError?.(msg);
    return false;
  }
}

async function readFileAsCompactDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

  if (!rawDataUrl || !file.type.startsWith('image/')) {
    return rawDataUrl;
  }

  // Compress large phone receipt images so they fit cleanly within Firestore's 1MB doc limit
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = rawDataUrl;
    });
    const maxDim = 1440;
    const scale = Math.min(
      1,
      maxDim / Math.max(img.width || 1, img.height || 1)
    );
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;
    ctx.drawImage(img, 0, 0, width, height);
    let compressed = canvas.toDataURL('image/jpeg', 0.82);
    if (compressed.length > 750_000) {
      compressed = canvas.toDataURL('image/jpeg', 0.68);
    }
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
      setTimeout(() => reject(new Error('Storage upload timeout')), 4000)
    );
    const url = await Promise.race([uploadPromise, timeoutPromise]);
    return { url, viaFirebaseStorage: true };
  } catch {
    return { url: localDataUrl, viaFirebaseStorage: false };
  }
}
