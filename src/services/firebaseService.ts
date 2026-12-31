import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  enableNetwork,
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { OfficialDocument, Task, User, UserActivity } from '../types';
import { generateId, getVietnamTimestampString, sortOfficialDocuments, sortTasksByStatusAndDate } from '../utils/dateUtils';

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

// Resolve Firebase config: prefer build-time VITE_FIREBASE_* (GitHub Secrets / .env),
// falling back cleanly to the provisioned firebase-applet-config.json.
const fallbackConfig = firebaseConfig as {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
};

const envStr = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\r\n]+/g, '').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (
    lower.includes('your_') ||
    lower.includes('placeholder') ||
    lower === 'example.com' ||
    lower.includes('your-project')
  ) {
    return '';
  }
  return cleaned;
};

const envProjectId = envStr(import.meta.env.VITE_FIREBASE_PROJECT_ID);
const envDatabaseId = envStr(import.meta.env.VITE_FIREBASE_DATABASE_ID);
const usingDifferentProject = Boolean(
  envProjectId && fallbackConfig.projectId && envProjectId !== fallbackConfig.projectId
);

const resolvedFirebaseConfig = {
  apiKey: envStr(import.meta.env.VITE_FIREBASE_API_KEY) || fallbackConfig.apiKey || '',
  authDomain: envStr(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) || fallbackConfig.authDomain || '',
  projectId: envProjectId || fallbackConfig.projectId || '',
  storageBucket:
    envStr(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) || fallbackConfig.storageBucket || '',
  messagingSenderId:
    envStr(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) ||
    fallbackConfig.messagingSenderId ||
    '',
  appId: envStr(import.meta.env.VITE_FIREBASE_APP_ID) || fallbackConfig.appId || '',
};

const dbId =
  envDatabaseId || (usingDifferentProject ? undefined : fallbackConfig.firestoreDatabaseId);

// Initialize Firebase single instance using the resolved database ID.
// - persistentLocalCache + persistentMultipleTabManager: instant 5-20ms IndexedDB reads across tabs
// - experimentalAutoDetectLongPolling: prevents 15-30s WebChannel stalls on school/office networks & WebView2
const app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      dbId || undefined
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
          ignoreUndefinedProperties: true,
        },
        dbId || undefined
      );
    } catch {
      return dbId ? getFirestore(app, dbId) : getFirestore(app);
    }
  }
})();
export const auth = getAuth(app);
export const isFirebaseEnabled = Boolean(
  resolvedFirebaseConfig.projectId && resolvedFirebaseConfig.apiKey
);

export function isFirebaseAuthConfigValid(): boolean {
  const apiKey = resolvedFirebaseConfig.apiKey.trim();
  const authDomain = resolvedFirebaseConfig.authDomain.trim();
  if (!apiKey || !authDomain) return false;
  const lowerKey = apiKey.toLowerCase();
  const lowerDomain = authDomain.toLowerCase();
  if (
    lowerKey.includes('your_') ||
    lowerKey.includes('placeholder') ||
    lowerDomain.includes('your_') ||
    lowerDomain.includes('example.com')
  ) {
    return false;
  }
  return apiKey.length >= 20 && authDomain.includes('.');
}

export function getFirebaseProjectId(): string {
  return resolvedFirebaseConfig.projectId.trim();
}

export function getFirebaseDatabaseId(): string {
  return (dbId || '(default)').trim();
}

export function getFirebaseAuthStatus(): {
  isSignedIn: boolean;
  uid: string | null;
  email: string | null;
  projectId: string;
  databaseId: string;
} {
  return {
    isSignedIn: Boolean(auth?.currentUser?.uid),
    uid: auth?.currentUser?.uid || null,
    email: auth?.currentUser?.email || null,
    projectId: getFirebaseProjectId(),
    databaseId: getFirebaseDatabaseId(),
  };
}

// Zero-warning least-privilege scopes:
// - Base Sign-In: strictly openid, email, profile (NO Drive/Calendar scopes)
// - On-demand File Upload: strictly non-sensitive drive.file ONLY
export const BASE_SCOPES = ['openid', 'email', 'profile'];
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const ALLOWED_EXTRA_SCOPES = new Set<string>([DRIVE_FILE_SCOPE]);

function createGoogleProvider(
  scopes: string[] = BASE_SCOPES,
  promptMode: 'select_account' | 'consent' = 'select_account',
  loginHint?: string
): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  const extraNonSensitive = Array.from(
    new Set(scopes.filter((s) => ALLOWED_EXTRA_SCOPES.has(s)))
  );
  // Base login NEVER calls addScope(...) so Google shows ZERO unverified-app warning
  for (const scope of extraNonSensitive) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {
    prompt: promptMode === 'consent' ? 'consent select_account' : 'select_account',
  };
  if (loginHint && loginHint.trim()) {
    params.login_hint = loginHint.trim();
  }
  provider.setCustomParameters(params);
  return provider;
}

