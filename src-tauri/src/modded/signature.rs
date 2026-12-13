//! Who signed a Windows program, and which version it says it is.

use std::path::Path;

/// The organization in a file's signature, when Windows finds it valid.
#[cfg(windows)]
pub fn signer(path: &Path) -> Option<String> {
    use std::ffi::c_void;
    use windows_sys::Win32::Security::Cryptography::{
        CERT_NAME_ATTR_TYPE, CertGetNameStringW, szOID_ORGANIZATION_NAME,
    };
    use windows_sys::Win32::Security::WinTrust::{
        WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0, WINTRUST_FILE_INFO,
        WTD_CACHE_ONLY_URL_RETRIEVAL, WTD_CHOICE_FILE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE,
        WTD_STATEACTION_VERIFY, WTD_UI_NONE, WTHelperGetProvSignerFromChain,
        WTHelperProvDataFromStateData, WinVerifyTrust,
    };

    let wide = wide(path);
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: wide.as_ptr(),
        ..Default::default()
    };
    let mut data = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &mut file },
        dwStateAction: WTD_STATEACTION_VERIFY,
        // Works without a connection.
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let data = &raw mut data;
    let state = data.cast::<c_void>();
    // SAFETY: the structs and `wide` outlive both calls, the sizes are set,
    // and what the state points to is only read before it's closed.
    unsafe {
        let valid = WinVerifyTrust(std::ptr::null_mut(), &mut action, state) == 0;
        let mut name = None;
        if valid {
            let provider = WTHelperProvDataFromStateData((*data).hWVTStateData);
            let signer = if provider.is_null() {
                std::ptr::null_mut()
            } else {
                WTHelperGetProvSignerFromChain(provider, 0, 0, 0)
            };
            if !signer.is_null() && (*signer).csCertChain > 0 && !(*signer).pasCertChain.is_null() {
                let mut text = [0u16; 256];
                let length = CertGetNameStringW(
                    (*(*signer).pasCertChain).pCert,
                    CERT_NAME_ATTR_TYPE,
                    0,
                    szOID_ORGANIZATION_NAME.cast(),
                    text.as_mut_ptr(),
                    text.len() as u32,
                );
                // Counts the closing zero, so 1 is an empty name.
                if length > 1 {
                    name = Some(String::from_utf16_lossy(&text[..length as usize - 1]));
                }
            }
        }
        (*data).dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(std::ptr::null_mut(), &mut action, state);
        name
    }
}

/// The four numbers of a program's file version: 1.26.60.5.
#[cfg(windows)]
pub fn file_version(path: &Path) -> Option<[u16; 4]> {
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VS_FIXEDFILEINFO, VerQueryValueW,
    };

    let path = wide(path);
    let root = [u16::from(b'\\'), 0];
    // SAFETY: the buffer is as large as Windows asked for, and `info` points
    // into it, checked to hold the whole struct.
    unsafe {
        let size = GetFileVersionInfoSizeW(path.as_ptr(), std::ptr::null_mut());
        if size == 0 {
            return None;
        }
        let mut block = vec![0u8; size as usize];
        if GetFileVersionInfoW(path.as_ptr(), 0, size, block.as_mut_ptr().cast()) == 0 {
            return None;
        }
        let mut info = std::ptr::null_mut();
        let mut length = 0;
        if VerQueryValueW(block.as_ptr().cast(), root.as_ptr(), &mut info, &mut length) == 0
            || info.is_null()
            || (length as usize) < size_of::<VS_FIXEDFILEINFO>()
        {
            return None;
        }
        let info = info.cast::<VS_FIXEDFILEINFO>().read_unaligned();
        let (high, low) = (info.dwFileVersionMS, info.dwFileVersionLS);
        Some([
            (high >> 16) as u16,
            high as u16,
            (low >> 16) as u16,
            low as u16,
        ])
    }
}

#[cfg(windows)]
fn wide(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

#[cfg(not(windows))]
pub fn signer(_path: &Path) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn file_version(_path: &Path) -> Option<[u16; 4]> {
    None
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn only_trusts_real_signatures() {
        // Signed in the file itself, on every Windows.
        let windows = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        let signed = windows.join("explorer.exe");
        assert_eq!(signer(&signed).as_deref(), Some("Microsoft Corporation"));
        // Windows may report an older number for its own files.
        assert!(file_version(&signed).is_some());

        let dir = tempfile::tempdir().unwrap();
        let changed = dir.path().join("explorer.exe");
        let mut bytes = std::fs::read(&signed).unwrap();
        let middle = bytes.len() / 2;
        bytes[middle] ^= 0xff;
        std::fs::write(&changed, bytes).unwrap();
        assert_eq!(signer(&changed), None);
        assert_eq!(signer(&dir.path().join("missing.exe")), None);
        assert_eq!(file_version(&dir.path().join("missing.exe")), None);
    }
}
