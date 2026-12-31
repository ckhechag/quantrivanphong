import { User } from '../types';
import { ElectronAuthResult } from '../electron';
import {
  BASE_SCOPES,
  DRIVE_FILE_SCOPE,
  auth,
  clearSessionMemory,
  getAccessToken,
  getGrantedScopes,
  hasGrantedScope,
  isFirebaseAuthConfigValid,
  isFirebaseEnabled,
  setAccessToken,
  setGrantedScopes,
  signInWithGoogleCredential,
  signInWithGoogleScopes,
  signOutUser,
} from './firebaseService';
import { setDriveTokenRefresher } from './driveService';
import { ensureDesktopBridge, isDesktopRuntime } from './desktopBridge';

export const FIREBASE_DESKTOP_SYNC_WARNING =
  'Đã đăng nhập Google thành công. Để đồng bộ KPI nhiều người dùng, quản trị viên cần bật Authentication (Google) trên Firebase Console.';

export const FIREBASE_WEB_CONFIG_NOT_FOUND_MSG =
  'Dự án Firebase chưa bật phương thức đăng nhập Google (Authentication → Sign-in method → Google).';

export { BASE_SCOPES, DRIVE_FILE_SCOPE, isDesktopRuntime };

export interface FirebaseAudienceErrorInfo {
  audienceClientId: string;
  firebaseProjectNumber: string | null;
}

export interface DualAuthResult {
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
  firebaseSynced: boolean;
  firebaseSyncWarning?: string;
  firebaseAuthErrorCode?: string;
  firebaseAuthErrorMessage?: string;
  firebaseAudienceError?: FirebaseAudienceErrorInfo | null;
  desktopClientId?: string;
}

export interface DualAuthError {
  cancelled?: boolean;
  code?: string;
  message: string;
}

export interface DesktopSessionReadyPayload {
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
  isSyncingFirebase?: boolean;
}

interface CachedDesktopAuthPayload {
  user: User;
  idToken?: string;
  accessToken?: string;
  grantedScopes: string[];
  clientId?: string;
}

// In-memory only (cleared on sign-out) so "Thử đồng bộ lại ngay" needs zero re-login
let lastDesktopAuthPayload: CachedDesktopAuthPayload | null = null;
let silentRefreshInFlight: Promise<{
  synced: boolean;
  errorCode?: string;
  errorMessage?: string;
  audienceError?: FirebaseAudienceErrorInfo | null;
}> | null = null;

function isAudienceOrIdTokenError(code: string, message: string): boolean {
  const lower = message.toLowerCase();
  if (code === 'auth/invalid-credential' && (lower.includes('id_token') || lower.includes('audience'))) {
    return true;
  }
  return (
    lower.includes('id_token is not allowed') ||
    lower.includes('its audience') ||
    lower.includes('not authorized to be used in the project')
  );
}

/**
 * Extracts the OAuth 2.0 Desktop Client ID and Firebase project_number from
 * Firebase Auth's `auth/invalid-credential` audience mismatch error message.
 */
export function extractFirebaseAudienceError(
  message?: string | null,
  fallbackClientId?: string | null
): FirebaseAudienceErrorInfo | null {
  const raw = (message || '').trim();
  if (!raw && !fallbackClientId) return null;
  const lower = raw.toLowerCase();
  const looksLikeAudienceMismatch =
    lower.includes('id_token') ||
    lower.includes('audience') ||
    lower.includes('not authorized to be used in the project') ||
    lower.includes('safelist');
  if (!looksLikeAudienceMismatch) return null;

  const clientMatch =
    raw.match(/audience\s*\([^)]*\)\s*is\s*([a-zA-Z0-9._-]+\.apps\.googleusercontent\.com)/i) ||
    raw.match(/(\d+-[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com)/i);
  const projectMatch = raw.match(/project_number\s*:\s*(\d+)/i);

  const audienceClientId = (clientMatch?.[1] || fallbackClientId || '').trim();
  if (!audienceClientId) return null;
  return {
    audienceClientId,
    firebaseProjectNumber: projectMatch?.[1] || null,
  };
}

export function isElectronAuthAvailable(): boolean {
  if (!isDesktopRuntime()) return false;
  const api = ensureDesktopBridge();
  return Boolean(api?.auth);
}

function getFirebaseErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code?: unknown }).code || '');
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (msg.includes('auth/configuration-not-found')) return 'auth/configuration-not-found';
  if (msg.includes('auth/unauthorized-domain')) return 'auth/unauthorized-domain';
  if (msg.includes('auth/popup-blocked')) return 'auth/popup-blocked';
  if (msg.includes('auth/cancelled-popup-request')) return 'auth/cancelled-popup-request';
  if (msg.includes('auth/invalid-credential')) return 'auth/invalid-credential';
  return '';
}

function filterAllowedScopes(scopes: string[]): string[] {
  return Array.from(new Set(scopes.filter((s) => s === DRIVE_FILE_SCOPE)));
}

function mapElectronResultToUser(res: ElectronAuthResult): User {
  if (res.user && (res.user.email || res.user.id)) {
    return {
      id: res.user.id || res.user.email || 'google_user',
      name:
        res.user.name ||
        (res.user.email ? res.user.email.split('@')[0] : 'Người dùng Google'),
      email: res.user.email || '',
      picture: res.user.picture || '',
      accessToken: res.accessToken || res.user.accessToken || undefined,
    };
  }
  const acc = res.account;
  const email = acc?.email || '';
  return {
    id: acc?.id || email || 'google_user',
    name: acc?.name || (email ? email.split('@')[0] : 'Người dùng Google'),
    email,
    picture: acc?.picture || '',
    accessToken: res.accessToken || undefined,
  };
}

/**
 * Bridges tokens to Firebase Auth independently (non-blocking).
 * Priority fallback:
 *   1) GoogleAuthProvider.credential(idToken, accessToken)
 *   2) If auth/invalid-credential mentions id_token / audience AND accessToken exists,
 *      automatically retry GoogleAuthProvider.credential(null, accessToken).
 * Confirms auth.currentUser.email matches baseUser.email before declaring synced.
 */