// Access token & granted scopes kept strictly in memory (never in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let cachedGrantedScopes: string[] = [];
let isSigningIn = false;

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function getGrantedScopes(): string[] {
  return [...cachedGrantedScopes];
}

export function setGrantedScopes(scopes: string[]): void {
  cachedGrantedScopes = Array.from(new Set(scopes.filter(Boolean)));
}

export function hasGrantedScope(scope: string): boolean {
  return cachedGrantedScopes.includes(scope);
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
}

export function clearSessionMemory(): void {
  cachedAccessToken = null;
  cachedGrantedScopes = [];
}

export function setAccessToken(token: string | null): void {
  cachedAccessToken = token;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isOfflineFirestoreError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return code === 'unavailable' || msg.includes('the client is offline');
}

// Automatically re-enable Firestore network whenever the browser regains connectivity
if (typeof window !== 'undefined' && isFirebaseEnabled) {
  window.addEventListener('online', () => {
    void enableNetwork(db).catch(() => {});
  });
}

// Validate connection on boot (non-blocking, with retry for WebChannel -> long-polling fallback)
async function testConnection() {
  if (!isFirebaseEnabled || !db) return;
  if (!isFirebaseAuthConfigValid()) {
    console.error('Cấu hình Firebase chưa hợp lệ. Vui lòng kiểm tra firebase-applet-config.json.');
    return;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    // permission-denied / not-found means server IS reachable and online
    if (!isOfflineFirestoreError(error)) return;

    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    try {
      await enableNetwork(db);
      await getDocFromServer(doc(db, 'test', 'connection'));
    } catch (retryError) {
      if (isOfflineFirestoreError(retryError)) {
        console.warn(
          'Không thể kết nối trực tiếp Firestore ngay lúc khởi động (client is offline). Hệ thống sẽ tự động kết nối lại khi mạng ổn định.'
        );
      }
    }
  }
}
void testConnection();

export function mapFirebaseUser(fbUser: FirebaseUser, accessToken?: string | null): User {
  return {
    id: fbUser.uid,
    name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Người dùng Google',
    email: fbUser.email || '',
    picture: fbUser.photoURL || '',
    accessToken: accessToken || undefined,
  };
}

let authReadyResolved = false;
const authReadyWaiters = new Set<() => void>();

export function isAuthReady(): boolean {
  return authReadyResolved;
}

export function waitForAuthReady(timeoutMs = 5000): Promise<void> {
  if (authReadyResolved) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      authReadyWaiters.delete(done);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    authReadyWaiters.add(done);
  });
}

/**
 * Waits for Firebase Auth (onAuthStateChanged) and confirms a real signed-in session
 * with non-null uid and email before ANY Firestore read/write/onSnapshot executes.
 */
export async function ensureFirebaseAuthReady(timeoutMs = 5000): Promise<FirebaseUser | null> {
  if (!isFirebaseEnabled || !auth) return null;
  if (!authReadyResolved) {
    await waitForAuthReady(timeoutMs);
  }
  const current = auth.currentUser;
  if (current && current.uid && current.email) {
    return current;
  }
  return null;
}

export function subscribeToAuth(
  onAuthChange: (user: User | null, hasDriveToken: boolean) => void
): () => void {
  return onAuthStateChanged(auth, (fbUser) => {
    if (!authReadyResolved) {
      authReadyResolved = true;
      authReadyWaiters.forEach((fn) => fn());
      authReadyWaiters.clear();
    }
    if (fbUser) {
      onAuthChange(mapFirebaseUser(fbUser, cachedAccessToken), Boolean(cachedAccessToken));
    } else {
      if (!isSigningIn) {
        cachedAccessToken = null;
      }
      onAuthChange(null, false);
    }
  });
}

/**
 * Interactive Web Google Sign-In (basic scopes only: openid email profile).
 * Must be triggered by a user gesture (click).
 */
export async function signInWithGoogle(forceConsent = false): Promise<{
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
}> {
  return signInWithGoogleScopes(
    BASE_SCOPES,
    forceConsent ? 'consent' : 'select_account'
  );
}

/**
 * On-demand authorization for Web Google Sign-In.
 * Base Sign-In passes ONLY BASE_SCOPES (zero extra scopes, zero warning).
 * Only the non-sensitive drive.file scope is permitted when explicitly requested.
 */
