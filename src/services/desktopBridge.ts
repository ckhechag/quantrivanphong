import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ElectronAPI,
  ElectronAuthResult,
  ElectronAuthStatus,
  ElectronRefreshResult,
  JustUpdatedInfo,
  OAuthConfigMutationResult,
  OAuthConfigStatus,
  OtaFeatureItem,
  OtaInfo,
  UpdaterStatusPayload,
} from '../electron';

/**
 * Detects whether the app is running inside a Tauri v2 WebView.
 */
export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  const proto = window.location.protocol.toLowerCase();
  return (
    isTauri() ||
    '__TAURI_INTERNALS__' in window ||
    '__TAURI__' in window ||
    proto === 'tauri:' ||
    host === 'tauri.localhost' ||
    host.endsWith('.tauri.localhost')
  );
}

/**
 * Detects any Desktop App runtime (Tauri v2 or legacy Electron bridge).
 * Use this everywhere before choosing Desktop OAuth vs Web Firebase Auth.
 */
export function isDesktopRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  const proto = window.location.protocol.toLowerCase();
  return (
    isTauri() ||
    '__TAURI_INTERNALS__' in window ||
    '__TAURI__' in window ||
    proto === 'tauri:' ||
    host === 'tauri.localhost' ||
    host.endsWith('.tauri.localhost') ||
    Boolean(window.electronAPI?.isElectron)
  );
}

function subscribeEvent<T>(eventName: string, callback: (payload: T) => void): () => void {
  let active = true;
  let unlisten: UnlistenFn | null = null;
  void listen<T>(eventName, (event) => {
    if (active) {
      callback(event.payload);
    }
  })
    .then((fn) => {
      if (!active) {
        fn();
      } else {
        unlisten = fn;
      }
    })
    .catch(() => {
      // Ignore event subscribe errors in non-desktop browsers
    });
  return () => {
    active = false;
    if (unlisten) {
      unlisten();
      unlisten = null;
    }
  };
}

function detectPlatform(): string {
  if (typeof navigator === 'undefined') return 'win32';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('win')) return 'win32';
  if (ua.includes('mac')) return 'darwin';
  return 'linux';
}

async function invokeGoogleAuthSignIn(args: {
  scopes?: string[];
  prompt?: string;
}): Promise<ElectronAuthResult> {
  try {
    return await invoke<ElectronAuthResult>('google_auth_sign_in', args);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    // Safe fallback if an older binary receives a newer OTA web bundle
    if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('unknown command')) {
      return await invoke<ElectronAuthResult>('auth_sign_in', args);
    }
    throw err;
  }
}