async function tryBridgeFirebase(
  baseUser: User,
  idToken?: string,
  accessToken?: string,
  grantedScopes?: string[],
  desktopClientId?: string
): Promise<{
  user: User;
  firebaseSynced: boolean;
  firebaseSyncWarning?: string;
  firebaseAuthErrorCode?: string;
  firebaseAuthErrorMessage?: string;
  firebaseAudienceError?: FirebaseAudienceErrorInfo | null;
}> {
  if (!isFirebaseEnabled || !isFirebaseAuthConfigValid()) {
    const msg = 'Cấu hình Firebase Auth chưa hợp lệ hoặc chưa được bật.';
    console.error('[Firebase Auth Bridge]', { code: 'auth/config-invalid', message: msg });
    return {
      user: baseUser,
      firebaseSynced: false,
      firebaseSyncWarning: msg,
      firebaseAuthErrorCode: 'auth/config-invalid',
      firebaseAuthErrorMessage: msg,
      firebaseAudienceError: null,
    };
  }
  if (!idToken && !accessToken) {
    const msg = 'Thiếu id_token và access_token từ Google OAuth để đồng bộ Firebase Auth.';
    console.error('[Firebase Auth Bridge]', { code: 'auth/missing-token', message: msg });
    return {
      user: baseUser,
      firebaseSynced: false,
      firebaseSyncWarning: msg,
      firebaseAuthErrorCode: 'auth/missing-token',
      firebaseAuthErrorMessage: msg,
      firebaseAudienceError: null,
    };
  }

  const verifyMatchedEmail = (bridgedUser: User): boolean => {
    const expected = (baseUser.email || '').trim().toLowerCase();
    const actual = (auth?.currentUser?.email || bridgedUser.email || '').trim().toLowerCase();
    if (!expected) return Boolean(actual);
    return actual === expected;
  };

  let firstError: unknown = null;
  try {
    const bridged = await signInWithGoogleCredential(idToken, accessToken, grantedScopes);
    if (!verifyMatchedEmail(bridged.user)) {
      const msg = `Email phiên Firebase (${auth?.currentUser?.email || 'trống'}) không khớp với tài khoản Google (${baseUser.email}).`;
      console.error('[Firebase Auth Bridge] Lệch email:', msg);
      return {
        user: baseUser,
        firebaseSynced: false,
        firebaseSyncWarning: msg,
        firebaseAuthErrorCode: 'auth/email-mismatch',
        firebaseAuthErrorMessage: msg,
        firebaseAudienceError: null,
      };
    }
    console.info('[Firebase Auth Bridge] Đồng bộ Firebase Auth thành công (id_token + access_token):', {
      uid: bridged.user.id,
      email: bridged.user.email,
    });
    return {
      user: {
        ...bridged.user,
        name: bridged.user.name || baseUser.name,
        email: bridged.user.email || baseUser.email,
        picture: bridged.user.picture || baseUser.picture,
        accessToken: accessToken || bridged.user.accessToken,
      },
      firebaseSynced: true,
      firebaseAudienceError: null,
    };
  } catch (err) {
    firstError = err;
    const code = getFirebaseErrorCode(err) || 'auth/bridge-failed';
    const rawMsg = err instanceof Error ? err.message : String(err || 'Lỗi đồng bộ Firebase Auth');

    // Automatic fallback: retry using access_token only if id_token audience was rejected
    if (isAudienceOrIdTokenError(code, rawMsg) && idToken && accessToken) {
      console.warn(
        '[Firebase Auth Bridge] id_token bị từ chối do audience/safelist — đang tự động thử lại bằng access_token...'
      );
      try {
        const fallbackBridged = await signInWithGoogleCredential(
          undefined,
          accessToken,
          grantedScopes
        );
        if (!verifyMatchedEmail(fallbackBridged.user)) {
          const mismatchMsg = `Email phiên Firebase (${auth?.currentUser?.email || 'trống'}) không khớp với tài khoản Google (${baseUser.email}).`;
          return {
            user: baseUser,
            firebaseSynced: false,
            firebaseSyncWarning: mismatchMsg,
            firebaseAuthErrorCode: 'auth/email-mismatch',
            firebaseAuthErrorMessage: mismatchMsg,
            firebaseAudienceError: null,
          };
        }
        console.info(
          '[Firebase Auth Bridge] Đồng bộ Firebase Auth thành công qua fallback access_token:',
          { uid: fallbackBridged.user.id, email: fallbackBridged.user.email }
        );
        return {
          user: {
            ...fallbackBridged.user,
            name: fallbackBridged.user.name || baseUser.name,
            email: fallbackBridged.user.email || baseUser.email,
            picture: fallbackBridged.user.picture || baseUser.picture,
            accessToken: accessToken || fallbackBridged.user.accessToken,
          },
          firebaseSynced: true,
          firebaseAudienceError: null,
        };
      } catch (fallbackErr) {
        const fbCode = getFirebaseErrorCode(fallbackErr) || code;
        const fbMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr || rawMsg);
        const audienceError =
          extractFirebaseAudienceError(fbMsg, desktopClientId) ||
          extractFirebaseAudienceError(rawMsg, desktopClientId);
        console.error('[Firebase Auth Bridge] Cả 2 cách đồng bộ đều thất bại:', {
          firstError: rawMsg,
          fallbackCode: fbCode,
          fallbackMessage: fbMsg,
          audienceError,
        });
        const warning =
          fbCode === 'auth/configuration-not-found'
            ? `${FIREBASE_DESKTOP_SYNC_WARNING} (${fbCode})`
            : `Không thể đồng bộ phiên Google sang Firebase Auth (${fbCode}): ${fbMsg}`;
        return {
          user: baseUser,
          firebaseSynced: false,
          firebaseSyncWarning: warning,
          firebaseAuthErrorCode: fbCode,
          firebaseAuthErrorMessage: rawMsg,
          firebaseAudienceError: audienceError,
        };
      }
    }

    const audienceError = extractFirebaseAudienceError(rawMsg, desktopClientId);
    const warning =
      code === 'auth/configuration-not-found'
        ? `${FIREBASE_DESKTOP_SYNC_WARNING} (${code})`
        : `Không thể đồng bộ phiên Google sang Firebase Auth (${code}): ${rawMsg}`;
    console.error('[Firebase Auth Bridge] Thất bại:', {
      code,
      message: rawMsg,
      firstError,
      audienceError,
    });
    return {
      user: baseUser,
      firebaseSynced: false,
      firebaseSyncWarning: warning,
      firebaseAuthErrorCode: code,
      firebaseAuthErrorMessage: rawMsg,
      firebaseAudienceError: audienceError,
    };
  }
}

/**
 * Web/PWA base Sign-In: strictly openid email profile (ZERO Drive/Calendar scopes, ZERO warning).
 */
