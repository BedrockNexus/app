//! Windows' side of versions: the game packages Windows has registered, the
//! running game, and the one step that needs admin.

use std::path::{Path, PathBuf};

use crate::error::{Error, Result};
use crate::versions::catalog::{Edition, PackageVersion};

#[derive(Debug, Clone)]
pub struct GamePackage {
    pub full_name: String,
    pub version: PackageVersion,
    /// Where its files are, with links resolved.
    pub path: Option<PathBuf>,
    /// Installed by the Microsoft Store (or Xbox app), not by this app.
    pub from_store: bool,
    pub development_mode: bool,
}

/// A running `Minecraft.Windows.exe`.
#[derive(Debug, Clone, Default)]
pub struct GameProcess {
    /// Set when it runs as a registered package (the Store install).
    pub package: Option<RunningGame>,
    pub path: Option<PathBuf>,
}

/// What `Minecraft.Windows.exe` is running, read from its package identity.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunningGame {
    pub edition: Edition,
    pub version: PackageVersion,
}

/// Paths for PowerShell and messages, without the `\\?\` prefix.
pub fn plain(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::ApplicationModel::{Package, PackageSignatureKind};
    use windows::Foundation::Uri;
    use windows::Management::Deployment::{DeploymentOptions, PackageManager, RemovalOptions};
    use windows::core::HSTRING;

    fn winrt(error: windows::core::Error) -> Error {
        Error::Other(format!("Windows couldn't do that: {}", error.message()))
    }

    fn to_game_package(package: &Package) -> Option<GamePackage> {
        let id = package.Id().ok()?;
        let version = id.Version().ok()?;
        let path = package
            .InstalledPath()
            .ok()
            .map(|path| PathBuf::from(path.to_string_lossy()))
            .map(|path| path.canonicalize().unwrap_or(path));
        Some(GamePackage {
            full_name: id.FullName().ok()?.to_string_lossy(),
            version: PackageVersion(
                version.Major,
                version.Minor,
                version.Build,
                version.Revision,
            ),
            path,
            from_store: package.SignatureKind().ok() == Some(PackageSignatureKind::Store),
            development_mode: package.IsDevelopmentMode().unwrap_or(false),
        })
    }

    /// The edition's packages registered for this user.
    pub fn registered(edition: Edition) -> Result<Vec<GamePackage>> {
        let manager = PackageManager::new().map_err(winrt)?;
        let packages = manager
            .FindPackagesByUserSecurityIdPackageFamilyName(
                &HSTRING::new(),
                &HSTRING::from(edition.family()),
            )
            .map_err(winrt)?;
        Ok(packages
            .into_iter()
            .filter_map(|package| to_game_package(&package))
            .collect())
    }

    /// Every package of the edition on the PC, staged ones included. Admin only.
    pub fn all_users(edition: Edition) -> Result<Vec<GamePackage>> {
        let manager = PackageManager::new().map_err(winrt)?;
        let packages = manager
            .FindPackagesByPackageFamilyName(&HSTRING::from(edition.family()))
            .map_err(winrt)?;
        Ok(packages
            .into_iter()
            .filter_map(|package| to_game_package(&package))
            .collect())
    }

    fn file_uri(path: &Path) -> Result<Uri> {
        let text = plain(path)
            .replace('\\', "/")
            .replace(' ', "%20")
            .replace('#', "%23");
        Uri::CreateUri(&HSTRING::from(format!("file:///{text}"))).map_err(winrt)
    }

    /// Unregisters a package. Packages registered from a folder keep their
    /// files; the game's worlds live in %APPDATA% either way.
    pub fn remove(package: &GamePackage, all_users: bool) -> Result<()> {
        let manager = PackageManager::new().map_err(winrt)?;
        let mut options = if package.development_mode {
            RemovalOptions::PreserveApplicationData
        } else {
            RemovalOptions::None
        };
        if all_users {
            options = RemovalOptions(options.0 | RemovalOptions::RemoveForAllUsers.0);
        }
        manager
            .RemovePackageWithOptionsAsync(&HSTRING::from(&package.full_name), options)
            .map_err(winrt)?
            .join()
            .map_err(winrt)?;
        Ok(())
    }

    pub fn stage(msixvc: &Path) -> Result<()> {
        let manager = PackageManager::new().map_err(winrt)?;
        manager
            .StagePackageAsync(&file_uri(msixvc)?, None)
            .map_err(winrt)?
            .join()
            .map_err(winrt)?;
        Ok(())
    }

    pub fn register_full_name(full_name: &str) -> Result<()> {
        let manager = PackageManager::new().map_err(winrt)?;
        manager
            .RegisterPackageByFullNameAsync(
                &HSTRING::from(full_name),
                None,
                DeploymentOptions::None,
            )
            .map_err(winrt)?
            .join()
            .map_err(winrt)?;
        Ok(())
    }

    /// Every running `Minecraft.Windows.exe`: the package it runs from, or
    /// its path when started from a version folder.
    pub fn running_games() -> Vec<GameProcess> {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::Storage::Packaging::Appx::GetPackageFullName;
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        };
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
            QueryFullProcessImageNameW,
        };

        let mut games = Vec::new();
        // SAFETY: handles are checked and closed; buffers are sized as passed.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return games;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&unit| unit == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case("Minecraft.Windows.exe") {
                    let process =
                        OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, entry.th32ProcessID);
                    let mut game = GameProcess::default();
                    if !process.is_null() {
                        let mut buffer = [0u16; 256];
                        let mut length = buffer.len() as u32;
                        if GetPackageFullName(process, &mut length, buffer.as_mut_ptr()) == 0 {
                            let full = String::from_utf16_lossy(
                                &buffer[..(length as usize).saturating_sub(1)],
                            );
                            game.package = parse_full_name(&full);
                        }
                        let mut path = [0u16; 1024];
                        let mut length = path.len() as u32;
                        if QueryFullProcessImageNameW(
                            process,
                            PROCESS_NAME_WIN32,
                            path.as_mut_ptr(),
                            &mut length,
                        ) != 0
                        {
                            game.path = Some(PathBuf::from(String::from_utf16_lossy(
                                &path[..length as usize],
                            )));
                        }
                        CloseHandle(process);
                    }
                    games.push(game);
                }
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        games
    }

    /// Runs this app again as administrator and waits for it to finish.
    pub fn run_elevated(args: &str) -> Result<u32> {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            GetExitCodeProcess, INFINITE, WaitForSingleObject,
        };
        use windows_sys::Win32::UI::Shell::{
            SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

        let exe: Vec<u16> = std::env::current_exe()?
            .as_os_str()
            .to_string_lossy()
            .encode_utf16()
            .chain([0])
            .collect();
        let verb: Vec<u16> = "runas".encode_utf16().chain([0]).collect();
        let params: Vec<u16> = args.encode_utf16().chain([0]).collect();
        // SAFETY: the struct is zeroed then filled as ShellExecuteExW documents,
        // the strings outlive the call, and the process handle is closed.
        unsafe {
            let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
            info.fMask = SEE_MASK_NOCLOSEPROCESS;
            info.lpVerb = verb.as_ptr();
            info.lpFile = exe.as_ptr();
            info.lpParameters = params.as_ptr();
            info.nShow = SW_HIDE;
            if ShellExecuteExW(&mut info) == 0 || info.hProcess.is_null() {
                return Err(Error::Other(
                    "Installing a version needs administrator permission, and it wasn't given."
                        .into(),
                ));
            }
            WaitForSingleObject(info.hProcess, INFINITE);
            let mut code = 1u32;
            GetExitCodeProcess(info.hProcess, &mut code);
            CloseHandle(info.hProcess);
            Ok(code)
        }
    }
}

