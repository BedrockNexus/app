//! Signing in to BedrockNexus and calling the signed-in API.
//!
//! The app signs in with a code the user approves on bedrocknexus.com/device
//! (OAuth device authorization). The session token it gets back is kept in
//! Windows Credential Manager and never reaches the web view. For each API
//! call the app trades it for a short-lived Convex token at the Hub and sends
//! that to `/v1/me`.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::error::{Error, Result};
use crate::install::API_ORIGIN;

/// The Hub, where sign-in codes are approved and tokens are issued.
pub const SITE_ORIGIN: &str = match option_env!("BEDROCKNEXUS_SITE_URL") {
    Some(url) => url,
    None => "https://bedrocknexus.com",
};

const CLIENT_ID: &str = "bedrocknexus-app";
const KEYRING_SERVICE: &str = "com.bedrocknexus.app";
const KEYRING_USER: &str = "session";
const DEVICE_GRANT: &str = "urn:ietf:params:oauth:grant-type:device_code";
/// Refresh the Convex token this long before it expires.
const TOKEN_MARGIN_SECS: u64 = 60;

#[derive(Default)]
pub struct AccountState {
    /// The cached Convex token and when it expires (unix seconds).
    convex_token: Mutex<Option<(String, u64)>>,
    /// Bumped to cancel a sign-in that is still polling.
    sign_in_generation: AtomicU64,
}

fn http() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("BedrockNexus-App/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(30))
        .build()?)
}

fn keyring_entry() -> Result<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|error| Error::Other(format!("Credential Manager: {error}")))
}

fn stored_session() -> Option<String> {
    keyring_entry().ok()?.get_password().ok()
}

fn store_session(token: &str) -> Result<()> {
    keyring_entry()?
        .set_password(token)
        .map_err(|error| Error::Other(format!("Credential Manager: {error}")))
}

fn forget_session(state: &AccountState) {
    if let Ok(entry) = keyring_entry() {
        let _ = entry.delete_credential();
    }
    if let Ok(mut token) = state.convex_token.lock() {
        *token = None;
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
}

/// The `exp` claim of a JWT, without checking the signature (Convex does that).
fn jwt_expiry(token: &str) -> Option<u64> {
    let payload = token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .ok()?;
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()?
        .get("exp")?
        .as_u64()
}

enum TokenError {
    /// The session was revoked or expired: sign in again.
    SignedOut,
    Other(Error),
}

impl From<Error> for TokenError {
    fn from(error: Error) -> Self {
        TokenError::Other(error)
    }
}

impl From<reqwest::Error> for TokenError {
    fn from(error: reqwest::Error) -> Self {
        TokenError::Other(error.into())
    }
}

/// A Convex token for the stored session, cached until shortly before it expires.
async fn convex_token(
    state: &AccountState,
    refresh: bool,
) -> std::result::Result<String, TokenError> {
    if !refresh
        && let Some((token, expires)) = state
            .convex_token
            .lock()
            .ok()
            .and_then(|cached| cached.clone())
            && expires > now_secs() + TOKEN_MARGIN_SECS {
                return Ok(token);
            }
    let session = stored_session().ok_or(TokenError::SignedOut)?;
    let response = http()?
        .get(format!("{SITE_ORIGIN}/api/auth/convex/token"))
        .bearer_auth(&session)
        .send()
        .await?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err(TokenError::SignedOut);
    }
    #[derive(Deserialize)]
    struct TokenBody {
        token: Option<String>,
    }
    let body: TokenBody = response.error_for_status()?.json().await?;
    let token = body.token.ok_or(TokenError::SignedOut)?;
    let expires = jwt_expiry(&token).unwrap_or_else(|| now_secs() + 5 * 60);
    if let Ok(mut cached) = state.convex_token.lock() {
        *cached = Some((token.clone(), expires));
    }
    Ok(token)
}

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub status: u16,
    pub body: serde_json::Value,
}

fn signed_out() -> MeResponse {
    MeResponse {
        status: 401,
        body: serde_json::json!({
            "error": { "code": "UNAUTHENTICATED", "message": "Sign in to BedrockNexus." }
        }),
    }
}