export async function signInWithGoogleWeb(): Promise<DualAuthResult> {
  if (!isFirebaseAuthConfigValid()) {
    const err: DualAuthError = {
      code: 'auth/configuration-not-found',
      message: FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
    };
    throw err;
  }

  try {
    const webRes = await signInWithGoogleScopes(BASE_SCOPES, 'select_account');
    return { ...webRes, firebaseSynced: true };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    if (code === 'auth/configuration-not-found') {
      const mapped: DualAuthError = {
        code: 'auth/configuration-not-found',
        message: FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
      };
      throw mapped;
    }
    throw err;
  }
}

/**
 * Web/PWA on-demand non-sensitive Drive access (strictly drive.file only).
 */
export async function requestDriveFileAccessWeb(loginHint?: string): Promise<DualAuthResult> {
  if (!isFirebaseAuthConfigValid()) {
    const err: DualAuthError = {
      code: 'auth/configuration-not-found',
      message: FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
    };
    throw err;
  }

  const hint = loginHint || auth?.currentUser?.email || undefined;
  try {
    const webRes = await signInWithGoogleScopes([DRIVE_FILE_SCOPE], 'consent', hint);
    return { ...webRes, firebaseSynced: true };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    if (code === 'auth/configuration-not-found') {
      const mapped: DualAuthError = {
        code: 'auth/configuration-not-found',
        message: FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
      };
      throw mapped;
    }
    throw err;
  }
}

/**
 * 1-tap Base Sign-In (STRICTLY openid email profile — ZERO sensitive scopes, ZERO warning).
 * - Desktop App (Tauri v2 / .exe): invokes Rust OAuth Loopback + PKCE S256
 *   (`google_auth_sign_in`). NEVER falls back to Firebase Web signInWithPopup.
 * - Web / PWA Browser: invokes signInWithGoogleWeb() with BASE_SCOPES only.
 */
export async function signInWithGoogleDualMode(options?: {
  onDesktopSessionReady?: (session: DesktopSessionReadyPayload) => void;
}): Promise<DualAuthResult> {
  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (!api?.auth) {
      const err: DualAuthError = {
        code: 'DESKTOP_BRIDGE_UNAVAILABLE',
        message: 'Không thể kết nối cầu nối đăng nhập Desktop App (Tauri). Vui lòng khởi động lại MY WORK.',
      };
      throw err;
    }

    const res = await api.auth.signIn({
      scopes: BASE_SCOPES,
      prompt: 'select_account',
    });

    if (!res.ok && !res.success) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Không thể hoàn tất đăng nhập Google.',
      };
      throw err;
    }

    const grantedScopes = res.grantedScopes?.length ? res.grantedScopes : BASE_SCOPES;
    if (res.accessToken) setAccessToken(res.accessToken);
    setGrantedScopes(grantedScopes);

    const desktopUser = mapElectronResultToUser(res);
    lastDesktopAuthPayload = {
      user: desktopUser,
      idToken: res.idToken,
      accessToken: res.accessToken,
      grantedScopes,
      clientId: res.clientId,
    };

    // Notify caller that Desktop OAuth succeeded and Firebase Auth sync is now running
    options?.onDesktopSessionReady?.({
      user: desktopUser,
      accessToken: res.accessToken || null,
      grantedScopes,
      isSyncingFirebase: true,
    });

    const {
      user,
      firebaseSynced,
      firebaseSyncWarning,
      firebaseAuthErrorCode,
      firebaseAuthErrorMessage,
      firebaseAudienceError,
    } = await tryBridgeFirebase(
      desktopUser,
      res.idToken,
      res.accessToken,
      grantedScopes,
      res.clientId
    );

    return {
      user,
      accessToken: res.accessToken || null,
      grantedScopes: getGrantedScopes().length ? getGrantedScopes() : grantedScopes,
      firebaseSynced,
      firebaseSyncWarning,
      firebaseAuthErrorCode,
      firebaseAuthErrorMessage,
      firebaseAudienceError,
      desktopClientId: res.clientId,
    };
  }

  return await signInWithGoogleWeb();
}

/**
 * On-demand non-sensitive authorization for Google Drive ONLY (drive.file).
 * Any scope other than drive.file is strictly ignored.
 */
