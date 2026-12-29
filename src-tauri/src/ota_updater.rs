use crate::secure_store;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use url::Url;
use zip::ZipArchive;

const MAX_OTA_ZIP_BYTES: usize = 80 * 1024 * 1024;
const ALLOWED_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "codeload.github.com",
];

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OtaFeatureItem {
    pub sha: String,
    pub date: String,
    pub title: String,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JustUpdatedInfo {
    pub web_version: String,
    pub headline: String,
    pub commit_count: u64,
    pub commit_sha: String,
    pub features: Vec<OtaFeatureItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaManifest {
    pub app_version: String,
    pub min_app_version: Option<String>,
    pub commit_count: u64,
    pub commit_sha: String,
    pub commit_timestamp: Option<u64>,
    pub web_version: String,
    pub headline: Option<String>,
    pub changelog: Option<String>,
    #[serde(default)]
    pub features: Vec<OtaFeatureItem>,
    pub zip_file_name: Option<String>,
    pub zip_url: String,
    pub sha256: String,
    pub size_bytes: Option<u64>,
    pub released_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaInfo {
    pub app_version: String,
    pub commit_count: u64,
    pub commit_sha: String,
    pub commit_timestamp: u64,
    pub web_version: String,
    pub features: Vec<OtaFeatureItem>,
    pub source: String,
    pub repo_slug: String,
    pub pending_confirm: bool,
    pub staged_commit_count: Option<u64>,
    pub staged_commit_sha: Option<String>,
    pub staged_web_version: Option<String>,
    pub staged_headline: Option<String>,
    pub staged_changelog: Option<String>,
    pub staged_features: Option<Vec<OtaFeatureItem>>,
    pub staged_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterStatusPayload {
    pub state: String,
    pub kind: Option<String>,
    pub current_version: String,
    pub current_web_version: Option<String>,
    pub current_commit_count: Option<u64>,
    pub current_commit_sha: Option<String>,
    pub source: Option<String>,
    pub version: Option<String>,
    pub web_version: Option<String>,
    pub commit_count: Option<u64>,
    pub commit_sha: Option<String>,
    pub commit_timestamp: Option<u64>,
    pub headline: Option<String>,
    pub features: Option<Vec<OtaFeatureItem>>,
    pub auto_apply_seconds: Option<u64>,
    pub checked_at: Option<String>,
    pub sha256: Option<String>,
    pub size_bytes: Option<u64>,
    pub release_notes: Option<String>,
    pub release_date: Option<String>,
    pub percent: Option<f64>,
    pub message: Option<String>,
    pub releases_url: Option<String>,
    pub repo_slug: Option<String>,
    pub just_updated_info: Option<JustUpdatedInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyOtaResult {
    pub ok: bool,
    pub error: Option<String>,
    pub web_version: Option<String>,
    pub commit_count: Option<u64>,
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmBootResult {
    pub ok: bool,
    pub source: String,
    pub web_version: String,
    pub commit_count: u64,
    pub commit_sha: String,
    pub features: Vec<OtaFeatureItem>,
    pub just_updated_info: Option<JustUpdatedInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct OtaState {
    auto_download: bool,
    active_source: Option<String>,
    active_web_version: Option<String>,
    active_commit_count: Option<u64>,
    active_commit_sha: Option<String>,
    active_features: Option<Vec<OtaFeatureItem>>,
    pending_confirm: bool,
    staged_manifest: Option<OtaManifest>,
    just_updated: Option<JustUpdatedInfo>,
}

#[derive(Clone)]
pub struct OtaManager {
    state: Arc<Mutex<OtaState>>,
}

impl Default for OtaManager {
    fn default() -> Self {
        Self {
            state: Arc::new(Mutex::new(load_ota_state())),
        }
    }
}

fn ota_root() -> PathBuf {
    let dir = secure_store::app_data_dir().join("ota");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn ota_state_path() -> PathBuf {
    ota_root().join("ota-state.json")
}

fn ota_staging_dir() -> PathBuf {
    ota_root().join("staging")
}

fn ota_current_dir() -> PathBuf {
    ota_root().join("current")
}

fn ota_previous_dir() -> PathBuf {
    ota_root().join("previous")
}

fn load_ota_state() -> OtaState {
    fs::read_to_string(ota_state_path())
        .ok()
        .and_then(|s| serde_json::from_str::<OtaState>(&s).ok())
        .unwrap_or(OtaState {
            auto_download: true,
            ..Default::default()
        })
}

fn save_ota_state(state: &OtaState) {
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(ota_state_path(), json);
    }
}

pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub fn repo_slug() -> String {
    if let Some(r) = option_env!("OTA_RELEASE_REPO") {
        let trimmed = r.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Some(r) = option_env!("GITHUB_REPOSITORY") {
        let trimmed = r.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Ok(r) = std::env::var("OTA_RELEASE_REPO") {
        let trimmed = r.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    String::new()
}

fn build_commit_count() -> u64 {
    option_env!("MYWORK_COMMIT_COUNT")
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

fn build_commit_sha() -> String {
    option_env!("MYWORK_COMMIT_SHA")
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn build_commit_ts() -> u64 {
    option_env!("MYWORK_COMMIT_TIMESTAMP")
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

pub fn releases_url() -> String {
    let repo = repo_slug();
    if repo.is_empty() {
        "https://github.com".to_string()
    } else {
        format!("https://github.com/{repo}/releases")
    }
}

fn is_allowed_download_url(raw: &str) -> bool {
    if let Ok(u) = Url::parse(raw) {
        if u.scheme() != "https" {
            return false;
        }
        if let Some(host) = u.host_str() {
            let h = host.to_lowercase();
            return ALLOWED_HOSTS.iter().any(|allowed| h == *allowed);
        }
    }
    false
}

/// Safe ZIP extractor blocking Zip-Slip path traversal and symlinks.
fn safe_extract_zip(zip_bytes: &[u8], target_dir: &Path) -> Result<(), String> {
    if target_dir.exists() {
        let _ = fs::remove_dir_all(target_dir);
    }
    fs::create_dir_all(target_dir).map_err(|e| format!("Cannot create staging dir: {e}"))?;

    let cursor = io::Cursor::new(zip_bytes);
    let mut archive =
        ZipArchive::new(cursor).map_err(|e| format!("Invalid OTA zip archive: {e}"))?;

    let mut total_extracted: u64 = 0;
    const MAX_UNCOMPRESSED: u64 = 160 * 1024 * 1024;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Zip entry read error: {e}"))?;

        // Block Unix symlinks
        if let Some(mode) = entry.unix_mode() {
            if (mode & 0o170000) == 0o120000 {
                return Err("Blocked symlink inside OTA bundle.".to_string());
            }
        }

        let rel_path = match entry.enclosed_name() {
            Some(p) => p.to_path_buf(),
            None => return Err("Blocked unsafe path traversal inside OTA bundle.".to_string()),
        };

        // Extra defense-in-depth check
        for comp in rel_path.components() {
            match comp {
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err("Blocked invalid path component inside OTA bundle.".to_string());
                }
                _ => {}
            }
        }

        let out_path = target_dir.join(&rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out_file = fs::File::create(&out_path).map_err(|e| e.to_string())?;
            let mut buf = [0u8; 8192];
            loop {
                let n = entry.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                total_extracted += n as u64;
                if total_extracted > MAX_UNCOMPRESSED {
                    return Err("OTA bundle exceeds maximum extracted size.".to_string());
                }
                io::Write::write_all(&mut out_file, &buf[..n]).map_err(|e| e.to_string())?;
            }
        }
    }

    Ok(())
}

impl OtaManager {
    pub fn get_info(&self) -> OtaInfo {
        let s = self.state.lock().unwrap();
        let staged = s.staged_manifest.as_ref();
        OtaInfo {
            app_version: app_version(),
            commit_count: s.active_commit_count.unwrap_or_else(build_commit_count),
            commit_sha: s
                .active_commit_sha
                .clone()
                .unwrap_or_else(build_commit_sha),
            commit_timestamp: build_commit_ts(),
            web_version: s
                .active_web_version
                .clone()
                .unwrap_or_else(|| format!("v{}", app_version())),
            features: s.active_features.clone().unwrap_or_default(),
            source: s.active_source.clone().unwrap_or_else(|| "bundled".to_string()),
            repo_slug: repo_slug(),
            pending_confirm: s.pending_confirm,
            staged_commit_count: staged.map(|m| m.commit_count),
            staged_commit_sha: staged.map(|m| m.commit_sha.clone()),
            staged_web_version: staged.map(|m| m.web_version.clone()),
            staged_headline: staged.and_then(|m| m.headline.clone()),
            staged_changelog: staged.and_then(|m| m.changelog.clone()),
            staged_features: staged.map(|m| m.features.clone()),
            staged_sha256: staged.map(|m| m.sha256.clone()),
        }
    }

    pub fn get_auto_download(&self) -> bool {
        self.state.lock().unwrap().auto_download
    }

    pub fn set_auto_download(&self, enabled: bool) -> bool {
        let mut s = self.state.lock().unwrap();
        s.auto_download = enabled;
        save_ota_state(&s);
        enabled
    }

    pub fn confirm_boot_healthy(&self) -> ConfirmBootResult {
        let mut s = self.state.lock().unwrap();
        let just = s.just_updated.take();
        s.pending_confirm = false;
        save_ota_state(&s);

        ConfirmBootResult {
            ok: true,
            source: s.active_source.clone().unwrap_or_else(|| "bundled".to_string()),
            web_version: s
                .active_web_version
                .clone()
                .unwrap_or_else(|| format!("v{}", app_version())),
            commit_count: s.active_commit_count.unwrap_or_else(build_commit_count),
            commit_sha: s
                .active_commit_sha
                .clone()
                .unwrap_or_else(build_commit_sha),
            features: s.active_features.clone().unwrap_or_default(),
            just_updated_info: just,
        }
    }

    pub fn rollback_if_unconfirmed(&self) -> bool {
        let mut s = self.state.lock().unwrap();
        if !s.pending_confirm {
            return false;
        }
        let cur = ota_current_dir();
        let prev = ota_previous_dir();
        if cur.exists() {
            let _ = fs::remove_dir_all(&cur);
        }
        if prev.exists() {
            let _ = fs::rename(&prev, &cur);
        }
        s.pending_confirm = false;
        s.active_source = Some("bundled".to_string());
        s.just_updated = None;
        save_ota_state(&s);
        true
    }

    pub async fn check_for_updates(&self) -> UpdaterStatusPayload {
        let repo = repo_slug();
        let current_ver = app_version();
        let info = self.get_info();
        let checked_at = chrono::Utc::now().to_rfc3339();

        if repo.is_empty() {
            return UpdaterStatusPayload {
                state: "up-to-date".to_string(),
                kind: None,
                current_version: current_ver,
                current_web_version: Some(info.web_version),
                current_commit_count: Some(info.commit_count),
                current_commit_sha: Some(info.commit_sha),
                source: Some(info.source),
                version: None,
                web_version: None,
                commit_count: None,
                commit_sha: None,
                commit_timestamp: None,
                headline: None,
                features: Some(info.features),
                auto_apply_seconds: None,
                checked_at: Some(checked_at),
                sha256: None,
                size_bytes: None,
                release_notes: None,
                release_date: None,
                percent: None,
                message: Some("Chưa cấu hình kho GitHub OTA_RELEASE_REPO.".to_string()),
                releases_url: Some(releases_url()),
                repo_slug: Some(repo),
                just_updated_info: None,
            };
        }

        let manifest_url = format!(
            "https://github.com/{repo}/releases/download/ota-latest/ota-manifest.json"
        );
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("MY-WORK-Desktop-Tauri/1.0")
            .build()
            .unwrap_or_default();

        let resp = match client.get(&manifest_url).send().await {
            Ok(r) => r,
            Err(_) => {
                return UpdaterStatusPayload {
                    state: "offline".to_string(),
                    kind: None,
                    current_version: current_ver,
                    current_web_version: Some(info.web_version),
                    current_commit_count: Some(info.commit_count),
                    current_commit_sha: Some(info.commit_sha),
                    source: Some(info.source),
                    version: None,
                    web_version: None,
                    commit_count: None,
                    commit_sha: None,
                    commit_timestamp: None,
                    headline: None,
                    features: Some(info.features),
                    auto_apply_seconds: None,
                    checked_at: Some(checked_at),
                    sha256: None,
                    size_bytes: None,
                    release_notes: None,
                    release_date: None,
                    percent: None,
                    message: Some("Không thể kết nối máy chủ cập nhật GitHub.".to_string()),
                    releases_url: Some(releases_url()),
                    repo_slug: Some(repo),
                    just_updated_info: None,
                };
            }
        };

        if resp.status().as_u16() == 404 || resp.status().as_u16() == 403 {
            return UpdaterStatusPayload {
                state: "repo-unreachable".to_string(),
                kind: None,
                current_version: current_ver,
                current_web_version: Some(info.web_version),
                current_commit_count: Some(info.commit_count),
                current_commit_sha: Some(info.commit_sha),
                source: Some(info.source),
                version: None,
                web_version: None,
                commit_count: None,
                commit_sha: None,
                commit_timestamp: None,
                headline: None,
                features: Some(info.features),
                auto_apply_seconds: None,
                checked_at: Some(checked_at),
                sha256: None,
                size_bytes: None,
                release_notes: None,
                release_date: None,
                percent: None,
                message: Some("Chưa tìm thấy gói OTA công khai trên GitHub Releases.".to_string()),
                releases_url: Some(releases_url()),
                repo_slug: Some(repo),
                just_updated_info: None,
            };
        }

        let manifest: OtaManifest = match resp.json().await {
            Ok(m) => m,
            Err(e) => {
                return UpdaterStatusPayload {
                    state: "error".to_string(),
                    kind: None,
                    current_version: current_ver,
                    current_web_version: Some(info.web_version),
                    current_commit_count: Some(info.commit_count),
                    current_commit_sha: Some(info.commit_sha),
                    source: Some(info.source),
                    version: None,
                    web_version: None,
                    commit_count: None,
                    commit_sha: None,
                    commit_timestamp: None,
                    headline: None,
                    features: Some(info.features),
                    auto_apply_seconds: None,
                    checked_at: Some(checked_at),
                    sha256: None,
                    size_bytes: None,
                    release_notes: None,
                    release_date: None,
                    percent: None,
                    message: Some(format!("Tệp ota-manifest.json không hợp lệ: {e}")),
                    releases_url: Some(releases_url()),
                    repo_slug: Some(repo),
                    just_updated_info: None,
                };
            }
        };

        let is_newer = manifest.commit_count > info.commit_count
            || (manifest.commit_count == info.commit_count
                && !manifest.commit_sha.is_empty()
                && manifest.commit_sha != info.commit_sha);

        if !is_newer {
            return UpdaterStatusPayload {
                state: "up-to-date".to_string(),
                kind: Some("ota".to_string()),
                current_version: current_ver,
                current_web_version: Some(info.web_version),
                current_commit_count: Some(info.commit_count),
                current_commit_sha: Some(info.commit_sha),
                source: Some(info.source),
                version: None,
                web_version: None,
                commit_count: None,
                commit_sha: None,
                commit_timestamp: None,
                headline: None,
                features: Some(info.features),
                auto_apply_seconds: None,
                checked_at: Some(checked_at),
                sha256: None,
                size_bytes: None,
                release_notes: None,
                release_date: None,
                percent: None,
                message: Some("Bạn đang sử dụng phiên bản mới nhất.".to_string()),
                releases_url: Some(releases_url()),
                repo_slug: Some(repo),
                just_updated_info: None,
            };
        }

        // Save staged manifest candidate
        let auto_dl = {
            let mut s = self.state.lock().unwrap();
            s.staged_manifest = Some(manifest.clone());
            save_ota_state(&s);
            s.auto_download
        };

        if auto_dl {
            if self.download_and_stage(&manifest).await.is_ok() {
                return UpdaterStatusPayload {
                    state: "ota-ready-auto-apply".to_string(),
                    kind: Some("ota".to_string()),
                    current_version: current_ver,
                    current_web_version: Some(info.web_version),
                    current_commit_count: Some(info.commit_count),
                    current_commit_sha: Some(info.commit_sha),
                    source: Some(info.source),
                    version: Some(manifest.app_version.clone()),
                    web_version: Some(manifest.web_version.clone()),
                    commit_count: Some(manifest.commit_count),
                    commit_sha: Some(manifest.commit_sha.clone()),
                    commit_timestamp: manifest.commit_timestamp,
                    headline: manifest.headline.clone(),
                    features: Some(manifest.features.clone()),
                    auto_apply_seconds: Some(4),
                    checked_at: Some(checked_at),
                    sha256: Some(manifest.sha256.clone()),
                    size_bytes: manifest.size_bytes,
                    release_notes: manifest.changelog.clone(),
                    release_date: manifest.released_at.clone(),
                    percent: Some(100.0),
                    message: Some("Gói tính năng mới đã tải xong và sẵn sàng áp dụng.".to_string()),
                    releases_url: Some(releases_url()),
                    repo_slug: Some(repo),
                    just_updated_info: None,
                };
            }
        }

        UpdaterStatusPayload {
            state: "ota-available".to_string(),
            kind: Some("ota".to_string()),
            current_version: current_ver,
            current_web_version: Some(info.web_version),
            current_commit_count: Some(info.commit_count),
            current_commit_sha: Some(info.commit_sha),
            source: Some(info.source),
            version: Some(manifest.app_version),
            web_version: Some(manifest.web_version),
            commit_count: Some(manifest.commit_count),
            commit_sha: Some(manifest.commit_sha),
            commit_timestamp: manifest.commit_timestamp,
            headline: manifest.headline,
            features: Some(manifest.features),
            auto_apply_seconds: None,
            checked_at: Some(checked_at),
            sha256: Some(manifest.sha256),
            size_bytes: manifest.size_bytes,
            release_notes: manifest.changelog,
            release_date: manifest.released_at,
            percent: None,
            message: Some("Có bản cập nhật tính năng mới từ GitHub.".to_string()),
            releases_url: Some(releases_url()),
            repo_slug: Some(repo),
            just_updated_info: None,
        }
    }

    pub async fn download_and_stage(&self, manifest: &OtaManifest) -> Result<(), String> {
        if !is_allowed_download_url(&manifest.zip_url) {
            return Err("URL tải gói OTA không nằm trong danh sách tên miền GitHub hợp lệ.".to_string());
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(90))
            .user_agent("MY-WORK-Desktop-Tauri/1.0")
            .build()
            .map_err(|e| e.to_string())?;
        let resp = client
            .get(&manifest.zip_url)
            .send()
            .await
            .map_err(|e| format!("Tải gói OTA thất bại: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Máy chủ trả mã lỗi HTTP {}", resp.status()));
        }
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        if bytes.len() > MAX_OTA_ZIP_BYTES {
            return Err("Gói OTA vượt quá dung lượng tối đa 80 MB.".to_string());
        }

        // Strict SHA-256 integrity verification
        let digest = hex::encode(Sha256::digest(&bytes));
        if !manifest.sha256.trim().is_empty()
            && !digest.eq_ignore_ascii_case(manifest.sha256.trim())
        {
            return Err("Mã băm SHA-256 không khớp. Gói OTA bị hủy để bảo đảm an toàn.".to_string());
        }

        safe_extract_zip(&bytes, &ota_staging_dir())?;
        Ok(())
    }

    pub fn apply_staged_now(&self) -> ApplyOtaResult {
        let staging = ota_staging_dir();
        if !staging.exists() {
            return ApplyOtaResult {
                ok: false,
                error: Some("Chưa có gói cập nhật nào đã tải sẵn.".to_string()),
                web_version: None,
                commit_count: None,
                commit_sha: None,
            };
        }

        let current = ota_current_dir();
        let previous = ota_previous_dir();
        if previous.exists() {
            let _ = fs::remove_dir_all(&previous);
        }
        if current.exists() {
            let _ = fs::rename(&current, &previous);
        }
        if let Err(e) = fs::rename(&staging, &current) {
            return ApplyOtaResult {
                ok: false,
                error: Some(format!("Không thể áp dụng gói cập nhật: {e}")),
                web_version: None,
                commit_count: None,
                commit_sha: None,
            };
        }

        let mut s = self.state.lock().unwrap();
        let manifest = match s.staged_manifest.take() {
            Some(m) => m,
            None => {
                return ApplyOtaResult {
                    ok: false,
                    error: Some("Thiếu thông tin phiên bản OTA.".to_string()),
                    web_version: None,
                    commit_count: None,
                    commit_sha: None,
                }
            }
        };

        s.active_source = Some("ota".to_string());
        s.active_web_version = Some(manifest.web_version.clone());
        s.active_commit_count = Some(manifest.commit_count);
        s.active_commit_sha = Some(manifest.commit_sha.clone());
        s.active_features = Some(manifest.features.clone());
        s.pending_confirm = true;
        s.just_updated = Some(JustUpdatedInfo {
            web_version: manifest.web_version.clone(),
            headline: manifest
                .headline
                .clone()
                .unwrap_or_else(|| "Đã cập nhật tính năng mới".to_string()),
            commit_count: manifest.commit_count,
            commit_sha: manifest.commit_sha.clone(),
            features: manifest.features.clone(),
        });
        save_ota_state(&s);

        ApplyOtaResult {
            ok: true,
            error: None,
            web_version: Some(manifest.web_version),
            commit_count: Some(manifest.commit_count),
            commit_sha: Some(manifest.commit_sha),
        }
    }
}
