import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot,
  getDocs,
  writeBatch,
  query,
  orderBy
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  RecloserLog,
  RecloserWorkStatusType,
  ServiceRequestFolderStatusRecord,
  ServiceRequestFolderStatusType
} from '../types';

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

export const auth = getAuth(app);

// Keep using the provisioned Firestore database ID even when firebase-applet-config.json is rewritten for OAuth
const firestoreDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-gpspeatkt-54ad34c7-1226-41b6-8579-cd145216e947';
export const db = getFirestore(app, firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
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

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Validate initial Firestore connectivity without blocking startup
async function testConnection() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

const RECLOSER_COLLECTION = 'recloser_logs';
export const RECLOSER_WORK_COLLECTION = 'recloser_work';

/**
 * Real-time listener for Patrol Work status.
 * Automatically synchronizes across all mobile field devices.
 */
export function subscribeToRecloserWorkSurveys(
  onUpdate: (data: Record<string, { status: RecloserWorkStatusType; updatedAt: number }>) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, RECLOSER_WORK_COLLECTION);

  const unsubscribe = onSnapshot(
    colRef,
    (snapshot) => {
      const results: Record<string, { status: RecloserWorkStatusType; updatedAt: number }> = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data && data.peano && data.status) {
          const validStatus: RecloserWorkStatusType =
            data.status === 'กำลังดำเนินการ' || data.status === 'รอนำเข้าระบบ' || data.status === 'ดำเนินการเสร็จสิ้น'
              ? data.status
              : 'ยังไม่ดำเนินการ';
          results[data.peano] = {
            status: validStatus,
            updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now()
          };
        }
      });
      onUpdate(results);
    },
    (err) => {
      if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, OperationType.GET, RECLOSER_WORK_COLLECTION);
      }
      console.warn('[Firebase] Patrol Work onSnapshot operating in cached/offline state:', err?.message || err);
      if (onError) onError(err);
    }
  );

  return unsubscribe;
}

/**
 * Updates status for a single transformer in Patrol Work.
 */
export async function setRecloserWorkStatus(
  peano: string,
  status: RecloserWorkStatusType,
  village?: string
): Promise<void> {
  try {
    const docRef = doc(db, RECLOSER_WORK_COLLECTION, peano);
    const updatedAt = Date.now();
    await setDoc(
      docRef,
      {
        peano,
        status,
        updatedAt,
        ...(village ? { village } : {})
      },
      { merge: true }
    );
  } catch (err: any) {
    if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, `${RECLOSER_WORK_COLLECTION}/${peano}`);
    }
    console.warn('[Firebase] Warning setting patrol work status:', err?.message || err);
    throw err;
  }
}

/**
 * Batch updates or initializes multiple Patrol Work records.
 */
export async function bulkSetRecloserWorkStatuses(
  statuses: Record<string, { status: RecloserWorkStatusType; updatedAt: number; village?: string }>
): Promise<void> {
  const entries = Object.entries(statuses);
  if (entries.length === 0) return;

  try {
    const BATCH_SIZE = 400;
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const chunk = entries.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);

      for (const [peano, item] of chunk) {
        const docRef = doc(db, RECLOSER_WORK_COLLECTION, peano);
        batch.set(
          docRef,
          {
            peano,
            status: item.status,
            updatedAt: item.updatedAt || Date.now(),
            ...(item.village ? { village: item.village } : {})
          },
          { merge: true }
        );
      }

      await batch.commit();
    }
  } catch (err: any) {
    if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, RECLOSER_WORK_COLLECTION);
    }
    console.warn('[Firebase] Warning bulk updating patrol work statuses:', err?.message || err);
    throw err;
  }
}

/**
 * Sanitize RecloserLog into pure Firestore-supported key-value object
 * Strips all undefined, null, NaN or invalid values so Firestore setDoc never throws.
 */
