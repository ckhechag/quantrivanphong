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

export interface DualAuthResult {
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
  firebaseSynced: boolean;
  firebaseSyncWarning?: string;
  firebaseAuthErrorCode?: string;
  firebaseAuthErrorMessage?: string;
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
 * If Firebase is disabled or returns auth/configuration-not-found / auth/invalid-credential,
 * NEVER log out or throw — keep the verified Desktop Google session intact.
 */
async function tryBridgeFirebase(
  baseUser: User,
  idToken?: string,
  accessToken?: string,
  grantedScopes?: string[]
): Promise<{
  user: User;
  firebaseSynced: boolean;
  firebaseSyncWarning?: string;
  firebaseAuthErrorCode?: string;
  firebaseAuthErrorMessage?: string;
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
    };
  }
  try {
    const bridged = await signInWithGoogleCredential(idToken, accessToken, grantedScopes);
    console.info('[Firebase Auth Bridge] Đồng bộ Firebase Auth thành công:', {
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
    };
  } catch (err) {
    const code = getFirebaseErrorCode(err) || 'auth/bridge-failed';
    const rawMsg = err instanceof Error ? err.message : String(err || 'Lỗi đồng bộ Firebase Auth');
    const warning =
      code === 'auth/configuration-not-found'
        ? `${FIREBASE_DESKTOP_SYNC_WARNING} (${code})`
        : `Không thể đồng bộ phiên Google sang Firebase Auth (${code}): ${rawMsg}`;
    console.error('[Firebase Auth Bridge] Thất bại:', { code, message: rawMsg });
    return {
      user: baseUser,
      firebaseSynced: false,
      firebaseSyncWarning: warning,
      firebaseAuthErrorCode: code,
      firebaseAuthErrorMessage: rawMsg,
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

    options?.onDesktopSessionReady?.({
      user: desktopUser,
      accessToken: res.accessToken || null,
      grantedScopes,
    });

    const {
      user,
      firebaseSynced,
      firebaseSyncWarning,
      firebaseAuthErrorCode,
      firebaseAuthErrorMessage,
    } = await tryBridgeFirebase(desktopUser, res.idToken, res.accessToken, grantedScopes);

    return {
      user,
      accessToken: res.accessToken || null,
      grantedScopes: getGrantedScopes().length ? getGrantedScopes() : grantedScopes,
      firebaseSynced,
      firebaseSyncWarning,
      firebaseAuthErrorCode,
      firebaseAuthErrorMessage,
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

    options?.onDesktopSessionReady?.({
      user: desktopUser,
      accessToken: res.accessToken || getAccessToken(),
      grantedScopes,
    });

    const { user, firebaseSynced, firebaseSyncWarning } = await tryBridgeFirebase(
      desktopUser,
      res.idToken,
      res.accessToken,
      grantedScopes
    );

    return {
      user,
      accessToken: res.accessToken || getAccessToken(),
      grantedScopes,
      firebaseSynced,
      firebaseSyncWarning,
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
  const { user, firebaseSynced, firebaseSyncWarning } = await tryBridgeFirebase(
    desktopUser,
    restored.idToken,
    restored.accessToken,
    grantedScopes
  );

  const hasDriveAccess = Boolean(
    restored.accessToken && grantedScopes.includes(DRIVE_FILE_SCOPE)
  );

  return {
    isSignedIn: true,
    user,
    accessToken: restored.accessToken || null,
    grantedScopes,
    hasDriveAccess,
    firebaseSynced,
    firebaseSyncWarning,
    secureStorageAvailable: status.secureStorageAvailable,
    offline: Boolean(restored.offline),
  };
}

export async function signOutGoogleDualMode(): Promise<void> {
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
