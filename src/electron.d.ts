export type UpdaterStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'ota-available'
  | 'ota-downloading'
  | 'ota-ready-auto-apply'
  | 'repo-unreachable'
  | 'offline'
  | 'rolled-back'
  | 'error';

export interface OtaFeatureItem {
  sha: string;
  date: string;
  title: string;
  category?: string;
}

export interface JustUpdatedInfo {
  webVersion: string;
  headline: string;
  commitCount: number;
  commitSha: string;
  features: OtaFeatureItem[];
}

export interface OtaInfo {
  appVersion: string;
  commitCount: number;
  commitSha: string;
  commitTimestamp: number;
  webVersion: string;
  features: OtaFeatureItem[];
  source: 'ota' | 'bundled';
  repoSlug: string;
  pendingConfirm: boolean;
  stagedCommitCount?: number;
  stagedCommitSha?: string;
  stagedWebVersion?: string;
  stagedHeadline?: string;
  stagedChangelog?: string;
  stagedFeatures?: OtaFeatureItem[];
  stagedSha256?: string;
}

export interface UpdaterStatusPayload {
  state: UpdaterStatusState;
  kind?: 'ota' | 'exe';
  currentVersion: string;
  currentWebVersion?: string;
  currentCommitCount?: number;
  currentCommitSha?: string;
  source?: 'ota' | 'bundled';
  version?: string;
  webVersion?: string;
  commitCount?: number;
  commitSha?: string;
  commitTimestamp?: number;
  headline?: string;
  features?: OtaFeatureItem[];
  autoApplySeconds?: number;
  checkedAt?: string;
  sha256?: string;
  sizeBytes?: number;
  releaseNotes?: string;
  releaseDate?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  message?: string;
  releasesUrl?: string;
  repoSlug?: string;
  justUpdatedInfo?: JustUpdatedInfo;
}

export interface ElectronAuthAccount {
  id?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface ElectronUserProfile {
  id: string;
  name: string;
  email: string;
  picture: string;
  accessToken?: string;
}

export interface ElectronAuthResult {
  ok: boolean;
  success?: boolean;
  cancelled?: boolean;
  error?: string;
  code?: string;
  idToken?: string;
  accessToken?: string;
  expiresAt?: number;
  grantedScopes: string[];
  account?: ElectronAuthAccount;
  user?: ElectronUserProfile;
  offline?: boolean;
  clientId?: string;
}

export interface ElectronRefreshResult {
  ok: boolean;
  accessToken?: string;
  idToken?: string;
  expiresAt?: number;
  grantedScopes: string[];
  account?: ElectronAuthAccount;
  error?: string;
  clientId?: string;
}

export interface ElectronAuthStatus {
  isSignedIn: boolean;
  hasRefreshToken: boolean;
  grantedScopes: string[];
  expiresAt: number | null;
  account?: ElectronAuthAccount;
  user?: ElectronUserProfile;
  isConfigured: boolean;
  secureStorageAvailable: boolean;
}

export type OAuthConfigSource = 'user_saved' | 'embedded' | 'env' | 'none';

export interface OAuthConfigStatus {
  isConfigured: boolean;
  source: OAuthConfigSource;
  maskedClientId?: string;
  hasClientSecret: boolean;
  hasUserOverride: boolean;
  secureStorageAvailable: boolean;
}

export interface OAuthConfigMutationResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  status: OAuthConfigStatus;
}

export interface ElectronAPI {
  isElectron: boolean;
  isTauri?: boolean;
  platform: string;
  window: {
    toggleAlwaysOnTop: () => Promise<boolean>;
    getAlwaysOnTop: () => Promise<boolean>;
    toggleShortcut: (enabled: boolean) => Promise<boolean>;
    getShortcutEnabled: () => Promise<boolean>;
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    close: () => Promise<void>;
    show: () => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    onAlwaysOnTopChanged: (callback: (value: boolean) => void) => () => void;
  };
  updater: {
    getAppVersion: () => Promise<string>;
    getReleasesUrl: () => Promise<string>;
    getOtaInfo: () => Promise<OtaInfo>;
    checkForUpdates: () => Promise<UpdaterStatusPayload>;
    downloadUpdate: () => Promise<void>;
    applyOtaNow: () => Promise<{
      ok: boolean;
      error?: string;
      webVersion?: string;
      commitCount?: number;
      commitSha?: string;
    }>;
    confirmBootHealthy: () => Promise<{
      ok: boolean;
      source: 'ota' | 'bundled';
      webVersion: string;
      commitCount: number;
      commitSha: string;
      features: OtaFeatureItem[];
      justUpdatedInfo?: JustUpdatedInfo;
    }>;
    quitAndInstall: () => Promise<void>;
    setAutoDownload: (enabled: boolean) => Promise<boolean>;
    getAutoDownload: () => Promise<boolean>;
    onStatus: (callback: (payload: UpdaterStatusPayload) => void) => () => void;
  };
  auth: {
    signIn: (options?: {
      scopes?: string[];
      prompt?: 'select_account' | 'consent' | 'consent select_account';
    }) => Promise<ElectronAuthResult>;
    requestAdditionalScopes: (scopes: string[]) => Promise<ElectronAuthResult>;
    requestDriveScope?: (loginHint?: string) => Promise<ElectronAuthResult>;
    getValidAccessToken: (requiredScope?: string) => Promise<ElectronRefreshResult>;
    forceRefreshToken: (requiredScope?: string) => Promise<ElectronRefreshResult>;
    refreshSession?: () => Promise<ElectronRefreshResult>;
    reopenPendingAuth: () => Promise<boolean>;
    cancelPendingAuth: () => Promise<void>;
    signOut: () => Promise<void>;
    restoreSession: () => Promise<ElectronAuthResult>;
    getAuthStatus: () => Promise<ElectronAuthStatus>;
    getOAuthConfigStatus: () => Promise<OAuthConfigStatus>;
    saveOAuthConfig: (payload: {
      clientId: string;
      clientSecret?: string;
    }) => Promise<OAuthConfigMutationResult>;
    importOAuthJsonFile: () => Promise<OAuthConfigMutationResult>;
    resetOAuthConfig: () => Promise<OAuthConfigMutationResult>;
  };
  notification?: {
    show: (payload: {
      title: string;
      body: string;
      assignmentId?: string;
      notificationId?: string;
    }) => Promise<boolean>;
    onClicked: (
      callback: (payload: { assignmentId?: string; notificationId?: string }) => void
    ) => () => void;
  };
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
    desktopAPI?: ElectronAPI;
  }
}

export {};