#[cfg(windows)]
pub use imp::*;

#[cfg(not(windows))]
mod imp {
    use super::*;
    fn unsupported<T>() -> Result<T> {
        Err(Error::Other(
            "Versions are only available on Windows.".into(),
        ))
    }
    pub fn registered(_: Edition) -> Result<Vec<GamePackage>> {
        Ok(Vec::new())
    }
    pub fn all_users(_: Edition) -> Result<Vec<GamePackage>> {
        Ok(Vec::new())
    }
    pub fn remove(_: &GamePackage, _: bool) -> Result<()> {
        unsupported()
    }
    pub fn stage(_: &Path) -> Result<()> {
        unsupported()
    }
    pub fn register_full_name(_: &str) -> Result<()> {
        unsupported()
    }
    pub fn running_games() -> Vec<GameProcess> {
        Vec::new()
    }
    pub fn run_elevated(_: &str) -> Result<u32> {
        unsupported()
    }
}

#[cfg(not(windows))]
pub use imp::*;

/// `Microsoft.MinecraftUWP_1.26.6501.0_x64__8wekyb3d8bbwe` → release 1.26.6501.0.
pub fn parse_full_name(full_name: &str) -> Option<RunningGame> {
    let mut parts = full_name.split('_');
    let name = parts.next()?;
    let version = PackageVersion::parse(parts.next()?)?;
    let publisher = full_name.rsplit('_').next()?;
    let edition = Edition::from_family(&format!("{name}_{publisher}"))?;
    Some(RunningGame { edition, version })
}

pub fn game_running() -> bool {
    !running_games().is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_package_full_names() {
        assert_eq!(
            parse_full_name("Microsoft.MinecraftUWP_1.26.6501.0_x64__8wekyb3d8bbwe"),
            Some(RunningGame {
                edition: Edition::Release,
                version: PackageVersion(1, 26, 6501, 0)
            })
        );
        assert_eq!(
            parse_full_name("Microsoft.MinecraftWindowsBeta_1.26.7024.0_x64__8wekyb3d8bbwe")
                .map(|game| game.edition),
            Some(Edition::Preview)
        );
        assert_eq!(parse_full_name("Contoso.App_1.0.0.0_x64__abc"), None);
    }
}

/// Reads this PC's real state; run with `cargo test probe -- --ignored --nocapture`.
#[cfg(test)]
#[test]
#[ignore = "reads the real PC"]
fn probe_this_pc() {
    for edition in Edition::ALL {
        println!("{edition:?}: {:?}", registered(edition));
    }
    println!("running: {:?}", running_games());
}