/// Calls a `/v1/me` route as the signed-in user. Status 401 means signed out.
pub async fn me_request(
    app: &AppHandle,
    method: &str,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<MeResponse> {
    if !(path == "/v1/me" || path.starts_with("/v1/me/") || path.starts_with("/v1/me?"))
        || path.contains("..")
    {
        return Err(Error::Other(
            "Only /v1/me routes can be called signed in.".into(),
        ));
    }
    let method = match method {
        "GET" => reqwest::Method::GET,
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        "POST" => reqwest::Method::POST,
        _ => return Err(Error::Other(format!("Unsupported method {method}"))),
    };
    let state = app.state::<AccountState>();
    let client = http()?;

    for attempt in 0..2 {
        let token = match convex_token(&state, attempt > 0).await {
            Ok(token) => token,
            Err(TokenError::SignedOut) => {
                forget_session(&state);
                let _ = app.emit("account-changed", ());
                return Ok(signed_out());
            }
            Err(TokenError::Other(error)) => return Err(error),
        };
        let mut request = client
            .request(method.clone(), format!("{API_ORIGIN}{path}"))
            .bearer_auth(token);
        if let Some(body) = &body {
            request = request.json(body);
        }
        let response = request.send().await?;
        let status = response.status().as_u16();
        // A Convex token can be refused early (clock skew); refresh once.
        if status == 401 && attempt == 0 {
            continue;
        }
        let body = response.json().await.unwrap_or(serde_json::Value::Null);
        return Ok(MeResponse { status, body });
    }
    Ok(signed_out())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignInStart {
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SignInEvent {
    status: &'static str,
    message: Option<String>,
}

fn emit_sign_in(app: &AppHandle, status: &'static str, message: Option<String>) {
    let _ = app.emit("sign-in", SignInEvent { status, message });
}

fn format_code(code: &str) -> String {
    if code.len() == 8 {
        format!("{}-{}", &code[..4], &code[4..])
    } else {
        code.to_string()
    }
}

/// Starts a device sign-in: returns the code to show, opens the browser, and
/// polls in the background. Progress arrives as `sign-in` events.
pub async fn sign_in_start(app: AppHandle) -> Result<SignInStart> {
    #[derive(Deserialize)]
    struct CodeBody {
        device_code: String,
        user_code: String,
        verification_uri: String,
        verification_uri_complete: String,
        expires_in: u64,
        interval: u64,
    }
    let response = http()?
        .post(format!("{SITE_ORIGIN}/api/auth/device/code"))
        .header("Origin", SITE_ORIGIN)
        .json(&serde_json::json!({ "client_id": CLIENT_ID }))
        .send()
        .await?
        .error_for_status()?;
    let code: CodeBody = response.json().await?;

    let state = app.state::<AccountState>();
    let generation = state.sign_in_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = app
        .opener()
        .open_url(&code.verification_uri_complete, None::<&str>);

    let poller = app.clone();
    let device_code = code.device_code.clone();
    let mut interval = code.interval.max(5);
    let deadline = now_secs() + code.expires_in;
    tauri::async_runtime::spawn(async move {
        let client = match http() {
            Ok(client) => client,
            Err(error) => {
                emit_sign_in(&poller, "error", Some(error.to_string()));
                return;
            }
        };
        loop {
            tokio::time::sleep(Duration::from_secs(interval)).await;
            let current = poller
                .state::<AccountState>()
                .sign_in_generation
                .load(Ordering::SeqCst);
            if current != generation {
                return;
            }
            if now_secs() > deadline {
                emit_sign_in(&poller, "expired", None);
                return;
            }
            let response = client
                .post(format!("{SITE_ORIGIN}/api/auth/device/token"))
                .header("Origin", SITE_ORIGIN)
                .json(&serde_json::json!({
                    "grant_type": DEVICE_GRANT,
                    "device_code": device_code,
                    "client_id": CLIENT_ID,
                }))
                .send()
                .await;
            let Ok(response) = response else {
                // Offline for a moment: keep polling until the code expires.
                continue;
            };
            let ok = response.status().is_success();
            let body: serde_json::Value = response.json().await.unwrap_or_default();
            if ok {
                let Some(token) = body.get("access_token").and_then(|value| value.as_str()) else {
                    emit_sign_in(&poller, "error", Some("The Hub sent no token.".into()));
                    return;
                };
                if let Err(error) = store_session(token) {
                    emit_sign_in(&poller, "error", Some(error.to_string()));
                    return;
                }
                if let Ok(mut cached) = poller.state::<AccountState>().convex_token.lock() {
                    *cached = None;
                }
                emit_sign_in(&poller, "approved", None);
                let _ = poller.emit("account-changed", ());
                return;
            }
            match body.get("error").and_then(|value| value.as_str()) {
                Some("authorization_pending") => {}
                Some("slow_down") => interval += 5,
                Some("access_denied") => {
                    emit_sign_in(&poller, "denied", None);
                    return;
                }
                Some("expired_token") => {
                    emit_sign_in(&poller, "expired", None);
                    return;
                }
                _ => {
                    let message = body
                        .get("error_description")
                        .and_then(|value| value.as_str())
                        .map(str::to_string);
                    emit_sign_in(&poller, "error", message);
                    return;
                }
            }
        }
    });

    Ok(SignInStart {
        user_code: format_code(&code.user_code),
        verification_uri: code.verification_uri,
        verification_uri_complete: code.verification_uri_complete,
        expires_in: code.expires_in,
    })
}

pub fn sign_in_cancel(app: &AppHandle) {
    app.state::<AccountState>()
        .sign_in_generation
        .fetch_add(1, Ordering::SeqCst);
}

/// Ends the session on the Hub (best effort) and forgets it locally.
pub async fn sign_out(app: &AppHandle) -> Result<()> {
    let state = app.state::<AccountState>();
    if let Some(session) = stored_session()
        && let Ok(client) = http() {
            let _ = client
                .post(format!("{SITE_ORIGIN}/api/auth/sign-out"))
                .header("Origin", SITE_ORIGIN)
                .bearer_auth(session)
                .json(&serde_json::json!({}))
                .send()
                .await;
        }
    forget_session(&state);
    let _ = app.emit("account-changed", ());
    Ok(())
}

pub fn has_session() -> bool {
    stored_session().is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_expiry_of_a_jwt() {
        let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(br#"{"sub":"user","exp":1900000000}"#);
        assert_eq!(
            jwt_expiry(&format!("e30.{payload}.sig")),
            Some(1_900_000_000)
        );
        assert_eq!(jwt_expiry("not-a-token"), None);
    }

    #[test]
    fn formats_user_codes() {
        assert_eq!(format_code("ABCD2345"), "ABCD-2345");
        assert_eq!(format_code("ABC"), "ABC");
    }
}
