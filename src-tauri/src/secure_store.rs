use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

#[cfg(not(windows))]
static MEMORY_FALLBACK: once_cell_mem::Store = once_cell_mem::Store::new();

#[cfg(not(windows))]
mod once_cell_mem {
    use super::*;
    use std::sync::OnceLock;

    pub struct Store(OnceLock<Mutex<HashMap<String, Vec<u8>>>>);

    impl Store {
        pub const fn new() -> Self {
            Self(OnceLock::new())
        }

        pub fn map(&self) -> &Mutex<HashMap<String, Vec<u8>>> {
            self.0.get_or_init(|| Mutex::new(HashMap::new()))
        }
    }
}

/// Returns %LOCALAPPDATA%\MY WORK (or platform-equivalent data directory).
pub fn app_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(base) = std::env::var_os("LOCALAPPDATA") {
            let dir = PathBuf::from(base).join("MY WORK");
            let _ = fs::create_dir_all(&dir);
            return dir;
        }
    }
    if let Some(base) = std::env::var_os("XDG_DATA_HOME") {
        let dir = PathBuf::from(base).join("my-work");
        let _ = fs::create_dir_all(&dir);
        return dir;
    }
    if let Some(home) = std::env::var_os("HOME") {
        let dir = PathBuf::from(home).join(".local").join("share").join("my-work");
        let _ = fs::create_dir_all(&dir);
        return dir;
    }
    let dir = std::env::temp_dir().join("my-work");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn is_secure_storage_available() -> bool {
    cfg!(windows)
}

#[cfg(windows)]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    if plain.is_empty() {
        return Ok(Vec::new());
    }

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            ptr::null(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 {
        return Err("Windows DPAPI CryptProtectData failed".to_string());
    }

    let bytes = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let vec = slice.to_vec();
        LocalFree(out_blob.pbData as _);
        vec
    };
    Ok(bytes)
}

#[cfg(windows)]
fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    if cipher.is_empty() {
        return Ok(Vec::new());
    }

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            ptr::null_mut(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 {
        return Err("Windows DPAPI CryptUnprotectData failed".to_string());
    }

    let bytes = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let vec = slice.to_vec();
        LocalFree(out_blob.pbData as _);
        vec
    };
    Ok(bytes)
}

pub fn write_encrypted_json(file_name: &str, json: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let cipher = dpapi_protect(json.as_bytes())?;
        let path = app_data_dir().join(file_name);
        fs::write(&path, cipher).map_err(|e| format!("Failed writing encrypted file: {e}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        if let Ok(mut map) = MEMORY_FALLBACK.map().lock() {
            map.insert(file_name.to_string(), json.as_bytes().to_vec());
        }
        Ok(())
    }
}

pub fn read_encrypted_json(file_name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        let path = app_data_dir().join(file_name);
        let cipher = fs::read(&path).ok()?;
        let plain = dpapi_unprotect(&cipher).ok()?;
        String::from_utf8(plain).ok()
    }
    #[cfg(not(windows))]
    {
        let map = MEMORY_FALLBACK.map().lock().ok()?;
        let bytes = map.get(file_name)?;
        String::from_utf8(bytes.clone()).ok()
    }
}

pub fn delete_encrypted_file(file_name: &str) {
    #[cfg(windows)]
    {
        let path = app_data_dir().join(file_name);
        let _ = fs::remove_file(path);
    }
    #[cfg(not(windows))]
    {
        if let Ok(mut map) = MEMORY_FALLBACK.map().lock() {
            map.remove(file_name);
        }
    }
}