export function createTauriDesktopBridge(): ElectronAPI {
  return {
    isElectron: true,
    isTauri: true,
    platform: detectPlatform(),
    window: {
      toggleAlwaysOnTop: () => invoke<boolean>('window_toggle_always_on_top'),
      getAlwaysOnTop: () => invoke<boolean>('window_get_always_on_top'),
      toggleShortcut: (enabled: boolean) =>
        invoke<boolean>('window_toggle_shortcut', { enabled }),
      getShortcutEnabled: () => invoke<boolean>('window_get_shortcut_enabled'),
      minimize: () => invoke<void>('window_minimize'),
      toggleMaximize: () => invoke<void>('window_toggle_maximize'),
      close: () => invoke<void>('window_close'),
      show: () => invoke<void>('window_show'),
      openExternal: (url: string) => invoke<void>('window_open_external', { url }),
      onAlwaysOnTopChanged: (callback) =>
        subscribeEvent<boolean>('window:always-on-top-changed', callback),
    },
    updater: {
      getAppVersion: () => invoke<string>('updater_get_app_version'),
      getReleasesUrl: () => invoke<string>('updater_get_releases_url'),
      getOtaInfo: () => invoke<OtaInfo>('updater_get_ota_info'),
      checkForUpdates: () => invoke<UpdaterStatusPayload>('updater_check_for_updates'),
      downloadUpdate: () => invoke<void>('updater_download_update'),
      applyOtaNow: () =>
        invoke<{
          ok: boolean;
          error?: string;
          webVersion?: string;
          commitCount?: number;
          commitSha?: string;
        }>('updater_apply_ota_now'),
      confirmBootHealthy: () =>
        invoke<{
          ok: boolean;
          source: 'ota' | 'bundled';
          webVersion: string;
          commitCount: number;
          commitSha: string;
          features: OtaFeatureItem[];
          justUpdatedInfo?: JustUpdatedInfo;
        }>('updater_confirm_boot_healthy'),
      quitAndInstall: () => invoke<void>('updater_quit_and_install'),
      setAutoDownload: (enabled: boolean) =>
        invoke<boolean>('updater_set_auto_download', { enabled }),
      getAutoDownload: () => invoke<boolean>('updater_get_auto_download'),
      onStatus: (callback) => subscribeEvent<UpdaterStatusPayload>('updater:status', callback),
    },
    auth: {
      signIn: (options) =>
        invokeGoogleAuthSignIn({
          scopes: options?.scopes,
          prompt: options?.prompt,
        }),
      requestAdditionalScopes: (scopes) =>
        invoke<ElectronAuthResult>('auth_request_additional_scopes', { scopes }),
      requestDriveScope: (loginHint) =>
        invoke<ElectronAuthResult>('google_auth_request_drive_scope', {
          loginHint: loginHint ?? null,
        }).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err || '');
          if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('unknown command')) {
            return invoke<ElectronAuthResult>('auth_request_additional_scopes', {
              scopes: ['https://www.googleapis.com/auth/drive.file'],
            });
          }
          throw err;
        }),
      getValidAccessToken: (requiredScope) =>
        invoke<ElectronRefreshResult>('auth_get_valid_access_token', {
          requiredScope: requiredScope ?? null,
        }),
      forceRefreshToken: (requiredScope) =>
        invoke<ElectronRefreshResult>('auth_force_refresh_token', {
          requiredScope: requiredScope ?? null,
        }),
      refreshSession: () =>
        invoke<ElectronRefreshResult>('google_auth_refresh_session').catch((err) => {
          const msg = err instanceof Error ? err.message : String(err || '');
          if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('unknown command')) {
            return invoke<ElectronRefreshResult>('auth_force_refresh_token', {
              requiredScope: null,
            });
          }
          throw err;
        }),
      reopenPendingAuth: () => invoke<boolean>('auth_reopen_pending_auth'),
      cancelPendingAuth: () => invoke<void>('auth_cancel_pending_auth'),
      signOut: () => invoke<void>('auth_sign_out'),
      restoreSession: () => invoke<ElectronAuthResult>('auth_restore_session'),
      getAuthStatus: () => invoke<ElectronAuthStatus>('auth_get_auth_status'),
      getOAuthConfigStatus: () => invoke<OAuthConfigStatus>('auth_get_oauth_config_status'),
      saveOAuthConfig: (payload) =>
        invoke<OAuthConfigMutationResult>('auth_save_oauth_config', {
          clientId: payload.clientId,
          clientSecret: payload.clientSecret ?? null,
        }),
      importOAuthJsonFile: () =>
        invoke<OAuthConfigMutationResult>('auth_import_oauth_json_file'),
      resetOAuthConfig: () => invoke<OAuthConfigMutationResult>('auth_reset_oauth_config'),
    },
    notification: {
      show: (payload) =>
        invoke<boolean>('notification_show', {
          title: payload.title,
          body: payload.body,
          assignmentId: payload.assignmentId ?? null,
          notificationId: payload.notificationId ?? null,
        }),
      onClicked: (callback) =>
        subscribeEvent<{ assignmentId?: string; notificationId?: string }>(
          'notification:clicked',
          callback
        ),
    },
  };
}

export function initDesktopBridge(): void {
  if (typeof window === 'undefined') return;
  if (isTauriRuntime()) {
    const bridge = createTauriDesktopBridge();
    window.desktopAPI = bridge;
    window.electronAPI = bridge;
  } else if (window.electronAPI && !window.desktopAPI) {
    window.desktopAPI = window.electronAPI;
  }
}

/**
 * Ensures the Tauri desktop bridge is attached before invoking native commands.
 */
export function ensureDesktopBridge(): ElectronAPI | undefined {
  if (typeof window === 'undefined') return undefined;
  if (!window.desktopAPI?.auth && isTauriRuntime()) {
    initDesktopBridge();
  }
  return window.desktopAPI || window.electronAPI;
}
