mod google_auth;
mod ota_updater;
mod secure_store;

use google_auth::{
    AuthResult, AuthStatus, GoogleAuthManager, OAuthConfigMutationResult, OAuthConfigStatus,
    RefreshResult,
};
use ota_updater::{ApplyOtaResult, ConfirmBootResult, OtaInfo, OtaManager, UpdaterStatusPayload};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

struct AppState {
    always_on_top: AtomicBool,
    shortcut_enabled: AtomicBool,
    auth: GoogleAuthManager,
    ota: OtaManager,
}

fn show_and_focus_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn toggle_main_visibility(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_visible().unwrap_or(false) && win.is_focused().unwrap_or(false) {
            let _ = win.hide();
        } else {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

#[tauri::command]
fn window_toggle_always_on_top(app: AppHandle, state: State<'_, Arc<AppState>>) -> bool {
    let next = !state.always_on_top.load(Ordering::Relaxed);
    state.always_on_top.store(next, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(next);
    }
    let _ = app.emit("window:always-on-top-changed", next);
    next
}

#[tauri::command]
fn window_get_always_on_top(state: State<'_, Arc<AppState>>) -> bool {
    state.always_on_top.load(Ordering::Relaxed)
}

#[tauri::command]
fn window_toggle_shortcut(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    enabled: bool,
) -> bool {
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM);
    if enabled {
        let _ = app.global_shortcut().register(shortcut);
    } else {
        let _ = app.global_shortcut().unregister(shortcut);
    }
    state.shortcut_enabled.store(enabled, Ordering::Relaxed);
    enabled
}

#[tauri::command]
fn window_get_shortcut_enabled(state: State<'_, Arc<AppState>>) -> bool {
    state.shortcut_enabled.load(Ordering::Relaxed)
}

#[tauri::command]
fn window_minimize(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
}

#[tauri::command]
fn window_toggle_maximize(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_maximized().unwrap_or(false) {
            let _ = win.unmaximize();
        } else {
            let _ = win.maximize();
        }
    }
}

#[tauri::command]
fn window_close(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

#[tauri::command]
fn window_show(app: AppHandle) {
    show_and_focus_main(&app);
}

#[tauri::command]
fn window_open_external(app: AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Chỉ cho phép mở đường dẫn HTTP/HTTPS an toàn.".to_string());
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| e.to_string())
}

// ==================== UPDATER COMMANDS ====================

#[tauri::command]
fn updater_get_app_version() -> String {
    ota_updater::app_version()
}

#[tauri::command]
fn updater_get_releases_url() -> String {
    ota_updater::releases_url()
}

#[tauri::command]
fn updater_get_ota_info(state: State<'_, Arc<AppState>>) -> OtaInfo {
    state.ota.get_info()
}