export async function requestAdditionalGoogleScopes(
  scopes: string[],
  options?: {
    loginHint?: string;
    onDesktopSessionReady?: (session: DesktopSessionReadyPayload) => void;
  }
): Promise<DualAuthResult> {
  const safeScopes = filterAllowedScopes(scopes);
  if (safeScopes.length === 0) {
    const err: DualAuthError = {
      code: 'DISALLOWED_SCOPE',
      message: 'MY WORK chỉ yêu cầu quyền phi nhạy cảm drive.file khi tải tệp lên Google Drive.',
    };
    throw err;
  }

  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (!api?.auth) {
      const err: DualAuthError = {
        code: 'DESKTOP_BRIDGE_UNAVAILABLE',
        message: 'Không thể kết nối cầu nối cấp quyền Google trên Desktop App. Vui lòng khởi động lại MY WORK.',
      };
      throw err;
    }

    const res = api.auth.requestDriveScope
      ? await api.auth.requestDriveScope(options?.loginHint)
      : await api.auth.requestAdditionalScopes([DRIVE_FILE_SCOPE]);

    if (!res.ok && !res.success) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Chưa được cấp quyền lưu tệp trên Google Drive.',
      };
      throw err;
    }

    const grantedScopes = res.grantedScopes?.length
      ? Array.from(new Set([...getGrantedScopes(), ...res.grantedScopes]))
      : getGrantedScopes();
    if (res.accessToken) setAccessToken(res.accessToken);
    if (grantedScopes.length) setGrantedScopes(grantedScopes);

    const desktopUser = mapElectronResultToUser(res);
    lastDesktopAuthPayload = {
      user: desktopUser,
      idToken: res.idToken || lastDesktopAuthPayload?.idToken,
      accessToken: res.accessToken || lastDesktopAuthPayload?.accessToken,
      grantedScopes,
      clientId: res.clientId || lastDesktopAuthPayload?.clientId,
    };

    options?.onDesktopSessionReady?.({
      user: desktopUser,
      accessToken: res.accessToken || getAccessToken(),
      grantedScopes,
      isSyncingFirebase: true,
    });

    const {
      user,
      firebaseSynced,
      firebaseSyncWarning,
      firebaseAuthErrorCode,
      firebaseAuthErrorMessage,
      firebaseAudienceError,
    } = await tryBridgeFirebase(
      desktopUser,
      res.idToken,
      res.accessToken,
      grantedScopes,
      res.clientId
    );

    return {
      user,
      accessToken: res.accessToken || getAccessToken(),
      grantedScopes,
      firebaseSynced,
      firebaseSyncWarning,
      firebaseAuthErrorCode,
      firebaseAuthErrorMessage,
      firebaseAudienceError,
      desktopClientId: res.clientId,
    };
  }

  return await requestDriveFileAccessWeb(options?.loginHint);
}

/**
 * Returns a valid access token for the non-sensitive drive.file scope.
 */
export async function getValidGoogleAccessToken(
  requiredScope: string = DRIVE_FILE_SCOPE,
  interactive = false,
  loginHint?: string
): Promise<{ accessToken: string | null; grantedScopes: string[] }> {
  if (requiredScope !== DRIVE_FILE_SCOPE) {
    return { accessToken: null, grantedScopes: getGrantedScopes() };
  }

  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (!api?.auth) {
      return { accessToken: null, grantedScopes: getGrantedScopes() };
    }
    const refreshed = await api.auth.getValidAccessToken(DRIVE_FILE_SCOPE);
    if (refreshed.grantedScopes?.length) {
      setGrantedScopes(refreshed.grantedScopes);
    }
    if (refreshed.ok && refreshed.accessToken) {
      setAccessToken(refreshed.accessToken);
      return {
        accessToken: refreshed.accessToken,
        grantedScopes: refreshed.grantedScopes || getGrantedScopes(),
      };
    }

    if (!interactive) {
      return {
        accessToken: null,
        grantedScopes: refreshed.grantedScopes || getGrantedScopes(),
      };
    }

    const granted = await requestAdditionalGoogleScopes([DRIVE_FILE_SCOPE], { loginHint });
    return {
      accessToken: granted.accessToken,
      grantedScopes: granted.grantedScopes,
    };
  }

  // Web mode: check in-memory token & drive.file scope
  const currentToken = getAccessToken();
  if (currentToken && hasGrantedScope(DRIVE_FILE_SCOPE)) {
    return {
      accessToken: currentToken,
      grantedScopes: getGrantedScopes(),
    };
  }

  if (!interactive) {
    return {
      accessToken: null,
      grantedScopes: getGrantedScopes(),
    };
  }

  const granted = await requestDriveFileAccessWeb(loginHint);
  return {
    accessToken: granted.accessToken,
    grantedScopes: granted.grantedScopes,
  };
}

/**
 * Forces a fresh Drive access token via Desktop refresh_token (used for transparent 401 retry).
 */
