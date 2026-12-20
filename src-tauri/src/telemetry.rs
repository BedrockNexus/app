//! Crash and error reporting to Sentry (the bedrocknexus-app project).
//!
//! The DSN is read at compile time, like the BEDROCKNEXUS_* origins: release
//! builds get it from CI, and a build without it sends nothing.
//!
//! Reports carry nothing that names the person (see the Hub privacy policy):
//! not the computer's name, and not their Windows user name, which is in the
//! path of everything under their user folder, the app included.

use sentry::ClientOptions;
use sentry::protocol::{DebugImage, Event, Stacktrace};

/// Starts the Sentry client. Call first in `main`, before Tauri starts its
/// runtime and threads, and keep the guard alive until exit: dropping it
/// flushes events that haven't been sent yet.
pub fn init() -> Option<sentry::ClientInitGuard> {
    let dsn = option_env!("SENTRY_DSN").filter(|dsn| !dsn.is_empty())?;
    Some(sentry::init(options().dsn(dsn)))
}

fn options() -> ClientOptions {
    let environment = if cfg!(debug_assertions) {
        "development"
    } else {
        "production"
    };
    ClientOptions::new()
        // bedrocknexus-app@<version>, the same release as the web side.
        .maybe_release(sentry::release_name!())
        .environment(environment)
        // Left unset, Sentry fills in the computer's name.
        .server_name("app")
        .before_send(|event| Some(without_user_name(event)))
        // Every trace in development, 10% in production.
        .traces_sample_rate(if cfg!(debug_assertions) { 1.0 } else { 0.1 })
}

/// Takes the Windows user name out of every path in a report.
fn without_user_name(mut event: Event<'static>) -> Event<'static> {
    clean(&mut event.message);
    if let Some(entry) = &mut event.logentry {
        entry.message = redact_user_folder(&entry.message);
    }
    for exception in &mut event.exception.values {
        clean(&mut exception.value);
        clean_frames(&mut exception.stacktrace);
        clean_frames(&mut exception.raw_stacktrace);
    }
    clean_frames(&mut event.stacktrace);
    for thread in &mut event.threads.values {
        clean_frames(&mut thread.stacktrace);
        clean_frames(&mut thread.raw_stacktrace);
    }
    for image in &mut event.debug_meta.to_mut().images {
        if let DebugImage::Symbolic(image) = image {
            image.name = redact_user_folder(&image.name);
            clean(&mut image.debug_file);
        }
    }
    event
}

fn clean(text: &mut Option<String>) {
    if let Some(text) = text {
        *text = redact_user_folder(text);
    }
}

fn clean_frames(stacktrace: &mut Option<Stacktrace>) {
    for frame in stacktrace.iter_mut().flat_map(|trace| &mut trace.frames) {
        clean(&mut frame.filename);
        clean(&mut frame.abs_path);
        clean(&mut frame.package);
    }
}

/// `C:\Users\Steve\AppData` becomes `C:\Users\[user]\AppData`, for either
/// slash, doubled (escaped) slashes and any number of paths in the text.
fn redact_user_folder(text: &str) -> String {
    const FOLDER: &str = "users";
    let is_slash = |c: char| c == '\\' || c == '/';
    // ASCII lowercasing keeps every byte offset the same as in `text`.
    let lower = text.to_ascii_lowercase();
    let mut clean = String::with_capacity(text.len());
    let mut done = 0;
    while let Some(found) = lower[done..].find(FOLDER) {
        let folder_end = done + found + FOLDER.len();
        let after = &text[folder_end..];
        let name = after.trim_start_matches(is_slash);
        let is_folder = text[..done + found].ends_with(is_slash) && name.len() < after.len();
        if !is_folder {
            clean.push_str(&text[done..folder_end]);
            done = folder_end;
            continue;
        }
        let name_start = text.len() - name.len();
        // A name can hold spaces, so only characters Windows forbids end it.
        let name_len = name
            .find(|c: char| is_slash(c) || "\"<>|:*?\r\n".contains(c))
            .unwrap_or(name.len());
        clean.push_str(&text[done..name_start]);
        if name_len > 0 {
            clean.push_str("[user]");
        }
        done = name_start + name_len;
    }
    clean.push_str(&text[done..]);
    clean
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use sentry::{Envelope, Hub, Level, Transport};

    use super::*;

    #[test]
    fn redacts_the_user_folder() {
        let cases = [
            (
                r"C:\Users\Steve Smith\AppData\Local\app.exe",
                r"C:\Users\[user]\AppData\Local\app.exe",
            ),
            (
                r"c:/users/steve/a and D:\USERS\alex\b",
                r"c:/users/[user]/a and D:\USERS\[user]\b",
            ),
            (r#""C:\\Users\\Zoë\\a""#, r#""C:\\Users\\[user]\\a""#),
            (r"C:\Users\steve", r"C:\Users\[user]"),
            (
                r"C:\Windows\System32\ntdll.dll",
                r"C:\Windows\System32\ntdll.dll",
            ),
            ("2 users online", "2 users online"),
            (r"C:\Users\", r"C:\Users\"),
        ];
        for (text, expected) in cases {
            assert_eq!(redact_user_folder(text), expected);
        }
    }

    #[derive(Default)]
    struct Sent(Mutex<Vec<u8>>);

    impl Transport for Sent {
        fn send_envelope(&self, envelope: Envelope) {
            envelope.to_writer(&mut *self.0.lock().unwrap()).unwrap();
        }
    }

    /// A whole report, as it leaves the computer, with Sentry's own
    /// integrations filling in the computer's name and the loaded files.
    #[test]
    fn reports_do_not_name_the_person() {
        let sent = Arc::new(Sent::default());
        let transport = sent.clone();
        let client = sentry::Client::from(sentry::apply_defaults(
            options()
                .dsn("https://key@example.invalid/1")
                .transport(move |_: &ClientOptions| transport.clone() as Arc<dyn Transport>),
        ));
        let hub = Hub::new(Some(Arc::new(client)), Arc::new(Default::default()));
        Hub::run(Arc::new(hub), || {
            sentry::capture_event(Event {
                message: Some(r"could not open C:\Users\steve\file".into()),
                level: Level::Fatal,
                stacktrace: sentry::integrations::backtrace::current_stacktrace(),
                ..Default::default()
            });
        });

        let report = String::from_utf8(sent.0.lock().unwrap().clone()).unwrap();
        assert!(report.contains("[user]"), "{report}");
        assert!(report.contains("debug_meta"), "{report}");
        assert!(report.contains(r#""server_name":"app""#), "{report}");
        assert!(!report.contains("steve"));
        // This computer's own user name, from the paths of the loaded files.
        if let Ok(name) = std::env::var("USERNAME") {
            let folder = format!(r"users\\{name}\\").to_lowercase();
            assert!(!report.to_lowercase().contains(&folder), "user folder");
        }
    }
}
