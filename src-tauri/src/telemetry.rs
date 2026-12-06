//! Crash and error reporting to Sentry (the bedrocknexus-app project).
//!
//! The DSN is read at compile time, like the BEDROCKNEXUS_* origins: release
//! builds get it from CI, and a build without it sends nothing.

/// Starts the Sentry client. Call first in `main`, before Tauri starts its
/// runtime and threads, and keep the guard alive until exit: dropping it
/// flushes events that haven't been sent yet.
pub fn init() -> Option<sentry::ClientInitGuard> {
    let dsn = option_env!("SENTRY_DSN").filter(|dsn| !dsn.is_empty())?;
    let environment = if cfg!(debug_assertions) {
        "development"
    } else {
        "production"
    };
    Some(sentry::init(
        sentry::ClientOptions::new()
            .dsn(dsn)
            // bedrocknexus-app@<version>, the same release as the web side.
            .maybe_release(sentry::release_name!())
            .environment(environment)
            // Every trace in development, 10% in production.
            .traces_sample_rate(if cfg!(debug_assertions) { 1.0 } else { 0.1 }),
    ))
}