export async function forceRefreshGoogleAccessToken(
  requiredScope: string = DRIVE_FILE_SCOPE
): Promise<string | null> {
  if (requiredScope !== DRIVE_FILE_SCOPE) return null;
  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (api?.auth.forceRefreshToken) {
      try {
        const refreshed = await api.auth.forceRefreshToken(DRIVE_FILE_SCOPE);
        if (refreshed.grantedScopes?.length) {
          setGrantedScopes(refreshed.grantedScopes);
        }
        if (refreshed.ok && refreshed.accessToken) {
          setAccessToken(refreshed.accessToken);
          return refreshed.accessToken;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Register automatic transparent 401 retry refresher for Google Drive (drive.file only)
setDriveTokenRefresher(() => forceRefreshGoogleAccessToken(DRIVE_FILE_SCOPE));

/**
 * Restores Desktop encrypted OAuth session (profile + access token + scopes) on app boot
 * without opening a browser window. Never logs out when offline.
 */
export async function restoreDesktopAuthSilently(): Promise<{
  isSignedIn: boolean;
  user: User | null;
  accessToken: string | null;
  grantedScopes: string[];
  hasDriveAccess: boolean;
  firebaseSynced: boolean;
  firebaseSyncWarning?: string;
  firebaseAuthErrorCode?: string;
  firebaseAuthErrorMessage?: string;
  firebaseAudienceError?: FirebaseAudienceErrorInfo | null;
  desktopClientId?: string;
  secureStorageAvailable: boolean;
  offline?: boolean;
}> {
  if (!isDesktopRuntime()) {
    const scopes = getGrantedScopes();
    return {
      isSignedIn: false,
      user: null,
      accessToken: getAccessToken(),
      grantedScopes: scopes,
      hasDriveAccess: Boolean(getAccessToken() && scopes.includes(DRIVE_FILE_SCOPE)),
      firebaseSynced: isFirebaseEnabled,
      secureStorageAvailable: false,
      offline: false,
    };
  }

  const api = ensureDesktopBridge();
  if (!api?.auth) {
    return {
      isSignedIn: false,
      user: null,
      accessToken: null,
      grantedScopes: [],
      hasDriveAccess: false,
      firebaseSynced: false,
      secureStorageAvailable: false,
      offline: false,
    };
  }

  const status = await api.auth.getAuthStatus();
  const restored = await api.auth.restoreSession();

  if (!restored.ok && !restored.success) {
    return {
      isSignedIn: false,
      user: null,
      accessToken: null,
      grantedScopes: [],
      hasDriveAccess: false,
      firebaseSynced: false,
      secureStorageAvailable: status.secureStorageAvailable,
      offline: false,
    };
  }

  const grantedScopes = restored.grantedScopes?.length ? restored.grantedScopes : BASE_SCOPES;
  if (restored.accessToken) setAccessToken(restored.accessToken);
  setGrantedScopes(grantedScopes);

  const desktopUser = mapElectronResultToUser(restored);
  lastDesktopAuthPayload = {
    user: desktopUser,
    idToken: restored.idToken,
    accessToken: restored.accessToken,
    grantedScopes,
    clientId: restored.clientId,
  };

  let bridge = await tryBridgeFirebase(
    desktopUser,
    restored.idToken,
    restored.accessToken,
    grantedScopes,
    restored.clientId
  );

  // If cached tokens were stale on reopen and we are online, silently refresh via google_auth_refresh_session
  if (
    !bridge.firebaseSynced &&
    !restored.offline &&
    !bridge.firebaseAudienceError &&
    api.auth.refreshSession
  ) {
    try {
      const fresh = await api.auth.refreshSession();
      if (fresh.ok && (fresh.idToken || fresh.accessToken)) {
        lastDesktopAuthPayload = {
          user: desktopUser,
          idToken: fresh.idToken,
          accessToken: fresh.accessToken,
          grantedScopes: fresh.grantedScopes?.length ? fresh.grantedScopes : grantedScopes,
          clientId: fresh.clientId || restored.clientId,
        };
        if (fresh.accessToken) setAccessToken(fresh.accessToken);
        bridge = await tryBridgeFirebase(
          desktopUser,
          fresh.idToken,
          fresh.accessToken,
          lastDesktopAuthPayload.grantedScopes,
          lastDesktopAuthPayload.clientId
        );
      }
    } catch {
      // Keep original bridge error
    }
  }

  const hasDriveAccess = Boolean(
    (lastDesktopAuthPayload?.accessToken || restored.accessToken) &&
      grantedScopes.includes(DRIVE_FILE_SCOPE)
  );

  return {
    isSignedIn: true,
    user: bridge.user,
    accessToken: lastDesktopAuthPayload?.accessToken || restored.accessToken || null,
    grantedScopes,
    hasDriveAccess,
    firebaseSynced: bridge.firebaseSynced,
    firebaseSyncWarning: bridge.firebaseSyncWarning,
    firebaseAuthErrorCode: bridge.firebaseAuthErrorCode,
    firebaseAuthErrorMessage: bridge.firebaseAuthErrorMessage,
    firebaseAudienceError: bridge.firebaseAudienceError,
    desktopClientId: lastDesktopAuthPayload?.clientId || restored.clientId,
    secureStorageAvailable: status.secureStorageAvailable,
    offline: Boolean(restored.offline),
  };
}

/**
 * Re-attempts Firebase Auth sync using the most recent in-memory Desktop Google tokens
 * (falling back to a silent google_auth_refresh_session call if needed).
 * Users do NOT need to sign in again after adding the Client ID to Firebase Safelist.
 */
export async function retryDesktopFirebaseSync(): Promise<DualAuthResult | null> {
  if (!isDesktopRuntime()) return null;
  const api = ensureDesktopBridge();

  let payload = lastDesktopAuthPayload;
  if ((!payload || (!payload.idToken && !payload.accessToken)) && api?.auth) {
    const refreshed = api.auth.refreshSession
      ? await api.auth.refreshSession()
      : await api.auth.forceRefreshToken();
    if (refreshed.ok && (refreshed.idToken || refreshed.accessToken)) {
      const acc = refreshed.account;
      const email = acc?.email || payload?.user.email || '';
      const user: User = payload?.user || {
        id: acc?.id || email || 'google_user',
        name: acc?.name || (email ? email.split('@')[0] : 'Người dùng Google'),
        email,
        picture: acc?.picture || '',
        accessToken: refreshed.accessToken,
      };
      payload = {
        user,
        idToken: refreshed.idToken,
        accessToken: refreshed.accessToken,
        grantedScopes: refreshed.grantedScopes?.length ? refreshed.grantedScopes : BASE_SCOPES,
        clientId: refreshed.clientId,
      };
      lastDesktopAuthPayload = payload;
      if (refreshed.accessToken) setAccessToken(refreshed.accessToken);
      if (refreshed.grantedScopes?.length) setGrantedScopes(refreshed.grantedScopes);
    }
  }

  if (!payload) return null;

  let res = await tryBridgeFirebase(
    payload.user,
    payload.idToken,
    payload.accessToken,
    payload.grantedScopes,
    payload.clientId
  );

  // If still failing with non-audience token expiry, try one fresh token exchange from Rust
  if (!res.firebaseSynced && !res.firebaseAudienceError && api?.auth?.refreshSession) {
    try {
      const fresh = await api.auth.refreshSession();
      if (fresh.ok && (fresh.idToken || fresh.accessToken)) {
        payload = {
          user: payload.user,
          idToken: fresh.idToken,
          accessToken: fresh.accessToken,
          grantedScopes: fresh.grantedScopes?.length ? fresh.grantedScopes : payload.grantedScopes,
          clientId: fresh.clientId || payload.clientId,
        };
        lastDesktopAuthPayload = payload;
        if (fresh.accessToken) setAccessToken(fresh.accessToken);
        res = await tryBridgeFirebase(
          payload.user,
          payload.idToken,
          payload.accessToken,
          payload.grantedScopes,
          payload.clientId
        );
      }
    } catch {
      // Return original result
    }
  }

  return {
    user: res.user,
    accessToken: payload.accessToken || null,
    grantedScopes: getGrantedScopes().length ? getGrantedScopes() : payload.grantedScopes,
    firebaseSynced: res.firebaseSynced,
    firebaseSyncWarning: res.firebaseSyncWarning,
    firebaseAuthErrorCode: res.firebaseAuthErrorCode,
    firebaseAuthErrorMessage: res.firebaseAuthErrorMessage,
    firebaseAudienceError: res.firebaseAudienceError,
    desktopClientId: payload.clientId,
  };
}

/**
 * Silent background recovery when a Desktop Google session exists
 * but Firebase Auth `auth.currentUser` is null (e.g. clicking "Kiểm tra lại quyền ngay").
 */
export async function ensureDesktopFirebaseSessionSynced(
  desktopUser?: User
): Promise<{
  synced: boolean;
  errorCode?: string;
  errorMessage?: string;
  audienceError?: FirebaseAudienceErrorInfo | null;
}> {
  if (!isDesktopRuntime()) {
    return { synced: Boolean(auth?.currentUser?.uid && auth?.currentUser?.email) };
  }
  if (auth?.currentUser?.uid && auth?.currentUser?.email) {
    const expected = (desktopUser?.email || '').trim().toLowerCase();
    const actual = auth.currentUser.email.trim().toLowerCase();
    if (!expected || expected === actual) {
      return { synced: true };
    }
  }
  if (silentRefreshInFlight) {
    return silentRefreshInFlight;
  }

  silentRefreshInFlight = (async () => {
    const api = ensureDesktopBridge();
    if (!api?.auth) {
      return { synced: false, errorCode: 'DESKTOP_BRIDGE_UNAVAILABLE' };
    }
    try {
      const fresh = api.auth.refreshSession
        ? await api.auth.refreshSession()
        : await api.auth.forceRefreshToken();
      if (!fresh.ok || (!fresh.idToken && !fresh.accessToken)) {
        // Fall back to cached in-memory payload if available
        if (lastDesktopAuthPayload) {
          const retry = await tryBridgeFirebase(
            desktopUser || lastDesktopAuthPayload.user,
            lastDesktopAuthPayload.idToken,
            lastDesktopAuthPayload.accessToken,
            lastDesktopAuthPayload.grantedScopes,
            lastDesktopAuthPayload.clientId
          );
          return {
            synced: retry.firebaseSynced,
            errorCode: retry.firebaseAuthErrorCode,
            errorMessage: retry.firebaseAuthErrorMessage,
            audienceError: retry.firebaseAudienceError,
          };
        }
        return {
          synced: false,
          errorCode: 'auth/refresh-failed',
          errorMessage: fresh.error || 'Không thể làm mới token Google từ Desktop App.',
        };
      }

      const acc = fresh.account;
      const email = desktopUser?.email || acc?.email || '';
      const baseUser: User = desktopUser || {
        id: acc?.id || email || 'google_user',
        name: acc?.name || (email ? email.split('@')[0] : 'Người dùng Google'),
        email,
        picture: acc?.picture || '',
        accessToken: fresh.accessToken,
      };
      const scopes = fresh.grantedScopes?.length ? fresh.grantedScopes : BASE_SCOPES;
      lastDesktopAuthPayload = {
        user: baseUser,
        idToken: fresh.idToken,
        accessToken: fresh.accessToken,
        grantedScopes: scopes,
        clientId: fresh.clientId,
      };
      if (fresh.accessToken) setAccessToken(fresh.accessToken);
      setGrantedScopes(scopes);

      const bridge = await tryBridgeFirebase(
        baseUser,
        fresh.idToken,
        fresh.accessToken,
        scopes,
        fresh.clientId
      );
      return {
        synced: bridge.firebaseSynced,
        errorCode: bridge.firebaseAuthErrorCode,
        errorMessage: bridge.firebaseAuthErrorMessage,
        audienceError: bridge.firebaseAudienceError,
      };
    } catch (err) {
      return {
        synced: false,
        errorCode: getFirebaseErrorCode(err) || 'auth/refresh-error',
        errorMessage: err instanceof Error ? err.message : String(err || ''),
      };
    } finally {
      silentRefreshInFlight = null;
    }
  })();

  return silentRefreshInFlight;
}

export async function signOutGoogleDualMode(): Promise<void> {
  lastDesktopAuthPayload = null;
  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (api?.auth) {
      try {
        await api.auth.signOut();
      } catch {
        // Always finish local cleanup
      }
    }
  }
  clearSessionMemory();
  try {
    await signOutUser();
  } catch {
    // Ignore Firebase signOut failure if desktop session was standalone
  }
}

export async function reopenPendingDesktopAuth(): Promise<boolean> {
  if (!isDesktopRuntime()) return false;
  const api = ensureDesktopBridge();
  if (!api?.auth) return false;
  return await api.auth.reopenPendingAuth();
}

export async function cancelPendingDesktopAuth(): Promise<void> {
  if (!isDesktopRuntime()) return;
  const api = ensureDesktopBridge();
  if (!api?.auth) return;
  await api.auth.cancelPendingAuth();
}
