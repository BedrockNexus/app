//! The install step that needs administrator rights, run as a second copy of
//! this app (`--versions-job <file>`):
//!
//! 1. Keep a copy of a Store-installed version first, since step 2 removes it.
//! 2. Remove the edition's registered package; Windows can't stage another
//!    version of the game beside it. Worlds live in %APPDATA% and stay.
//! 3. Stage Microsoft's package into C:\XboxGames.
//! 4. Copy the unlocked game exe out. It's encrypted on disk and only reads
//!    back in the clear from inside the game's own package, using this PC's
//!    license, so a tiny copy runs there (`--copy-file`).
//! 5. Copy the files into the app's versions folder and drop the staged one.
//!
//! Nothing is left registered: the app starts each version from its own
//! folder (see `super::launch`), which only works while no package of the
//! edition is registered. That's also why no Developer Mode is needed.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::versions::catalog::Edition;
use crate::versions::system::{self, GamePackage, plain};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub edition: Edition,
    /// Microsoft's package, already downloaded. None to only keep the Store copy.
    pub msixvc: Option<PathBuf>,
    pub destination: Option<PathBuf>,
    pub versions_dir: PathBuf,
    pub progress: PathBuf,
    pub result: PathBuf,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobResult {
    pub error: Option<String>,
    pub size: u64,
    pub kept_store_copy: Option<KeptCopy>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptCopy {
    pub package_version: String,
    pub path: PathBuf,
    pub size: u64,
}

/// Entry point for `--versions-job <file>`; returns the process exit code.
pub fn run_from_file(path: &Path) -> i32 {
    let job: Job = match std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    {
        Some(job) => job,
        None => return 2,
    };
    let mut result = JobResult::default();
    if let Err(error) = run(&job, &mut result) {
        result.error = Some(error.to_string());
    }
    let ok = result.error.is_none();
    let _ = std::fs::write(&job.result, serde_json::to_vec(&result).unwrap_or_default());
    if ok { 0 } else { 1 }
}

/// Entry point for `--copy-file <from> <to> <done>`, run inside the game's package.
pub fn copy_file(from: &Path, to: &Path, done: &Path) -> i32 {
    let outcome = std::fs::copy(from, to);
    let _ = std::fs::write(
        done,
        match &outcome {
            Ok(_) => "ok".to_string(),
            Err(error) => error.to_string(),
        },
    );
    if outcome.is_ok() { 0 } else { 1 }
}

fn step(job: &Job, text: &str) {
    let _ = std::fs::write(&job.progress, text);
}

fn run(job: &Job, result: &mut JobResult) -> Result<()> {
    let family_packages = system::all_users(job.edition)?;

    // 1. Keep the Store copy.
    if let Some(store) = family_packages.iter().find(|package| package.from_store) {
        let folder = job.versions_dir.join(store.version.id(job.edition));
        if !folder.join("AppxManifest.xml").is_file() {
            step(job, "Keeping a copy of your Microsoft Store version");
            let size = copy_out(job.edition, store, &folder)?;
            result.kept_store_copy = Some(KeptCopy {
                package_version: store.version.to_string(),
                path: folder.clone(),
                size,
            });
        }
    }

    // 2. Make room.
    step(job, "Making room for the new version");
    for package in &family_packages {
        system::remove(package, !package.development_mode)?;
    }

    if let (Some(msixvc), Some(destination)) = (&job.msixvc, &job.destination) {
        // 3. Stage.
        step(job, "Unpacking (this takes a few minutes)");
        system::stage(msixvc)?;
        let staged = system::all_users(job.edition)?
            .into_iter()
            .next()
            .ok_or_else(|| Error::Other("Windows didn't unpack the game.".into()))?;

        // 4 and 5.
        step(job, "Unlocking with your license");
        let copied = copy_out(job.edition, &staged, destination);
        let _ = system::remove(&staged, true);
        result.size = copied?;
    }
    Ok(())
}

/// Copies a package's files to `folder`, with the game exe unlocked.
fn copy_out(edition: Edition, package: &GamePackage, folder: &Path) -> Result<u64> {
    let source = package
        .path
        .clone()
        .ok_or_else(|| Error::Other("Windows didn't say where the game is.".into()))?;
    let exe = source.join("Minecraft.Windows.exe");
    if !exe.is_file() {
        return Err(Error::Other("The game's files are incomplete.".into()));
    }
    if folder.exists() {
        std::fs::remove_dir_all(folder)?;
    }
    std::fs::create_dir_all(folder)?;
    let result = (|| {
        let unlocked = folder.join("Minecraft.Windows.exe");
        if unlock(edition, &exe, &unlocked).is_err() {
            // A staged package may need registering before it can run.
            system::register_full_name(&package.full_name)?;
            unlock(edition, &exe, &unlocked)?;
        }
        copy_dir(&source, folder, &exe)?;
        dir_size(folder)
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(folder);
    }
    result
}

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// Copies the game exe from inside its package, where it reads unencrypted.
fn unlock(edition: Edition, exe: &Path, to: &Path) -> Result<()> {
    let done = to.with_extension("done");
    let _ = std::fs::remove_file(&done);
    let _ = std::fs::remove_file(to);
    let helper = plain(&std::env::current_exe()?);
    let args = format!(
        "--copy-file \"{}\" \"{}\" \"{}\"",
        plain(exe),
        plain(to),
        plain(&done)
    );
    let command = format!(
        "Invoke-CommandInDesktopPackage -PackageFamilyName {} -AppId Game -Command {} -Args {}",
        ps_quote(edition.family()),
        ps_quote(&helper),
        ps_quote(&args)
    );
    let mut process = std::process::Command::new("powershell.exe");
    process.args(["-NoProfile", "-NonInteractive", "-Command", &command]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = process.output()?;

    let started = Instant::now();
    while !done.exists() && started.elapsed() < Duration::from_secs(60) {
        std::thread::sleep(Duration::from_millis(200));
    }
    let outcome = std::fs::read_to_string(&done).unwrap_or_default();
    let _ = std::fs::remove_file(&done);
    let mut header = [0u8; 2];
    let readable = std::fs::File::open(to)
        .and_then(|mut file| std::io::Read::read_exact(&mut file, &mut header))
        .is_ok();
    if outcome == "ok" && readable && &header == b"MZ" {
        return Ok(());
    }
    let _ = std::fs::remove_file(to);
    let detail = if outcome.is_empty() {
        String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(300)
            .collect()
    } else {
        outcome
    };
    Err(Error::Other(format!(
        "Windows didn't unlock the game. Check that this PC's Microsoft account owns Minecraft. ({detail})"
    )))
}

fn copy_dir(from: &Path, to: &Path, skip: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let path = entry.path();
        if path == skip {
            continue;
        }
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_dir(&path, &target, skip)?;
        } else if kind.is_file() {
            std::fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

pub fn dir_size(path: &Path) -> Result<u64> {
    let mut total = 0;
    for entry in std::fs::read_dir(path)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            total += dir_size(&entry.path())?;
        } else if kind.is_file() {
            total += entry.metadata()?.len();
        }
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_for_powershell() {
        assert_eq!(ps_quote(r"C:\it's"), r"'C:\it''s'");
    }
}