#[tauri::command]
async fn updater_check_for_updates(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<UpdaterStatusPayload, String> {
    let payload = state.ota.check_for_updates().await;
    let _ = app.emit("updater:status", payload.clone());
    Ok(payload)
}

#[tauri::command]
async fn updater_download_update(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let payload = state.ota.check_for_updates().await;
    let _ = app.emit("updater:status", payload);
    Ok(())
}

#[tauri::command]
fn updater_apply_ota_now(app: AppHandle, state: State<'_, Arc<AppState>>) -> ApplyOtaResult {
    let res = state.ota.apply_staged_now();
    if res.ok {
        app.restart();
    }
    res
}

#[tauri::command]
fn updater_confirm_boot_healthy(state: State<'_, Arc<AppState>>) -> ConfirmBootResult {
    state.ota.confirm_boot_healthy()
}

#[tauri::command]
fn updater_quit_and_install(app: AppHandle) {
    let url = ota_updater::releases_url();
    let _ = app.opener().open_url(&url, None::<&str>);
}

#[tauri::command]
fn updater_set_auto_download(state: State<'_, Arc<AppState>>, enabled: bool) -> bool {
    state.ota.set_auto_download(enabled)
}

#[tauri::command]
fn updater_get_auto_download(state: State<'_, Arc<AppState>>) -> bool {
    state.ota.get_auto_download()
}

// ==================== GOOGLE AUTH COMMANDS ====================

#[tauri::command]
async fn auth_sign_in(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    _scopes: Option<Vec<String>>,
    prompt: Option<String>,
) -> Result<AuthResult, String> {
    let opener = app.clone();
    // Base login ALWAYS requests ONLY openid email profile (ZERO sensitive scopes)
    let res = state
        .auth
        .sign_in(
            Some(app),
            None,
            Some(prompt.unwrap_or_else(|| "select_account".to_string())),
            None,
            move |url| {
                let _ = opener.opener().open_url(url, None::<&str>);
            },
        )
        .await;
    Ok(res)
}

#[tauri::command]
async fn google_auth_sign_in(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    scopes: Option<Vec<String>>,
    prompt: Option<String>,
) -> Result<AuthResult, String> {
    auth_sign_in(app, state, scopes, prompt).await
}

#[tauri::command]
async fn google_auth_request_drive_scope(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    login_hint: Option<String>,
) -> Result<AuthResult, String> {
    let opener = app.clone();
    let res = state
        .auth
        .sign_in(
            Some(app),
            Some(vec!["https://www.googleapis.com/auth/drive.file".to_string()]),
            Some("consent".to_string()),
            login_hint,
            move |url| {
                let _ = opener.opener().open_url(url, None::<&str>);
            },
        )
        .await;
    Ok(res)
}

#[tauri::command]
async fn auth_request_additional_scopes(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    scopes: Vec<String>,
) -> Result<AuthResult, String> {
    let drive_only: Vec<String> = scopes
        .into_iter()
        .filter(|s| s.trim() == "https://www.googleapis.com/auth/drive.file")
        .collect();
    if drive_only.is_empty() {
        return Ok(AuthResult::err(
            "DISALLOWED_SCOPE",
            "MY WORK chỉ cho phép yêu cầu quyền phi nhạy cảm drive.file.",
        ));
    }
    google_auth_request_drive_scope(app, state, None).await
}

#[tauri::command]
async fn auth_get_valid_access_token(
    state: State<'_, Arc<AppState>>,
    required_scope: Option<String>,
) -> Result<RefreshResult, String> {
    Ok(state
        .auth
        .get_valid_access_token(required_scope, false)
        .await)
}

#[tauri::command]
async fn auth_force_refresh_token(
    state: State<'_, Arc<AppState>>,
    required_scope: Option<String>,
) -> Result<RefreshResult, String> {
    Ok(state
        .auth
        .get_valid_access_token(required_scope, true)
        .await)
}

#[tauri::command]
async fn google_auth_refresh_session(
    state: State<'_, Arc<AppState>>,
) -> Result<RefreshResult, String> {
    Ok(state.auth.get_valid_access_token(None, true).await)
}

#[tauri::command]
async fn auth_reopen_pending_auth(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<bool, String> {
    let opener = app.clone();
    Ok(state
        .auth
        .reopen_pending(Some(&app), move |url| {
            let _ = opener.opener().open_url(url, None::<&str>);
        })
        .await)
}

#[tauri::command]
async fn auth_cancel_pending_auth(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.auth.cancel_pending().await;
    Ok(())
}

#[tauri::command]
async fn auth_sign_out(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.auth.sign_out().await;
    Ok(())
}

#[tauri::command]
async fn auth_restore_session(state: State<'_, Arc<AppState>>) -> Result<AuthResult, String> {
    Ok(state.auth.restore_session().await)
}

#[tauri::command]
fn auth_get_auth_status(state: State<'_, Arc<AppState>>) -> AuthStatus {
    state.auth.get_status()
}

#[tauri::command]
fn auth_get_oauth_config_status() -> OAuthConfigStatus {
    google_auth::get_oauth_config_status()
}

#[tauri::command]
fn auth_save_oauth_config(
    client_id: String,
    client_secret: Option<String>,
) -> OAuthConfigMutationResult {
    google_auth::save_oauth_config(client_id, client_secret)
}

#[tauri::command]
async fn auth_import_oauth_json_file(app: AppHandle) -> Result<OAuthConfigMutationResult, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Google OAuth JSON", &["json"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let file_path = rx.await.ok().flatten();
    match file_path {
        Some(fp) => match fp.as_path() {
            Some(path) => match std::fs::read_to_string(path) {
                Ok(content) => Ok(google_auth::import_oauth_json_content(&content)),
                Err(e) => Ok(OAuthConfigMutationResult {
                    ok: false,
                    cancelled: None,
                    error: Some(format!("Không đọc được tệp JSON: {e}")),
                    status: google_auth::get_oauth_config_status(),
                }),
            },
            None => Ok(OAuthConfigMutationResult {
                ok: false,
                cancelled: None,
                error: Some("Đường dẫn tệp không hợp lệ.".to_string()),
                status: google_auth::get_oauth_config_status(),
            }),
        },
        None => Ok(OAuthConfigMutationResult {
            ok: false,
            cancelled: Some(true),
            error: None,
            status: google_auth::get_oauth_config_status(),
        }),
    }
}

#[tauri::command]
fn auth_reset_oauth_config() -> OAuthConfigMutationResult {
    google_auth::reset_oauth_config()
}

// ==================== NOTIFICATION COMMAND ====================

#[tauri::command]
fn notification_show(
    app: AppHandle,
    title: String,
    body: String,
    _assignment_id: Option<String>,
    _notification_id: Option<String>,
) -> bool {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .is_ok()
}

pub fn run() {
    let shared_state = Arc::new(AppState {
        always_on_top: AtomicBool::new(false),
        shortcut_enabled: AtomicBool::new(true),
        auth: GoogleAuthManager::default(),
        ota: OtaManager::default(),
    });

    let state_for_setup = shared_state.clone();
    let state_for_shortcut = shared_state.clone();

    tauri::Builder::default()
        .manage(shared_state)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus_main(app);
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed
                        && state_for_shortcut.shortcut_enabled.load(Ordering::Relaxed)
                        && shortcut.matches(Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyM)
                    {
                        toggle_main_visibility(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();

            // Register global shortcut Ctrl+Shift+M
            let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM);
            let _ = app.global_shortcut().register(shortcut);

            // Build Vietnamese System Tray menu
            let show_item = MenuItem::with_id(app, "show", "Mở MY WORK", true, None::<&str>)?;
            let pin_item = MenuItem::with_id(app, "pin", "Ghim nổi (Always-on-Top)", true, None::<&str>)?;
            let update_item = MenuItem::with_id(app, "update", "Kiểm tra cập nhật", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Thoát hoàn toàn", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &pin_item, &update_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("MY WORK · Quản trị KPI & Lịch Khmer")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_and_focus_main(app),
                    "pin" => {
                        if let Some(st) = app.try_state::<Arc<AppState>>() {
                            let next = !st.always_on_top.load(Ordering::Relaxed);
                            st.always_on_top.store(next, Ordering::Relaxed);
                            if let Some(win) = app.get_webview_window("main") {
                                let _ = win.set_always_on_top(next);
                            }
                            let _ = app.emit("window:always-on-top-changed", next);
                        }
                    }
                    "update" => {
                        show_and_focus_main(app);
                        if let Some(st) = app.try_state::<Arc<AppState>>() {
                            let ota = st.ota.clone();
                            let h = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let payload = ota.check_for_updates().await;
                                let _ = h.emit("updater:status", payload);
                            });
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_visibility(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            // 8-second Auto-Rollback Guard if OTA bundle fails to confirm healthy mount
            let ota_guard = state_for_setup.ota.clone();
            let app_guard = handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(8)).await;
                if ota_guard.rollback_if_unconfirmed() {
                    let payload = UpdaterStatusPayload {
                        state: "rolled-back".to_string(),
                        kind: Some("ota".to_string()),
                        current_version: ota_updater::app_version(),
                        current_web_version: None,
                        current_commit_count: None,
                        current_commit_sha: None,
                        source: Some("bundled".to_string()),
                        version: None,
                        web_version: None,
                        commit_count: None,
                        commit_sha: None,
                        commit_timestamp: None,
                        headline: None,
                        features: None,
                        auto_apply_seconds: None,
                        checked_at: None,
                        sha256: None,
                        size_bytes: None,
                        release_notes: None,
                        release_date: None,
                        percent: None,
                        message: Some("Bản cập nhật OTA gặp sự cố khởi động và đã tự động khôi phục về phiên bản an toàn.".to_string()),
                        releases_url: Some(ota_updater::releases_url()),
                        repo_slug: Some(ota_updater::repo_slug()),
                        just_updated_info: None,
                    };
                    let _ = app_guard.emit("updater:status", payload);
                }
            });

            // Background initial OTA check (10s delay) & periodic 2-hour check
            let ota_bg = state_for_setup.ota.clone();
            let app_bg = handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(10)).await;
                loop {
                    let payload = ota_bg.check_for_updates().await;
                    if payload.state == "ota-ready-auto-apply"
                        || payload.state == "ota-available"
                    {
                        let _ = app_bg.emit("updater:status", payload);
                    }
                    tokio::time::sleep(Duration::from_secs(2 * 60 * 60)).await;
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            // Close button hides to System Tray cleanly
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_toggle_always_on_top,
            window_get_always_on_top,
            window_toggle_shortcut,
            window_get_shortcut_enabled,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_show,
            window_open_external,
            updater_get_app_version,
            updater_get_releases_url,
            updater_get_ota_info,
            updater_check_for_updates,
            updater_download_update,
            updater_apply_ota_now,
            updater_confirm_boot_healthy,
            updater_quit_and_install,
            updater_set_auto_download,
            updater_get_auto_download,
            auth_sign_in,
            google_auth_sign_in,
            google_auth_request_drive_scope,
            auth_request_additional_scopes,
            auth_get_valid_access_token,
            auth_force_refresh_token,
            google_auth_refresh_session,
            auth_reopen_pending_auth,
            auth_cancel_pending_auth,
            auth_sign_out,
            auth_restore_session,
            auth_get_auth_status,
            auth_get_oauth_config_status,
            auth_save_oauth_config,
            auth_import_oauth_json_file,
            auth_reset_oauth_config,
            notification_show,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MY WORK desktop application");
}
