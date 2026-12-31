use crate::secure_store;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{watch, Mutex};
use url::Url;

const OAUTH_CONFIG_FILE: &str = "google-oauth-config.enc";
const TOKEN_STORE_FILE: &str = "google-oauth-tokens.enc";
const DEFAULT_SCOPES: &[&str] = &["openid", "email", "profile"];
const DRIVE_FILE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const AUTH_TIMEOUT_SECS: u64 = 180;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuthAccount {
    pub id: Option<String>,
    pub email: Option<String>,
    pub name: Option<String>,
    pub picture: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: String,
    pub name: String,
    pub email: String,
    pub picture: String,
    pub access_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthResult {
    pub ok: bool,
    pub success: Option<bool>,
    pub cancelled: Option<bool>,
    pub error: Option<String>,
    pub code: Option<String>,
    pub id_token: Option<String>,
    pub access_token: Option<String>,
    pub expires_at: Option<u64>,
    pub granted_scopes: Vec<String>,
    pub account: Option<AuthAccount>,
    pub user: Option<UserProfile>,
    pub offline: Option<bool>,
    pub client_id: Option<String>,
}

impl AuthResult {
    pub fn err(code: &str, msg: impl Into<String>) -> Self {
        Self {
            ok: false,
            success: Some(false),
            cancelled: Some(false),
            error: Some(msg.into()),
            code: Some(code.to_string()),
            id_token: None,
            access_token: None,
            expires_at: None,
            granted_scopes: Vec::new(),
            account: None,
            user: None,
            offline: None,
            client_id: None,
        }
    }

    pub fn cancelled(msg: impl Into<String>) -> Self {
        Self {
            ok: false,
            success: Some(false),
            cancelled: Some(true),
            error: Some(msg.into()),
            code: Some("CANCELLED".to_string()),
            id_token: None,
            access_token: None,
            expires_at: None,
            granted_scopes: Vec::new(),
            account: None,
            user: None,
            offline: None,
            client_id: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshResult {
    pub ok: bool,
    pub access_token: Option<String>,
    pub id_token: Option<String>,
    pub expires_at: Option<u64>,
    pub granted_scopes: Vec<String>,
    pub account: Option<AuthAccount>,
    pub error: Option<String>,
    pub client_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub is_signed_in: bool,
    pub has_refresh_token: bool,
    pub granted_scopes: Vec<String>,
    pub expires_at: Option<u64>,
    pub account: Option<AuthAccount>,
    pub user: Option<UserProfile>,
    pub is_configured: bool,
    pub secure_storage_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthConfigStatus {
    pub is_configured: bool,
    pub source: String,
    pub masked_client_id: Option<String>,
    pub has_client_secret: bool,
    pub has_user_override: bool,
    pub secure_storage_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthConfigMutationResult {
    pub ok: bool,
    pub cancelled: Option<bool>,
    pub error: Option<String>,
    pub status: OAuthConfigStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredOAuthConfig {
    client_id: String,
    client_secret: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StoredTokens {
    access_token: Option<String>,
    refresh_token: Option<String>,
    id_token: Option<String>,
    expires_at: Option<u64>,
    granted_scopes: Vec<String>,
    account: Option<AuthAccount>,
}

struct PendingAuth {
    auth_url: String,
    cancel_tx: watch::Sender<bool>,
}

#[derive(Clone, Default)]
pub struct GoogleAuthManager {
    pending: Arc<Mutex<Option<PendingAuth>>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn mask_client_id(id: &str) -> String {
    let trimmed = id.trim();
    if trimmed.len() <= 20 {
        return "****".to_string();
    }
    let head = &trimmed[..12];
    let tail = &trimmed[trimmed.len() - 26..];
    format!("{head}...{tail}")
}

fn is_valid_client_id(id: &str) -> bool {
    let trimmed = id.trim();
    trimmed.len() > 20 && trimmed.ends_with(".apps.googleusercontent.com")
}

fn resolve_oauth_config() -> (Option<StoredOAuthConfig>, &'static str, bool) {
    let user_saved = secure_store::read_encrypted_json(OAUTH_CONFIG_FILE)
        .and_then(|s| serde_json::from_str::<StoredOAuthConfig>(&s).ok())
        .filter(|c| is_valid_client_id(&c.client_id));
    let has_user_override = user_saved.is_some();

    // 1. User saved DPAPI-encrypted override
    if let Some(cfg) = user_saved {
        return (Some(cfg), "user_saved", true);
    }

    // 2. Build-time embedded GitHub Secrets
    if let Some(id) = option_env!("GOOGLE_DESKTOP_CLIENT_ID") {
        let trimmed = id.trim();
        if is_valid_client_id(trimmed) {
            let secret = option_env!("GOOGLE_DESKTOP_CLIENT_SECRET")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            return (
                Some(StoredOAuthConfig {
                    client_id: trimmed.to_string(),
                    client_secret: secret,
                }),
                "embedded",
                has_user_override,
            );
        }
    }

    // 3. Runtime environment variable
    if let Ok(id) = std::env::var("GOOGLE_DESKTOP_CLIENT_ID") {
        let trimmed = id.trim();
        if is_valid_client_id(trimmed) {
            let secret = std::env::var("GOOGLE_DESKTOP_CLIENT_SECRET")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            return (
                Some(StoredOAuthConfig {
                    client_id: trimmed.to_string(),
                    client_secret: secret,
                }),
                "env",
                has_user_override,
            );
        }
    }

    (None, "none", false)
}

pub fn get_oauth_config_status() -> OAuthConfigStatus {
    let (cfg, source, has_user_override) = resolve_oauth_config();
    OAuthConfigStatus {
        is_configured: cfg.is_some(),
        source: source.to_string(),
        masked_client_id: cfg.as_ref().map(|c| mask_client_id(&c.client_id)),
        has_client_secret: cfg
            .as_ref()
            .and_then(|c| c.client_secret.as_ref())
            .map(|s| !s.is_empty())
            .unwrap_or(false),
        has_user_override,
        secure_storage_available: secure_store::is_secure_storage_available(),
    }
}

pub fn save_oauth_config(
    client_id: String,
    client_secret: Option<String>,
) -> OAuthConfigMutationResult {
    let trimmed = client_id.trim().to_string();
    if !is_valid_client_id(&trimmed) {
        return OAuthConfigMutationResult {
            ok: false,
            cancelled: None,
            error: Some(
                "Client ID không hợp lệ. Phải kết thúc bằng .apps.googleusercontent.com".to_string(),
            ),
            status: get_oauth_config_status(),
        };
    }
    let cfg = StoredOAuthConfig {
        client_id: trimmed,
        client_secret: client_secret
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
    };
    match serde_json::to_string(&cfg)
        .map_err(|e| e.to_string())
        .and_then(|j| secure_store::write_encrypted_json(OAUTH_CONFIG_FILE, &j))
    {
        Ok(_) => OAuthConfigMutationResult {
            ok: true,
            cancelled: None,
            error: None,
            status: get_oauth_config_status(),
        },
        Err(e) => OAuthConfigMutationResult {
            ok: false,
            cancelled: None,
            error: Some(e),
            status: get_oauth_config_status(),
        },
    }
}

pub fn import_oauth_json_content(raw_json: &str) -> OAuthConfigMutationResult {
    let parsed: serde_json::Value = match serde_json::from_str(raw_json) {
        Ok(v) => v,
        Err(_) => {
            return OAuthConfigMutationResult {
                ok: false,
                cancelled: None,
                error: Some("Tệp JSON không hợp lệ.".to_string()),
                status: get_oauth_config_status(),
            }
        }
    };
    let section = parsed
        .get("installed")
        .or_else(|| parsed.get("web"))
        .unwrap_or(&parsed);
    let client_id = section
        .get("client_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let client_secret = section
        .get("client_secret")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    save_oauth_config(client_id, client_secret)
}

pub fn reset_oauth_config() -> OAuthConfigMutationResult {
    secure_store::delete_encrypted_file(OAUTH_CONFIG_FILE);
    OAuthConfigMutationResult {
        ok: true,
        cancelled: None,
        error: None,
        status: get_oauth_config_status(),
    }
}

fn load_tokens() -> StoredTokens {
    secure_store::read_encrypted_json(TOKEN_STORE_FILE)
        .and_then(|s| serde_json::from_str::<StoredTokens>(&s).ok())
        .unwrap_or_default()
}

fn save_tokens(tokens: &StoredTokens) {
    if let Ok(json) = serde_json::to_string(tokens) {
        let _ = secure_store::write_encrypted_json(TOKEN_STORE_FILE, &json);
    }
}

fn generate_random_urlsafe(byte_len: usize) -> String {
    let mut buf = vec![0u8; byte_len];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn account_to_profile(account: &AuthAccount, access_token: Option<&str>) -> Option<UserProfile> {
    let email = account.email.clone().unwrap_or_default();
    if email.is_empty() {
        return None;
    }
    Some(UserProfile {
        id: account.id.clone().unwrap_or_else(|| email.clone()),
        name: account
            .name
            .clone()
            .unwrap_or_else(|| email.split('@').next().unwrap_or("User").to_string()),
        email,
        picture: account.picture.clone().unwrap_or_default(),
        access_token: access_token.map(|s| s.to_string()),
    })
}

fn oauth_popup_profile_dir() -> PathBuf {
    let dir = secure_store::app_data_dir().join("oauth-popup-profile");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn cleanup_oauth_popup_caches() {
    let base = oauth_popup_profile_dir();
    for sub in ["Cache", "Code Cache", "GPUCache", "GrShaderCache", "Service Worker"] {
        let _ = fs::remove_dir_all(base.join(sub));
        let _ = fs::remove_dir_all(base.join("Default").join(sub));
    }
}

const OAUTH_POPUP_WIDTH: i32 = 480;
const OAUTH_POPUP_HEIGHT: i32 = 660;
const OAUTH_DONE_TITLE_PREFIX: &str = "MYWORK_AUTH_DONE_";

fn compute_popup_position(app: Option<&AppHandle>) -> (i32, i32) {
    if let Some(handle) = app {
        if let Some(win) = handle.get_webview_window("main") {
            if let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) {
                let scale = win.scale_factor().unwrap_or(1.0);
                let win_x = (pos.x as f64 / scale).round() as i32;
                let win_y = (pos.y as f64 / scale).round() as i32;
                let win_w = (size.width as f64 / scale).round() as i32;
                let win_h = (size.height as f64 / scale).round() as i32;
                let x = (win_x + (win_w - OAUTH_POPUP_WIDTH) / 2).max(20);
                let y = (win_y + (win_h - OAUTH_POPUP_HEIGHT) / 2).max(20);
                return (x, y);
            }
        }
    }
    (420, 120)
}

fn open_auth_popup_window(auth_url: &str, app: Option<&AppHandle>) -> Option<Child> {
    #[cfg(windows)]
    {
        let profile = oauth_popup_profile_dir();
        let profile_arg = format!("--user-data-dir={}", profile.to_string_lossy());
        let app_arg = format!("--app={auth_url}");
        let (pos_x, pos_y) = compute_popup_position(app);
        let size_arg = format!("--window-size={OAUTH_POPUP_WIDTH},{OAUTH_POPUP_HEIGHT}");
        let pos_arg = format!("--window-position={pos_x},{pos_y}");

        let candidates = [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ];

        for bin in candidates {
            if std::path::Path::new(bin).exists() {
                if let Ok(child) = Command::new(bin)
                    .arg(&app_arg)
                    .arg(&profile_arg)
                    .arg(&size_arg)
                    .arg(&pos_arg)
                    .arg("--no-first-run")
                    .arg("--no-default-browser-check")
                    .spawn()
                {
                    return Some(child);
                }
            }
        }
    }

    #[cfg(not(windows))]
    let _ = (auth_url, app);
    None
}

#[cfg(windows)]
fn post_wm_close_to_oauth_popups(title_marker: &str) -> usize {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, PostMessageW, WM_CLOSE,
    };

    struct SearchState<'a> {
        marker: &'a str,
        closed_count: usize,
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = &mut *(lparam as *mut SearchState<'_>);
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if len > 0 {
            let title = String::from_utf16_lossy(&buf[..len as usize]);
            if (!state.marker.is_empty() && title.contains(state.marker))
                || title.contains(OAUTH_DONE_TITLE_PREFIX)
            {
                let _ = PostMessageW(hwnd, WM_CLOSE, 0, 0);
                state.closed_count += 1;
            }
        }
        1
    }

    let mut state = SearchState {
        marker: title_marker,
        closed_count: 0,
    };
    unsafe {
        EnumWindows(
            Some(enum_windows_proc),
            (&mut state as *mut SearchState<'_>) as LPARAM,
        );
    }
    state.closed_count
}

async fn close_oauth_popup_window(title_marker: &str, mut spawned_child: Option<Child>) {
    #[cfg(windows)]
    {
        // Give Edge/Chrome a moment to render the HTML response and update its Win32 title
        tokio::time::sleep(Duration::from_millis(120)).await;
        let mut saw_window = false;
        for _ in 0..5 {
            let closed = post_wm_close_to_oauth_popups(title_marker);
            if closed > 0 {
                saw_window = true;
            } else if saw_window {
                break;
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        // Fallback ONLY for our own isolated --user-data-dir child process (NEVER taskkill msedge.exe)
        if let Some(ref mut child) = spawned_child {
            if let Ok(None) = child.try_wait() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    #[cfg(not(windows))]
    {
        let _ = title_marker;
        if let Some(ref mut child) = spawned_child {
            if let Ok(None) = child.try_wait() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    cleanup_oauth_popup_caches();
}

async fn bring_main_window_to_front(app: Option<&AppHandle>) {
    if let Some(handle) = app {
        if let Some(win) = handle.get_webview_window("main") {
            let was_on_top = win.is_always_on_top().unwrap_or(false);
            let _ = win.unminimize();
            let _ = win.show();
            // Bypass Windows foreground focus lock via brief always-on-top pulse
            if !was_on_top {
                let _ = win.set_always_on_top(true);
            }
            tokio::time::sleep(Duration::from_millis(80)).await;
            let _ = win.set_focus();
            if !was_on_top {
                let _ = win.set_always_on_top(false);
            }
        }
    }
}

fn parse_query_params(request_line: &str) -> (String, HashMap<String, String>) {
    let mut map = HashMap::new();
    let target = request_line.split_whitespace().nth(1).unwrap_or("/");
    let parsed_url = format!("http://127.0.0.1{target}");
    if let Ok(u) = Url::parse(&parsed_url) {
        for (k, v) in u.query_pairs() {
            map.insert(k.to_string(), v.to_string());
        }
        return (u.path().to_string(), map);
    }
    (target.to_string(), map)
}

fn html_response(doc_title: &str, heading: &str, body_msg: &str, is_ok: bool) -> String {
    let accent = if is_ok { "#059669" } else { "#C1272D" };
    let body = format!(
        "<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\"><title>{doc_title}</title>\
        <style>body{{font-family:Segoe UI,system-ui,sans-serif;background:#F4F6F9;color:#0F172A;\
        display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}}\
        .card{{background:#fff;border:1px solid #E2E8F0;border-radius:16px;padding:32px;max-width:420px;\
        text-align:center;box-shadow:0 12px 32px rgba(15,23,42,.08);}}\
        h1{{color:{accent};font-size:20px;margin:0 0 12px;}}p{{font-size:14px;color:#475569;line-height:1.5;margin:0;}}</style>\
        </head><body><div class=\"card\"><h1>{heading}</h1><p>{body_msg}</p></div>\
        <script>try{{window.open('','_self');window.close();}}catch(e){{}}\
        setTimeout(function(){{try{{window.open('','_self');window.close();}}catch(e){{}}}},180);</script></body></html>"
    );
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

async fn fetch_userinfo(client: &reqwest::Client, access_token: &str) -> Option<AuthAccount> {
    let resp = client
        .get("https://www.googleapis.com/oauth2/v3/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val: serde_json::Value = resp.json().await.ok()?;
    Some(AuthAccount {
        id: val.get("sub").and_then(|v| v.as_str()).map(|s| s.to_string()),
        email: val
            .get("email")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        name: val
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        picture: val
            .get("picture")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    })
}

impl GoogleAuthManager {
    pub fn get_status(&self) -> AuthStatus {
        let tokens = load_tokens();
        let (cfg, _, _) = resolve_oauth_config();
        let account = tokens.account.clone();
        let user = account
            .as_ref()
            .and_then(|a| account_to_profile(a, tokens.access_token.as_deref()));
        let is_signed_in = user.is_some()
            && (tokens.refresh_token.is_some()
                || tokens.expires_at.map(|e| e > now_ms()).unwrap_or(false));
        AuthStatus {
            is_signed_in,
            has_refresh_token: tokens.refresh_token.is_some(),
            granted_scopes: tokens.granted_scopes,
            expires_at: tokens.expires_at,
            account,
            user,
            is_configured: cfg.is_some(),
            secure_storage_available: secure_store::is_secure_storage_available(),
        }
    }

    pub async fn cancel_pending(&self) {
        let mut guard = self.pending.lock().await;
        if let Some(p) = guard.take() {
            let _ = p.cancel_tx.send(true);
        }
    }

    pub async fn reopen_pending<F>(&self, app: Option<&AppHandle>, fallback_open: F) -> bool
    where
        F: FnOnce(&str),
    {
        let guard = self.pending.lock().await;
        if let Some(p) = guard.as_ref() {
            if open_auth_popup_window(&p.auth_url, app).is_none() {
                fallback_open(&p.auth_url);
            }
            return true;
        }
        false
    }

    pub async fn sign_in<F>(
        &self,
        app: Option<AppHandle>,
        extra_scopes: Option<Vec<String>>,
        prompt: Option<String>,
        login_hint: Option<String>,
        fallback_open: F,
    ) -> AuthResult
    where
        F: FnOnce(&str) + Send + 'static,
    {
        let (cfg_opt, _, _) = resolve_oauth_config();
        let cfg = match cfg_opt {
            Some(c) => c,
            None => {
                return AuthResult::err(
                    "NOT_CONFIGURED",
                    "Chưa cấu hình Google OAuth Desktop Client ID. Hãy mở biểu tượng Cài đặt để nhập Client ID hoặc nạp tệp JSON.",
                )
            }
        };

        // Cancel any previous pending flow
        self.cancel_pending().await;

        // Strict zero-sensitive-scope allowlist:
        // Base login ALWAYS requests ONLY "openid email profile".
        // The ONLY optional scope permitted is non-sensitive "drive.file".
        let mut scope_set: Vec<String> = DEFAULT_SCOPES.iter().map(|s| s.to_string()).collect();
        if let Some(extra) = extra_scopes {
            for s in extra {
                let clean = s.trim();
                if clean == DRIVE_FILE_SCOPE && !scope_set.iter().any(|x| x == clean) {
                    scope_set.push(clean.to_string());
                }
            }
        }

        let listener = match TcpListener::bind("127.0.0.1:0").await {
            Ok(l) => l,
            Err(e) => return AuthResult::err("PORT_ERROR", format!("Không mở được cổng localhost: {e}")),
        };
        let port = match listener.local_addr() {
            Ok(a) => a.port(),
            Err(e) => return AuthResult::err("PORT_ERROR", format!("Không lấy được cổng callback: {e}")),
        };
        let redirect_uri = format!("http://127.0.0.1:{port}/oauth/callback");

        let state = generate_random_urlsafe(24);
        let code_verifier = generate_random_urlsafe(32);
        let code_challenge = pkce_challenge(&code_verifier);
        let is_drive_upgrade = scope_set.iter().any(|s| s == DRIVE_FILE_SCOPE);
        let prompt_val = prompt.unwrap_or_else(|| {
            if is_drive_upgrade {
                "consent".to_string()
            } else {
                "select_account".to_string()
            }
        });

        let mut auth_url_obj = match Url::parse("https://accounts.google.com/o/oauth2/v2/auth") {
            Ok(u) => u,
            Err(e) => return AuthResult::err("URL_ERROR", e.to_string()),
        };
        {
            let mut pairs = auth_url_obj.query_pairs_mut();
            pairs.append_pair("client_id", &cfg.client_id);
            pairs.append_pair("redirect_uri", &redirect_uri);
            pairs.append_pair("response_type", "code");
            pairs.append_pair("scope", &scope_set.join(" "));
            pairs.append_pair("state", &state);
            pairs.append_pair("code_challenge", &code_challenge);
            pairs.append_pair("code_challenge_method", "S256");
            pairs.append_pair("access_type", "offline");
            pairs.append_pair("prompt", &prompt_val);
            // Explicitly disable automatic inheritance of any previously granted sensitive scopes
            pairs.append_pair("include_granted_scopes", "false");
            if let Some(hint) = login_hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                pairs.append_pair("login_hint", hint);
            }
        }
        let auth_url = auth_url_obj.to_string();

        let (cancel_tx, mut cancel_rx) = watch::channel(false);
        {
            let mut guard = self.pending.lock().await;
            *guard = Some(PendingAuth {
                auth_url: auth_url.clone(),
                cancel_tx,
            });
        }

        let callback_nonce = generate_random_urlsafe(8);
        let title_marker = format!("{OAUTH_DONE_TITLE_PREFIX}{callback_nonce}");

        let spawned_child = open_auth_popup_window(&auth_url, app.as_ref());
        if spawned_child.is_none() {
            fallback_open(&auth_url);
        }

        let marker_for_loop = title_marker.clone();
        let callback_res = tokio::time::timeout(Duration::from_secs(AUTH_TIMEOUT_SECS), async {
            loop {
                tokio::select! {
                    changed = cancel_rx.changed() => {
                        if changed.is_ok() && *cancel_rx.borrow() {
                            return Err(AuthResult::cancelled("Bạn đã hủy đăng nhập Google."));
                        }
                    }
                    accepted = listener.accept() => {
                        let (mut socket, _) = match accepted {
                            Ok(pair) => pair,
                            Err(e) => return Err(AuthResult::err("SOCKET_ERROR", e.to_string())),
                        };
                        let mut buf = vec![0u8; 8192];
                        let n = socket.read(&mut buf).await.unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let first_line = req.lines().next().unwrap_or("");
                        let (path, params) = parse_query_params(first_line);

                        if path != "/oauth/callback" {
                            let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            let _ = socket.write_all(resp.as_bytes()).await;
                            continue;
                        }

                        if let Some(err) = params.get("error") {
                            let resp = html_response(
                                &marker_for_loop,
                                "Đã hủy đăng nhập",
                                "Cửa sổ này sẽ tự đóng để quay lại MY WORK.",
                                false,
                            );
                            let _ = socket.write_all(resp.as_bytes()).await;
                            let _ = socket.flush().await;
                            return Err(AuthResult::cancelled(format!("Google trả về lỗi: {err}")));
                        }

                        let recv_state = params.get("state").map(|s| s.as_str()).unwrap_or("");
                        if !constant_time_eq(recv_state, &state) {
                            let resp = html_response(
                                &marker_for_loop,
                                "Lỗi xác thực bảo mật",
                                "Mã phiên (state) không khớp. Vui lòng thử đăng nhập lại.",
                                false,
                            );
                            let _ = socket.write_all(resp.as_bytes()).await;
                            let _ = socket.flush().await;
                            return Err(AuthResult::err("INVALID_STATE", "Mã bảo mật OAuth state không khớp."));
                        }

                        if let Some(code) = params.get("code") {
                            let resp = html_response(
                                &marker_for_loop,
                                "Đăng nhập Google thành công!",
                                "Đang đóng cửa sổ và kéo bạn thẳng vào MY WORK...",
                                true,
                            );
                            let _ = socket.write_all(resp.as_bytes()).await;
                            let _ = socket.flush().await;
                            return Ok(code.to_string());
                        }
                    }
                }
            }
        })
        .await;

        {
            let mut guard = self.pending.lock().await;
            *guard = None;
        }

        // Immediately close the isolated OAuth popup & bring main MY WORK window to foreground
        close_oauth_popup_window(&title_marker, spawned_child).await;
        bring_main_window_to_front(app.as_ref()).await;

        let code = match callback_res {
            Ok(Ok(c)) => c,
            Ok(Err(e)) => return e,
            Err(_) => {
                return AuthResult::err(
                    "TIMEOUT",
                    "Quá thời gian chờ đăng nhập Google (180 giây). Vui lòng thử lại.",
                )
            }
        };

        // Exchange authorization code for tokens
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_default();

        let mut form: Vec<(&str, String)> = vec![
            ("client_id", cfg.client_id.clone()),
            ("code", code),
            ("code_verifier", code_verifier),
            ("grant_type", "authorization_code".to_string()),
            ("redirect_uri", redirect_uri),
        ];
        if let Some(secret) = cfg.client_secret.clone() {
            form.push(("client_secret", secret));
        }

        let token_resp = match client
            .post("https://oauth2.googleapis.com/token")
            .form(&form)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => return AuthResult::err("NETWORK_ERROR", format!("Không kết nối được Google OAuth: {e}")),
        };

        let status = token_resp.status();
        let body: serde_json::Value = token_resp.json().await.unwrap_or_default();
        if !status.is_success() {
            let msg = body
                .get("error_description")
                .or_else(|| body.get("error"))
                .and_then(|v| v.as_str())
                .unwrap_or("Không thể đổi mã xác thực Google.");
            return AuthResult::err("TOKEN_EXCHANGE_FAILED", msg.to_string());
        }

        let access_token = body
            .get("access_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let id_token = body
            .get("id_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let refresh_token = body
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let expires_in = body
            .get("expires_in")
            .and_then(|v| v.as_u64())
            .unwrap_or(3600);
        let expires_at = now_ms() + expires_in.saturating_sub(60) * 1000;

        let granted_scopes: Vec<String> = body
            .get("scope")
            .and_then(|v| v.as_str())
            .map(|s| s.split_whitespace().map(|x| x.to_string()).collect())
            .unwrap_or_else(|| scope_set.clone());

        let prev = load_tokens();
        let account = if let Some(ref at) = access_token {
            fetch_userinfo(&client, at).await.or(prev.account)
        } else {
            prev.account
        };

        let stored = StoredTokens {
            access_token: access_token.clone(),
            refresh_token: refresh_token.or(prev.refresh_token),
            id_token: id_token.clone().or(prev.id_token),
            expires_at: Some(expires_at),
            granted_scopes: granted_scopes.clone(),
            account: account.clone(),
        };
        save_tokens(&stored);

        let user = account
            .as_ref()
            .and_then(|a| account_to_profile(a, access_token.as_deref()));

        AuthResult {
            ok: true,
            success: Some(true),
            cancelled: Some(false),
            error: None,
            code: None,
            id_token,
            access_token,
            expires_at: Some(expires_at),
            granted_scopes,
            account,
            user,
            offline: Some(false),
            client_id: Some(cfg.client_id),
        }
    }

    pub async fn get_valid_access_token(
        &self,
        required_scope: Option<String>,
        force_refresh: bool,
    ) -> RefreshResult {
        let mut tokens = load_tokens();
        let (cfg_opt, _, _) = resolve_oauth_config();
        let active_client_id = cfg_opt.as_ref().map(|c| c.client_id.clone());
        let has_scope = required_scope
            .as_ref()
            .map(|req| tokens.granted_scopes.iter().any(|s| s == req))
            .unwrap_or(true);

        if !force_refresh
            && has_scope
            && tokens.access_token.is_some()
            && tokens.id_token.is_some()
            && tokens.expires_at.map(|e| e > now_ms() + 30_000).unwrap_or(false)
        {
            return RefreshResult {
                ok: true,
                access_token: tokens.access_token,
                id_token: tokens.id_token,
                expires_at: tokens.expires_at,
                granted_scopes: tokens.granted_scopes,
                account: tokens.account,
                error: None,
                client_id: active_client_id,
            };
        }

        let refresh_token = match tokens.refresh_token.clone() {
            Some(rt) if !rt.is_empty() => rt,
            _ => {
                return RefreshResult {
                    ok: false,
                    access_token: None,
                    id_token: None,
                    expires_at: None,
                    granted_scopes: tokens.granted_scopes,
                    account: tokens.account,
                    error: Some("Chưa có refresh token để làm mới phiên đăng nhập.".to_string()),
                    client_id: active_client_id,
                }
            }
        };

        let cfg = match cfg_opt {
            Some(c) => c,
            None => {
                return RefreshResult {
                    ok: false,
                    access_token: None,
                    id_token: None,
                    expires_at: None,
                    granted_scopes: tokens.granted_scopes,
                    account: tokens.account,
                    error: Some("Thiếu cấu hình OAuth Client.".to_string()),
                    client_id: None,
                }
            }
        };

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_default();

        let client_id_for_res = cfg.client_id.clone();
        let mut form: Vec<(&str, String)> = vec![
            ("client_id", cfg.client_id),
            ("refresh_token", refresh_token),
            ("grant_type", "refresh_token".to_string()),
        ];
        if let Some(secret) = cfg.client_secret {
            form.push(("client_secret", secret));
        }

        let resp = match client
            .post("https://oauth2.googleapis.com/token")
            .form(&form)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                return RefreshResult {
                    ok: false,
                    access_token: None,
                    id_token: None,
                    expires_at: None,
                    granted_scopes: tokens.granted_scopes,
                    account: tokens.account,
                    error: Some(format!("Không thể làm mới token: {e}")),
                    client_id: Some(client_id_for_res),
                }
            }
        };

        let status = resp.status();
        let body: serde_json::Value = resp.json().await.unwrap_or_default();
        if !status.is_success() {
            let msg = body
                .get("error_description")
                .or_else(|| body.get("error"))
                .and_then(|v| v.as_str())
                .unwrap_or("Refresh token hết hạn hoặc bị thu hồi.");
            return RefreshResult {
                ok: false,
                access_token: None,
                id_token: None,
                expires_at: None,
                granted_scopes: tokens.granted_scopes,
                account: tokens.account,
                error: Some(msg.to_string()),
                client_id: Some(client_id_for_res),
            };
        }

        let new_access = body
            .get("access_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let new_id = body
            .get("id_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let expires_in = body
            .get("expires_in")
            .and_then(|v| v.as_u64())
            .unwrap_or(3600);
        let expires_at = now_ms() + expires_in.saturating_sub(60) * 1000;

        if let Some(scope_str) = body.get("scope").and_then(|v| v.as_str()) {
            tokens.granted_scopes = scope_str.split_whitespace().map(|x| x.to_string()).collect();
        }
        tokens.access_token = new_access.clone();
        if new_id.is_some() {
            tokens.id_token = new_id.clone();
        }
        tokens.expires_at = Some(expires_at);
        save_tokens(&tokens);

        let scope_ok = required_scope
            .as_ref()
            .map(|req| tokens.granted_scopes.iter().any(|s| s == req))
            .unwrap_or(true);

        RefreshResult {
            ok: scope_ok && new_access.is_some(),
            access_token: new_access,
            id_token: tokens.id_token,
            expires_at: Some(expires_at),
            granted_scopes: tokens.granted_scopes,
            account: tokens.account,
            error: if scope_ok {
                None
            } else {
                Some("Phiên hiện tại chưa được cấp quyền Google cần thiết.".to_string())
            },
            client_id: Some(client_id_for_res),
        }
    }

    pub async fn restore_session(&self) -> AuthResult {
        let tokens = load_tokens();
        if tokens.account.is_none() && tokens.refresh_token.is_none() {
            return AuthResult::err("NO_SESSION", "Chưa có phiên đăng nhập đã lưu.");
        }

        let refreshed = self.get_valid_access_token(None, false).await;
        if refreshed.ok {
            let user = refreshed
                .account
                .as_ref()
                .and_then(|a| account_to_profile(a, refreshed.access_token.as_deref()));
            return AuthResult {
                ok: true,
                success: Some(true),
                cancelled: Some(false),
                error: None,
                code: None,
                id_token: refreshed.id_token,
                access_token: refreshed.access_token,
                expires_at: refreshed.expires_at,
                granted_scopes: refreshed.granted_scopes,
                account: refreshed.account,
                user,
                offline: Some(false),
                client_id: refreshed.client_id,
            };
        }

        // Offline fallback using persisted DPAPI account metadata
        if let Some(account) = tokens.account.clone() {
            if let Some(user) = account_to_profile(&account, None) {
                return AuthResult {
                    ok: true,
                    success: Some(true),
                    cancelled: Some(false),
                    error: None,
                    code: None,
                    id_token: tokens.id_token,
                    access_token: None,
                    expires_at: tokens.expires_at,
                    granted_scopes: tokens.granted_scopes,
                    account: Some(account),
                    user: Some(user),
                    offline: Some(true),
                    client_id: refreshed.client_id,
                };
            }
        }

        AuthResult::err("SESSION_EXPIRED", "Phiên đăng nhập đã hết hạn.")
    }

    pub async fn sign_out(&self) {
        self.cancel_pending().await;
        let tokens = load_tokens();
        if let Some(rt) = tokens.refresh_token.or(tokens.access_token) {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(6))
                .build()
                .unwrap_or_default();
            let _ = client
                .post("https://oauth2.googleapis.com/revoke")
                .form(&[("token", rt)])
                .send()
                .await;
        }
        secure_store::delete_encrypted_file(TOKEN_STORE_FILE);
        cleanup_oauth_popup_caches();
    }
}
