import { User } from '../types';
import { ElectronAuthResult } from '../electron';
import {
  BASE_SCOPES,
  CALENDAR_EVENTS_SCOPE,
  DRIVE_FILE_SCOPE,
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
import { setCalendarTokenRefresher } from './calendarService';
import { ensureDesktopBridge, isDesktopRuntime } from './desktopBridge';

export const ALL_REQUIRED_SCOPES = [
  ...BASE_SCOPES,
  DRIVE_FILE_SCOPE,
  CALENDAR_EVENTS_SCOPE,
];

export const FIREBASE_DESKTOP_SYNC_WARNING =
  'Đã đăng nhập Google & Drive thành công. Để đồng bộ KPI nhiều người dùng, quản trị viên cần bật Authentication (Google) trên Firebase Console.';

export const FIREBASE_WEB_CONFIG_NOT_FOUND_MSG =
  'Dự án Firebase chưa bật phương thức đăng nhập Google (Authentication → Sign-in method → Google).';

export { BASE_SCOPES, DRIVE_FILE_SCOPE, CALENDAR_EVENTS_SCOPE, isDesktopRuntime };

export interface DualAuthResult {
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
  firebaseSynced: boolean;
  firebaseSyncWarning?: string;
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
): Promise<{ user: User; firebaseSynced: boolean; firebaseSyncWarning?: string }> {
  if (!isFirebaseEnabled || !isFirebaseAuthConfigValid() || (!idToken && !accessToken)) {
    return {
      user: baseUser,
      firebaseSynced: false,
      firebaseSyncWarning: FIREBASE_DESKTOP_SYNC_WARNING,
    };
  }
  try {
    const bridged = await signInWithGoogleCredential(idToken, accessToken, grantedScopes);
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
    const code = getFirebaseErrorCode(err);
    const warning =
      code === 'auth/configuration-not-found' || code === 'auth/invalid-credential'
        ? FIREBASE_DESKTOP_SYNC_WARNING
        : FIREBASE_DESKTOP_SYNC_WARNING;
    return {
      user: baseUser,
      firebaseSynced: false,
      firebaseSyncWarning: warning,
    };
  }
}

/**
 * 1-tap full Sign-In (openid, email, profile, drive.file, calendar.events).
 * - Desktop App (Tauri v2 / .exe): STRICTLY invokes Rust OAuth Loopback + PKCE S256
 *   (`google_auth_sign_in`). NEVER falls back to Firebase Web signInWithPopup / signInWithRedirect.
 *   Confirms Desktop Google session immediately before attempting independent Firebase sync.
 * - Web Browser: Validates Firebase Auth config, then uses Firebase Auth signInWithPopup.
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

    let promptMode: 'select_account' | 'consent select_account' = 'consent select_account';
    try {
      const status = await api.auth.getAuthStatus();
      if (status.hasRefreshToken) {
        promptMode = 'select_account';
      }
    } catch {
      promptMode = 'consent select_account';
    }

    const res = await api.auth.signIn({
      scopes: ALL_REQUIRED_SCOPES,
      prompt: promptMode,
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

    // Immediately unlock UI (Google Drive, Calendar, Profile) before attempting Firebase bridge
    options?.onDesktopSessionReady?.({
      user: desktopUser,
      accessToken: res.accessToken || null,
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
      accessToken: res.accessToken || null,
      grantedScopes: getGrantedScopes().length ? getGrantedScopes() : grantedScopes,
      firebaseSynced,
      firebaseSyncWarning,
    };
  }

  // Standard Web browser flow (strictly non-desktop only)
  if (!isFirebaseAuthConfigValid()) {
    const err: DualAuthError = {
      code: 'auth/configuration-not-found',
      message: FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
    };
    throw err;
  }

  try {
    const webRes = await signInWithGoogleScopes(ALL_REQUIRED_SCOPES, 'select_account');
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
 * Step 2/3: Incremental Authorization for Google Drive (drive.file) or Calendar (calendar.events).
 * Strictly locked to Rust Desktop OAuth when running inside Desktop App.
 */
export async function requestAdditionalGoogleScopes(
  scopes: string[],
  options?: {
    onDesktopSessionReady?: (session: DesktopSessionReadyPayload) => void;
  }
): Promise<DualAuthResult> {
  const safeScopes = scopes.filter((s) => s !== 'https://www.googleapis.com/auth/drive');

  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (!api?.auth) {
      const err: DualAuthError = {
        code: 'DESKTOP_BRIDGE_UNAVAILABLE',
        message: 'Không thể kết nối cầu nối cấp quyền Google trên Desktop App. Vui lòng khởi động lại MY WORK.',
      };
      throw err;
    }

    const res = await api.auth.requestAdditionalScopes(safeScopes);
    if (!res.ok && !res.success) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Chưa được cấp thêm quyền truy cập Google.',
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

  // Standard Web browser incremental authorization
  if (!isFirebaseAuthConfigValid()) {
    const err: DualAuthError = {
      code: 'auth/configuration-not-found',
      message: FIREBASE_WEB_CONFIG_NOT_FOUND_MSG,
    };
    throw err;
  }

  try {
    const webRes = await signInWithGoogleScopes(safeScopes, 'consent');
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
 * Returns a valid access token for the required scope.
 */
export async function getValidGoogleAccessToken(
  requiredScope: string = DRIVE_FILE_SCOPE,
  interactive = false
): Promise<{ accessToken: string | null; grantedScopes: string[] }> {
  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (!api?.auth) {
      return { accessToken: null, grantedScopes: getGrantedScopes() };
    }
    const refreshed = await api.auth.getValidAccessToken(requiredScope);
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

    const granted = await requestAdditionalGoogleScopes([requiredScope]);
    return {
      accessToken: granted.accessToken,
      grantedScopes: granted.grantedScopes,
    };
  }

  // Web mode: check in-memory token & scope
  const currentToken = getAccessToken();
  if (currentToken && hasGrantedScope(requiredScope)) {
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

  const granted = await requestAdditionalGoogleScopes([requiredScope]);
  return {
    accessToken: granted.accessToken,
    grantedScopes: granted.grantedScopes,
  };
}

/**
 * Forces a fresh access token via Desktop refresh_token (used for transparent 401 retry).
 */
export async function forceRefreshGoogleAccessToken(
  requiredScope?: string
): Promise<string | null> {
  if (isDesktopRuntime()) {
    const api = ensureDesktopBridge();
    if (api?.auth.forceRefreshToken) {
      try {
        const refreshed = await api.auth.forceRefreshToken(requiredScope);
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

// Register automatic transparent 401 retry refreshers for Drive & Calendar
setDriveTokenRefresher(() => forceRefreshGoogleAccessToken(DRIVE_FILE_SCOPE));
setCalendarTokenRefresher(() => forceRefreshGoogleAccessToken(CALENDAR_EVENTS_SCOPE));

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
  hasCalendarAccess: boolean;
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
      hasCalendarAccess: Boolean(getAccessToken() && scopes.includes(CALENDAR_EVENTS_SCOPE)),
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
      hasCalendarAccess: false,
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
      hasCalendarAccess: false,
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
  const hasCalendarAccess = Boolean(
    restored.accessToken && grantedScopes.includes(CALENDAR_EVENTS_SCOPE)
  );

  return {
    isSignedIn: true,
    user,
    accessToken: restored.accessToken || null,
    grantedScopes,
    hasDriveAccess,
    hasCalendarAccess,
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
