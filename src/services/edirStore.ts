import {
  collection,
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
  COMMITTEE_CSV_CONTACT_UPDATES,
  CSV_IMPORTED_MEMBERS,
} from '../data/csvImportedMembers';
import { AuditLogEntry, EdirState, MemberRecord, Role } from '../types';

const LOCAL_CACHE_KEY = 'aleta_wondo_edir_state_v1';
const CSV_V2_CACHE_FLAG = 'aleta_wondo_csv_v2_imported';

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
]);

const COLLECTION_KEYS: (keyof Omit<EdirState, 'billingConfig'>)[] = [
  'members',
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

function filterLegacyDummyDocs<T extends { id: string }>(
  key: keyof Omit<EdirState, 'billingConfig'>,
  items: T[]
): T[] {
  const blocked = LEGACY_DUMMY_DOC_IDS[key];
  if (!blocked || blocked.size === 0) return items;
  return items.filter((item) => !blocked.has(item.id));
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

function normalizeAmName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function mergeCsvMembersOnce(existingMembers: MemberRecord[]): {
  merged: MemberRecord[];
  changedIds: Set<string>;
} {
  const changedIds = new Set<string>();
  const updatedExisting = existingMembers.map((m) => {
    const patch = COMMITTEE_CSV_CONTACT_UPDATES[m.id];
    if (!patch) return m;
    changedIds.add(m.id);
    return {
      ...m,
      phone: patch.phone,
      residenceZone: patch.residenceZone,
      residenceCityAm: patch.residenceCityAm,
      residenceCityEn: patch.residenceCityEn,
    };
  });

  const existingIds = new Set(updatedExisting.map((m) => m.id));
  const existingNames = new Set(
    updatedExisting.map((m) => normalizeAmName(m.fullNameAm))
  );

  const additions: MemberRecord[] = [];
  for (const csvMem of CSV_IMPORTED_MEMBERS) {
    const normName = normalizeAmName(csvMem.fullNameAm);
    if (existingIds.has(csvMem.id) || existingNames.has(normName)) {
      continue;
    }
    existingIds.add(csvMem.id);
    existingNames.add(normName);
    changedIds.add(csvMem.id);
    additions.push(csvMem);
  }

  return {
    merged: [...updatedExisting, ...additions],
    changedIds,
  };
}

export function loadCachedState(): EdirState {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<EdirState>;
      const rawMembers = parsed.members || INITIAL_EDIR_STATE.members;
      const cleanedMembers = filterLegacyDummyDocs('members', rawMembers).map(
        sanitizeMemberRecord
      );
      let members =
        cleanedMembers.length > 0 ? cleanedMembers : INITIAL_EDIR_STATE.members;

      const csvAlreadyApplied =
        localStorage.getItem(CSV_V2_CACHE_FLAG) === 'true';
      if (!csvAlreadyApplied) {
        const { merged } = mergeCsvMembersOnce(members);
        members = merged;
        localStorage.setItem(CSV_V2_CACHE_FLAG, 'true');
      }

      const nextState: EdirState = {
        ...INITIAL_EDIR_STATE,
        ...parsed,
        members,
        specialContributions: filterLegacyDummyDocs(
          'specialContributions',
          parsed.specialContributions || INITIAL_EDIR_STATE.specialContributions
        ),
        paymentReceipts: filterLegacyDummyDocs(
          'paymentReceipts',
          parsed.paymentReceipts || INITIAL_EDIR_STATE.paymentReceipts
        ),
        disbursements: filterLegacyDummyDocs(
          'disbursements',
          parsed.disbursements || INITIAL_EDIR_STATE.disbursements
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
        billingConfig: normalizeBillingConfig({
          ...INITIAL_EDIR_STATE.billingConfig,
          ...(parsed.billingConfig || {}),
        }),
      };

      if (!csvAlreadyApplied) {
        saveCachedState(nextState);
      }
      return nextState;
    }
  } catch {
    // Ignore storage read errors
  }
  try {
    localStorage.setItem(CSV_V2_CACHE_FLAG, 'true');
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
    const [metaSnap, membersSnap] = await Promise.all([
      getDoc(metaRef),
      getDocs(collection(db, 'members')),
    ]);

    const metaData = metaSnap.exists() ? metaSnap.data() : null;
    const isSeedLocked = Boolean(metaData?.seedLocked);

    if (membersSnap.empty && !isSeedLocked) {
      // Fresh empty database: initialize ONLY the 7 official Executive Committee accounts & baseline config
      const ops: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const key of COLLECTION_KEYS) {
        const items = INITIAL_EDIR_STATE[key] as { id: string }[];
        for (const item of items) {
          ops.push((b) => b.set(doc(db, key, item.id), item));
        }
      }
      ops.push((b) =>
        b.set(doc(db, 'settings', 'billingConfig'), INITIAL_EDIR_STATE.billingConfig)
      );
      ops.push((b) =>
        b.set(metaRef, {
          initialCommitteeSeeded: true,
          seedLocked: true,
          dummyPurged: true,
          csvV2MembersImported: true,
          lockedAt: new Date().toISOString(),
        })
      );
      await commitBatchOps(ops);
    } else {
      // Existing database: permanently purge any legacy dummy member/sample doc IDs and enforce seedLock
      const purgeOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      const currentMembers: MemberRecord[] = [];
      for (const d of membersSnap.docs) {
        if (DUMMY_MEMBER_IDS.has(d.id)) {
          purgeOps.push((b) => b.delete(doc(db, 'members', d.id)));
        } else {
          currentMembers.push(d.data() as MemberRecord);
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

      if (!metaData?.csvV2MembersImported) {
        const { merged, changedIds } = mergeCsvMembersOnce(currentMembers);
        for (const mem of merged) {
          if (changedIds.has(mem.id)) {
            purgeOps.push((b) => b.set(doc(db, 'members', mem.id), mem));
          }
        }
      }

      if (
        !isSeedLocked ||
        !metaData?.dummyPurged ||
        !metaData?.csvV2MembersImported
      ) {
        purgeOps.push((b) =>
          b.set(
            metaRef,
            {
              initialCommitteeSeeded: true,
              seedLocked: true,
              dummyPurged: true,
              csvV2MembersImported: true,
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
    for (const key of COLLECTION_KEYS) {
      const items = filterLegacyDummyDocs(
        key,
        state[key] as { id: string }[]
      );
      for (const item of items) {
        ops.push((b) => b.set(doc(db, key, item.id), item));
      }
    }
    ops.push((b) => b.set(doc(db, 'settings', 'billingConfig'), state.billingConfig));
    ops.push((b) =>
      b.set(
        doc(db, 'settings', 'systemMeta'),
        {
          initialCommitteeSeeded: true,
          seedLocked: true,
          dummyPurged: true,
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

    // Re-persist preserved state (committee/kept members, assets, billingConfig, auditLogs)
    for (const m of nextState.members) {
      ops.push((b) => b.set(doc(db, 'members', m.id), m));
    }
    for (const asset of nextState.assets) {
      ops.push((b) => b.set(doc(db, 'assets', asset.id), asset));
    }
    for (const entry of nextState.auditLogs.slice(0, 50)) {
      ops.push((b) => b.set(doc(db, 'auditLogs', entry.id), entry));
    }
    ops.push((b) =>
      b.set(doc(db, 'settings', 'billingConfig'), nextState.billingConfig)
    );
    ops.push((b) =>
      b.set(
        doc(db, 'settings', 'systemMeta'),
        {
          initialCommitteeSeeded: true,
          seedLocked: true,
          dummyPurged: true,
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

  const unsubMeta = onSnapshot(
    doc(db, 'settings', 'systemMeta'),
    (metaSnap) => {
      if (metaSnap.exists()) {
        isSystemMetaPresent = true;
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
        if (!snapshot.empty) {
          const rawItems = snapshot.docs.map((d) => d.data() as { id: string });
          const filtered = filterLegacyDummyDocs(key, rawItems);
          const finalItems =
            key === 'members'
              ? (filtered as MemberRecord[]).map(sanitizeMemberRecord)
              : filtered;
          if (key === 'members' && finalItems.length === 0) {
            return;
          }
          onPatch({ [key]: finalItems } as Partial<EdirState>);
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

export async function persistCollectionDoc<T extends { id: string }>(
  collectionName: keyof Omit<EdirState, 'billingConfig'>,
  item: T
): Promise<void> {
  try {
    await setDoc(doc(db, collectionName, item.id), item);
  } catch {
    // Local cache already updated optimistically
  }
}

export async function persistBillingConfig(
  config: EdirState['billingConfig']
): Promise<void> {
  try {
    await setDoc(doc(db, 'settings', 'billingConfig'), config);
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