export function sanitizeRecloserLog(log: RecloserLog): Record<string, any> {
  const clean: Record<string, any> = {
    id: String(log.id),
    recloserId: String(log.recloserId),
    recloserName: String(log.recloserName || ''),
    recordDate: String(log.recordDate),
    recordTime: String(log.recordTime),
    createdAt: typeof log.createdAt === 'number' && !isNaN(log.createdAt) ? log.createdAt : Date.now()
  };

  if (typeof log.counterBR === 'number' && !isNaN(log.counterBR)) clean.counterBR = log.counterBR;
  if (typeof log.counterA === 'number' && !isNaN(log.counterA)) clean.counterA = log.counterA;
  if (typeof log.counterB === 'number' && !isNaN(log.counterB)) clean.counterB = log.counterB;
  if (typeof log.counterC === 'number' && !isNaN(log.counterC)) clean.counterC = log.counterC;
  if (typeof log.counterG === 'number' && !isNaN(log.counterG)) clean.counterG = log.counterG;

  if (typeof log.currentA === 'number' && !isNaN(log.currentA)) clean.currentA = log.currentA;
  if (typeof log.currentB === 'number' && !isNaN(log.currentB)) clean.currentB = log.currentB;
  if (typeof log.currentC === 'number' && !isNaN(log.currentC)) clean.currentC = log.currentC;
  if (typeof log.currentG === 'number' && !isNaN(log.currentG)) clean.currentG = log.currentG;

  if (log.notes && typeof log.notes === 'string' && log.notes.trim()) {
    clean.notes = log.notes.trim();
  }
  if (log.recorderName && typeof log.recorderName === 'string' && log.recorderName.trim()) {
    clean.recorderName = log.recorderName.trim();
  }

  return clean;
}

/**
 * Real-time listener for Recloser logs.
 * Automatically synchronizes changes (creates, updates, deletes) in real-time across all field devices.
 */
export function subscribeToRecloserLogs(
  onUpdate: (logs: RecloserLog[]) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, RECLOSER_COLLECTION);
  const q = query(colRef, orderBy('createdAt', 'desc'));

  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      const logs: RecloserLog[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as RecloserLog;
        if (data && data.id && data.recloserId) {
          logs.push(data);
        }
      });
      onUpdate(logs);
    },
    (err) => {
      if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, OperationType.GET, RECLOSER_COLLECTION);
      }
      console.warn('[Firebase] Recloser logs onSnapshot operating in cached/offline state:', err?.message || err);
      if (onError) onError(err);
    }
  );

  return unsubscribe;
}

/**
 * Fetch all Recloser logs from Firestore Cloud Database.
 */
export async function fetchRecloserLogsFromFirestore(): Promise<RecloserLog[]> {
  try {
    const colRef = collection(db, RECLOSER_COLLECTION);
    const q = query(colRef, orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);
    const logs: RecloserLog[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as RecloserLog;
      if (data && data.id && data.recloserId) {
        logs.push(data);
      }
    });
    return logs;
  } catch (err: any) {
    if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.GET, RECLOSER_COLLECTION);
    }
    console.warn('[Firebase] Note: Firestore fetch not available, using offline cache:', err?.message || err);
    throw err;
  }
}

/**
 * Save a new or updated Recloser log to Firestore Cloud Database.
 * Sanitizes input to prevent any undefined field errors.
 */
export async function saveRecloserLogToFirestore(log: RecloserLog): Promise<void> {
  try {
    const cleanData = sanitizeRecloserLog(log);
    const docRef = doc(db, RECLOSER_COLLECTION, cleanData.id);
    await setDoc(docRef, cleanData);
  } catch (err: any) {
    if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, `${RECLOSER_COLLECTION}/${log.id}`);
    }
    console.error('[Firebase] Error saving recloser log to Firestore:', err?.message || err);
    throw err;
  }
}

/**
 * Delete a Recloser log from Firestore Cloud Database.
 */
export async function deleteRecloserLogFromFirestore(logId: string): Promise<void> {
  try {
    const docRef = doc(db, RECLOSER_COLLECTION, logId);
    await deleteDoc(docRef);
  } catch (err: any) {
    if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.DELETE, `${RECLOSER_COLLECTION}/${logId}`);
    }
    console.error('[Firebase] Error deleting recloser log from Firestore:', err?.message || err);
    throw err;
  }
}

/**
 * Delete multiple Recloser logs from Firestore Cloud Database in a single batch.
 */
export async function deleteBatchRecloserLogsFromFirestore(logIds: string[]): Promise<void> {
  if (!logIds || logIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const id of logIds) {
      const docRef = doc(db, RECLOSER_COLLECTION, id);
      batch.delete(docRef);
    }
    await batch.commit();
  } catch (err: any) {
    if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, RECLOSER_COLLECTION);
    }
    console.error('[Firebase] Error batch deleting recloser logs from Firestore:', err?.message || err);
    throw err;
  }
}