export async function signInWithGoogleScopes(
  requestedScopes: string[] = BASE_SCOPES,
  promptMode: 'select_account' | 'consent' = 'select_account',
  loginHint?: string
): Promise<{
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
}> {
  isSigningIn = true;
  try {
    const allowedExtras = Array.from(
      new Set(requestedScopes.filter((s) => ALLOWED_EXTRA_SCOPES.has(s)))
    );
    const provider = createGoogleProvider(
      [...BASE_SCOPES, ...allowedExtras],
      promptMode,
      loginHint
    );
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    const nextScopes = Array.from(
      new Set([
        ...BASE_SCOPES,
        ...cachedGrantedScopes.filter((s) => ALLOWED_EXTRA_SCOPES.has(s)),
        ...allowedExtras,
      ])
    );
    cachedGrantedScopes = nextScopes;
    return {
      user: mapFirebaseUser(result.user, cachedAccessToken),
      accessToken: cachedAccessToken,
      grantedScopes: [...nextScopes],
    };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Bridges tokens obtained via Electron RFC 8252 Loopback + PKCE flow into Firebase Auth.
 * Ensures auth.currentUser.uid matches Firestore security rules 100%.
 */
export async function signInWithGoogleCredential(
  idToken?: string,
  accessToken?: string,
  grantedScopes?: string[]
): Promise<{
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
}> {
  isSigningIn = true;
  try {
    if (!isFirebaseEnabled) {
      throw new Error('FIREBASE_DISABLED');
    }
    if (!idToken && !accessToken) {
      throw new Error('Thiếu mã xác thực Google (id_token / access_token).');
    }
    const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
    const result = await signInWithCredential(auth, credential);
    if (accessToken) {
      cachedAccessToken = accessToken;
    }
    if (grantedScopes && grantedScopes.length > 0) {
      setGrantedScopes([...cachedGrantedScopes, ...grantedScopes]);
    }
    return {
      user: mapFirebaseUser(result.user, cachedAccessToken),
      accessToken: cachedAccessToken,
      grantedScopes: getGrantedScopes(),
    };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutUser(): Promise<void> {
  clearSessionMemory();
  await signOut(auth);
}

/**
 * Strict Firestore guard: prevents permission errors when signed out or UID mismatches.
 */
export function canUseFirestore(userId?: string | null): boolean {
  return Boolean(
    isFirebaseEnabled &&
      db &&
      userId &&
      userId !== 'guest' &&
      auth?.currentUser &&
      auth.currentUser.uid === userId
  );
}

/**
 * Recursively sanitize payload before writing to Firestore:
 * removes undefined, functions, symbols, NaN/Infinity, converts Date to ms timestamp, flattens nested arrays.
 */
export function sanitizeFirestoreData<T>(input: T): T {
  const clean = (val: unknown): unknown => {
    if (val === undefined || typeof val === 'function' || typeof val === 'symbol') {
      return undefined;
    }
    if (val === null) return null;
    if (typeof val === 'number') {
      return Number.isFinite(val) ? val : null;
    }
    if (val instanceof Date) {
      return val.getTime();
    }
    if (Array.isArray(val)) {
      const flattened: unknown[] = [];
      for (const item of val) {
        if (Array.isArray(item)) {
          for (const nested of item) {
            const c = clean(nested);
            if (c !== undefined) flattened.push(c);
          }
        } else {
          const c = clean(item);
          if (c !== undefined) flattened.push(c);
        }
      }
      return flattened;
    }
    if (typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        const c = clean(v);
        if (c !== undefined) {
          out[k] = c;
        }
      }
      return out;
    }
    return val;
  };
  return clean(input) as T;
}

/**
 * Safe localStorage wrapper handling QuotaExceededError gracefully.
 */
export function safeLocalSave(key: string, data: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch (err) {
    console.warn('Không thể lưu vào bộ nhớ cục bộ (có thể đã đầy dung lượng):', err);
    return false;
  }
}

export function safeLocalRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const tasksKey = (userId: string) => `v_assistant_tasks_${userId}`;
const docsKey = (userId: string) => `v_assistant_official_docs_${userId}`;
const activitiesKey = (userId: string) => `v_assistant_activities_${userId}`;

function getNormalizedAuthEmail(): string {
  return (auth.currentUser?.email || '').trim().toLowerCase();
}

function isSystemAdminAuth(): boolean {
  return getNormalizedAuthEmail() === 'ckhechag@gmail.com';
}

// ==================== TASKS ====================

export async function loadTasks(userId: string): Promise<Task[]> {
  const localData = safeLocalRead<Task[]>(tasksKey(userId), []);
  const fbUser = await ensureFirebaseAuthReady();
  if (!fbUser || !canUseFirestore(userId)) {
    return sortTasksByStatusAndDate(localData);
  }
  try {
    const colRef = collection(db, 'tasks');
    const q = isSystemAdminAuth()
      ? query(colRef, where('userId', '==', fbUser.uid), limit(200))
      : query(colRef, where('userId', '==', fbUser.uid), limit(200));
    const snap = await getDocs(q);
    const remote: Task[] = [];
    snap.forEach((docSnap) => {
      remote.push(docSnap.data() as Task);
    });
    const localMap = new Map(localData.map((t) => [t.id, t]));
    const merged = remote.map((r) => {
      const localMatch = localMap.get(r.id);
      if (localMatch && localMatch.attachments && r.attachments) {
        const mergedAtts = r.attachments.map((att) => {
          if (att.fileId.startsWith('local_') && !att.webViewLink) {
            const found = localMatch.attachments?.find((la) => la.fileId === att.fileId);
            return found || att;
          }
          return att;
        });
        return { ...r, attachments: mergedAtts };
      }
      return r;
    });
    safeLocalSave(tasksKey(userId), merged);
    return sortTasksByStatusAndDate(merged);
  } catch (err) {
    console.warn('Chuyển sang dữ liệu công việc cục bộ do lỗi Firestore:', err);
    return sortTasksByStatusAndDate(localData);
  }
}

function stripLargeDataUrlsFromTask(task: Task): Task {
  if (!task.attachments || task.attachments.length === 0) return task;
  const trimmed = task.attachments.map((att) => {
    if (att.webViewLink && att.webViewLink.startsWith('data:') && att.webViewLink.length > 50_000) {
      return { ...att, webViewLink: undefined };
    }
    return att;
  });
  return { ...task, attachments: trimmed };
}

export async function saveTask(userId: string, task: Task, isNew = true): Promise<Task> {
  const authEmail = getNormalizedAuthEmail();
  const email = (authEmail || task.userEmail || '').trim().toLowerCase();
  const effectiveUid = auth.currentUser?.uid || userId;
  const cleanTask: Task = {
    ...task,
    userId: effectiveUid,
    ...(email ? { userEmail: email } : {}),
    title: task.title.trim().slice(0, 512),
    shortDescription: task.shortDescription?.slice(0, 2048),
    linkUrl: task.linkUrl?.slice(0, 2048),
    detailedNotes: task.detailedNotes?.slice(0, 16000),
    updatedAt: Date.now(),
    createdAt: task.createdAt || Date.now(),
  };

  const existingLocal = safeLocalRead<Task[]>(tasksKey(userId), []);
  const nextLocal = [cleanTask, ...existingLocal.filter((t) => t.id !== cleanTask.id)];
  safeLocalSave(tasksKey(userId), nextLocal);

  if (canUseFirestore(userId) && authEmail) {
    const fsPayload = sanitizeFirestoreData(stripLargeDataUrlsFromTask(cleanTask));
    const path = `tasks/${cleanTask.id}`;
    const docRef = doc(db, 'tasks', cleanTask.id);
    try {
      if (isNew) {
        await setDoc(docRef, fsPayload);
      } else {
        await updateDoc(docRef, fsPayload);
      }
    } catch (err) {
      if (!isNew) {
        try {
          await setDoc(docRef, fsPayload, { merge: true });
          return cleanTask;
        } catch (innerErr) {
          handleFirestoreError(innerErr, OperationType.WRITE, path);
        }
      }
      handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
    }
  }
  return cleanTask;
}

export async function deleteTaskRecord(userId: string, taskId: string): Promise<void> {
  const existingLocal = safeLocalRead<Task[]>(tasksKey(userId), []);
  safeLocalSave(
    tasksKey(userId),
    existingLocal.filter((t) => t.id !== taskId)
  );
  if (canUseFirestore(userId) && getNormalizedAuthEmail()) {
    try {
      await deleteDoc(doc(db, 'tasks', taskId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `tasks/${taskId}`);
    }
  }
}

// ==================== OFFICIAL DOCUMENTS ====================

export async function loadOfficialDocuments(userId: string): Promise<OfficialDocument[]> {
  const localData = safeLocalRead<OfficialDocument[]>(docsKey(userId), []);
  const fbUser = await ensureFirebaseAuthReady();
  if (!fbUser || !canUseFirestore(userId)) {
    return sortOfficialDocuments(localData);
  }
  try {
    const q = query(
      collection(db, 'official_documents'),
      where('userId', '==', fbUser.uid),
      limit(300)
    );
    const snap = await getDocs(q);
    const remote: OfficialDocument[] = [];
    snap.forEach((docSnap) => {
      remote.push(docSnap.data() as OfficialDocument);
    });
    const localMap = new Map(localData.map((d) => [d.id, d]));
    const merged = remote.map((r) => {
      const localMatch = localMap.get(r.id);
      if (localMatch && localMatch.attachments && r.attachments) {
        const mergedAtts = r.attachments.map((att) => {
          if (att.id.startsWith('local_') && !att.dataUrl) {
            const found = localMatch.attachments.find((la) => la.id === att.id);
            return found || att;
          }
          return att;
        });
        return { ...r, attachments: mergedAtts };
      }
      return r;
    });
    safeLocalSave(docsKey(userId), merged);
    return sortOfficialDocuments(merged);
  } catch (err) {
    console.warn('Chuyển sang dữ liệu văn bản cục bộ do lỗi Firestore:', err);
    return sortOfficialDocuments(localData);
  }
}

function stripLargeDataUrlsFromDoc(docItem: OfficialDocument): OfficialDocument {
  if (!docItem.attachments || docItem.attachments.length === 0) return docItem;
  const trimmed = docItem.attachments.map((att) => {
    if (att.dataUrl && att.dataUrl.length > 50_000) {
      return { ...att, dataUrl: undefined };
    }
    return att;
  });
  return { ...docItem, attachments: trimmed };
}

export async function saveOfficialDocument(
  userId: string,
  docItem: OfficialDocument
): Promise<OfficialDocument> {
  const authEmail = getNormalizedAuthEmail();
  const email = (authEmail || docItem.userEmail || '').trim().toLowerCase();
  const effectiveUid = auth.currentUser?.uid || userId;
  const cleanDoc: OfficialDocument = {
    ...docItem,
    userId: effectiveUid,
    ...(email ? { userEmail: email } : {}),
    docNumber: docItem.docNumber.trim().slice(0, 256),
    summary: docItem.summary.trim().slice(0, 4096),
    source: docItem.source.trim().slice(0, 512),
    updatedAt: Date.now(),
    createdAt: docItem.createdAt || Date.now(),
  };

  const existingLocal = safeLocalRead<OfficialDocument[]>(docsKey(userId), []);
  safeLocalSave(docsKey(userId), [
    cleanDoc,
    ...existingLocal.filter((d) => d.id !== cleanDoc.id),
  ]);

  if (canUseFirestore(userId) && authEmail) {
    const fsPayload = sanitizeFirestoreData(stripLargeDataUrlsFromDoc(cleanDoc));
    try {
      await setDoc(doc(db, 'official_documents', cleanDoc.id), fsPayload, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `official_documents/${cleanDoc.id}`);
    }
  }
  return cleanDoc;
}

export async function deleteOfficialDocumentRecord(
  userId: string,
  docId: string
): Promise<void> {
  const existingLocal = safeLocalRead<OfficialDocument[]>(docsKey(userId), []);
  safeLocalSave(
    docsKey(userId),
    existingLocal.filter((d) => d.id !== docId)
  );
  if (canUseFirestore(userId) && getNormalizedAuthEmail()) {
    try {
      await deleteDoc(doc(db, 'official_documents', docId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `official_documents/${docId}`);
    }
  }
}

// ==================== USER ACTIVITIES ====================

export async function logUserActivity(
  user: User,
  action: string,
  module: UserActivity['module'],
  details?: string
): Promise<void> {
  const userId = auth.currentUser?.uid || user.id || 'guest';
  const authEmail = getNormalizedAuthEmail();
  const entry: UserActivity = {
    id: generateId('act'),
    userId,
    userEmail: authEmail || (user.email || '').trim().toLowerCase(),
    userName: user.name || '',
    action: action.slice(0, 256),
    module,
    details: details?.slice(0, 2048),
    createdAt: getVietnamTimestampString(),
    timestamp: Date.now(),
  };

  const existingLocal = safeLocalRead<UserActivity[]>(activitiesKey(userId), []);
  const nextLocal = [entry, ...existingLocal].slice(0, 200);
  safeLocalSave(activitiesKey(userId), nextLocal);

  if (canUseFirestore(user.id) && authEmail) {
    try {
      await setDoc(doc(db, 'user_activities', entry.id), sanitizeFirestoreData(entry));
    } catch (err) {
      console.warn('Không thể ghi nhật ký hoạt động lên Firestore:', err);
    }
  }
}