export const SERVICE_REQUEST_STATUS_COLLECTION = 'service_request_statuses';

const VALID_SR_STATUSES = new Set<ServiceRequestFolderStatusType>([
  'รอเข้าตรวจระบบไฟ',
  'แก้ไข รอเข้าตรวจสอบใหม่',
  'เรียบร้อย'
]);

/**
 * Real-time listener for service request folder inspection statuses.
 * Automatically synchronizes status badges and notes across all team devices.
 */
export function subscribeToServiceRequestFolderStatuses(
  onUpdate: (data: Record<string, ServiceRequestFolderStatusRecord>) => void,
  onError?: (err: unknown) => void
): () => void {
  const colRef = collection(db, SERVICE_REQUEST_STATUS_COLLECTION);

  const unsubscribe = onSnapshot(
    colRef,
    (snapshot) => {
      const results: Record<string, ServiceRequestFolderStatusRecord> = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (
          data &&
          typeof data.folderId === 'string' &&
          data.folderId &&
          VALID_SR_STATUSES.has(data.status as ServiceRequestFolderStatusType)
        ) {
          results[data.folderId] = {
            folderId: data.folderId,
            folderName: typeof data.folderName === 'string' ? data.folderName : '',
            status: data.status as ServiceRequestFolderStatusType,
            note: typeof data.note === 'string' && data.note.trim() ? data.note.trim() : undefined,
            updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now()
          };
        }
      });
      onUpdate(results);
    },
    (err) => {
      if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
        handleFirestoreError(err, OperationType.GET, SERVICE_REQUEST_STATUS_COLLECTION);
      }
      console.warn('[Firebase] Service request folder statuses operating in cached/offline state:', err?.message || err);
      if (onError) onError(err);
    }
  );

  return unsubscribe;
}

/**
 * Save or update inspection status for a saved Google Drive folder.
 */
export async function setServiceRequestFolderStatus(params: {
  folderId: string;
  folderName: string;
  status: ServiceRequestFolderStatusType;
  note?: string;
}): Promise<ServiceRequestFolderStatusRecord> {
  const cleanFolderId = params.folderId.trim().slice(0, 128);
  const cleanFolderName = params.folderName.trim().slice(0, 200);
  const cleanNote = (params.note || '').trim().slice(0, 500);

  if (!cleanFolderId) {
    throw new Error('ไม่พบรหัสโฟลเดอร์');
  }
  if (params.status === 'แก้ไข รอเข้าตรวจสอบใหม่' && !cleanNote) {
    throw new Error('กรุณากรอกหมายเหตุสำหรับสถานะ "แก้ไข รอเข้าตรวจสอบใหม่"');
  }

  const record: ServiceRequestFolderStatusRecord = {
    folderId: cleanFolderId,
    folderName: cleanFolderName,
    status: params.status,
    updatedAt: Date.now(),
    ...(cleanNote ? { note: cleanNote } : {})
  };

  try {
    const docRef = doc(db, SERVICE_REQUEST_STATUS_COLLECTION, cleanFolderId);
    await setDoc(docRef, {
      folderId: record.folderId,
      folderName: record.folderName,
      status: record.status,
      updatedAt: record.updatedAt,
      ...(record.note ? { note: record.note } : {})
    });
    return record;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    const code = (err as { code?: string })?.code;
    if (code === 'permission-denied' || message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, `${SERVICE_REQUEST_STATUS_COLLECTION}/${cleanFolderId}`);
    }
    throw err;
  }
}

/**
 * Remove inspection status for a saved Google Drive folder.
 */
export async function deleteServiceRequestFolderStatus(folderId: string): Promise<void> {
  const cleanFolderId = folderId.trim().slice(0, 128);
  if (!cleanFolderId) return;
  try {
    const docRef = doc(db, SERVICE_REQUEST_STATUS_COLLECTION, cleanFolderId);
    await deleteDoc(docRef);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    const code = (err as { code?: string })?.code;
    if (code === 'permission-denied' || message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.DELETE, `${SERVICE_REQUEST_STATUS_COLLECTION}/${cleanFolderId}`);
    }
    throw err;
  }
}
