use super::{App, Business, Error, Profile, Session};
#[cfg(not(target_os = "android"))]
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::Utc;
use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "android"))]
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
#[cfg(not(target_os = "android"))]
use tauri_plugin_opener::OpenerExt;
#[cfg(not(target_os = "android"))]
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub email: String,
}
#[derive(Serialize, Deserialize)]
pub struct Identity {
    pub account: Account,
    pub businesses: Vec<Business>,
    #[serde(default)]
    invitations: Vec<crate::memberships::Invitation>,
}
#[derive(Deserialize)]
struct Login {
    access_token: String,
    refresh_token: String,
    expires_in: i64,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Saved {
    pub(super) token: String,
    refresh_token: String,
    expires: i64,
    pub(super) device: Uuid,
    pub(super) identity: Identity,
    pub(super) verified: i64,
    pub(super) grant: Option<crate::pin::Grant>,
}

pub(super) fn installation(app: &AppHandle) -> Result<Uuid, Error> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| Error::Storage)?;
    std::fs::create_dir_all(&dir).map_err(|_| Error::Storage)?;
    let path = dir.join("installation.id");
    match std::fs::read_to_string(&path) {
        Ok(value) => Uuid::parse_str(value.trim()).map_err(|_| Error::Storage),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let id = Uuid::new_v4();
            std::fs::write(path, id.to_string()).map_err(|_| Error::Storage)?;
            Ok(id)
        }
        Err(_) => Err(Error::Storage),
    }
}

pub fn api() -> Result<&'static str, Error> {
    option_env!("GEMA_API_URL")
        .filter(|s| {
            s.starts_with("https://")
                || cfg!(debug_assertions) && s.starts_with("http://127.0.0.1:")
        })
        .ok_or(Error::Configuration)
}
pub fn client() -> Result<reqwest::Client, Error> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| Error::Network)
}
pub async fn response(request: reqwest::RequestBuilder) -> Result<reqwest::Response, Error> {
    let response = request.send().await.map_err(|_| Error::Network)?;
    match response.status().as_u16() {
        200..=299 => Ok(response),
        401 => Err(Error::Expired),
        403 => match response
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| v["code"].as_str().map(str::to_owned))
            .as_deref()
        {
            Some("pin_denied") => Err(Error::Pin),
            _ => Err(Error::Forbidden),
        },
        423 | 429 => Err(Error::Locked),
        400..=499 => Err(Error::Invalid),
        _ => Err(Error::Network),
    }
}

#[cfg(windows)]
fn vault(key: &str) -> Result<keyring::Entry, Error> {
    keyring::Entry::new(
        "com.gemasuite.gemabusiness",
        &format!("gema2:{}:{}#{key}", api()?, supabase()?),
    )
    .map_err(|_| Error::Storage)
}

#[cfg(windows)]
fn manifest() -> Result<Option<(Uuid, usize)>, Error> {
    match vault("session")?.get_password() {
        Ok(value) => serde_json::from_str(&value)
            .map(Some)
            .map_err(|_| Error::Storage),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(Error::Storage),
    }
}
#[cfg(windows)]
fn remove_parts(version: Uuid, count: usize) -> Result<(), Error> {
    for index in 0..count {
        match vault(&format!("{version}-{index}"))?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(_) => return Err(Error::Storage),
        }
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn persist(value: Option<&Saved>) -> Result<(), Error> {
    let old = manifest()?;
    let root = vault("session")?;
    if let Some(saved) = value {
        // Credential Manager limita el tamaño de cada entrada. Publicar el índice al final
        // permite conservar la versión anterior si se interrumpe una escritura.
        let bytes = serde_json::to_vec(saved).map_err(|_| Error::Storage)?;
        let version = Uuid::new_v4();
        let chunks = bytes.chunks(2000);
        let count = chunks.len();
        let index = serde_json::to_string(&(version, count)).map_err(|_| Error::Storage)?;
        let written = (|| {
            for (i, part) in chunks.enumerate() {
                vault(&format!("{version}-{i}"))?
                    .set_secret(part)
                    .map_err(|_| Error::Storage)?;
            }
            root.set_password(&index).map_err(|_| Error::Storage)
        })();
        if let Err(error) = written {
            let _ = remove_parts(version, count);
            return Err(error);
        }
    } else if old.is_some() {
        root.delete_credential().map_err(|_| Error::Storage)?;
    }
    if let Some((version, count)) = old {
        remove_parts(version, count)?;
    }
    Ok(())
}
#[cfg(windows)]
fn restore() -> Result<Option<Saved>, Error> {
    let Some((version, count)) = manifest()? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    for i in 0..count {
        bytes.extend(
            vault(&format!("{version}-{i}"))?
                .get_secret()
                .map_err(|_| Error::Storage)?,
        )
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| Error::Storage)
}

#[cfg(not(any(windows, target_os = "android")))]
pub(super) fn persist(value: Option<&Saved>) -> Result<(), Error> {
    if value.is_some() {
        Err(Error::Configuration)
    } else {
        Ok(())
    }
}
#[cfg(not(any(windows, target_os = "android")))]
fn restore() -> Result<Option<Saved>, Error> {
    Ok(None)
}

#[cfg(target_os = "android")]
pub(super) fn persist(value: Option<&Saved>) -> Result<(), Error> {
    let encoded = value
        .map(serde_json::to_string)
        .transpose()
        .map_err(|_| Error::Storage)?;
    crate::mobile::write(encoded)
}
#[cfg(target_os = "android")]
fn restore() -> Result<Option<Saved>, Error> {
    crate::mobile::read()?
        .map(|s| serde_json::from_str(&s).map_err(|_| Error::Storage))
        .transpose()
}

#[cfg(not(target_os = "android"))]
async fn callback(listener: TcpListener, state: &str) -> Result<String, Error> {
    loop {
        let (mut socket, _) = listener.accept().await.map_err(|_| Error::Network)?;
        let mut line = String::new();
        let mut reader = BufReader::new(&mut socket);
        tokio::io::AsyncReadExt::take(&mut reader, 8192)
            .read_line(&mut line)
            .await
            .map_err(|_| Error::Network)?;
        let Some(target) = line
            .strip_prefix("GET ")
            .and_then(|s| s.split_whitespace().next())
            .filter(|s| s.starts_with("/?"))
        else {
            continue;
        };
        let url =
            url::Url::parse(&format!("http://127.0.0.1{target}")).map_err(|_| Error::Invalid)?;
        let param = |name: &str| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.to_string())
        };
        if param("state").as_deref() != Some(state) {
            continue;
        }
        let code = param("code").ok_or(Error::Expired)?;
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nPuedes volver a Gema Business.").await.map_err(|_|Error::Network)?;
        return Ok(code);
    }
}

#[cfg(not(target_os = "android"))]
async fn google(app: &AppHandle) -> Result<Login, Error> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| Error::Network)?;
    let redirect = format!(
        "http://{}/",
        listener.local_addr().map_err(|_| Error::Network)?
    );
    let state = Uuid::new_v4().to_string();
    let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut uri = url::Url::parse(&format!("{}/auth/v1/authorize", supabase()?))
        .map_err(|_| Error::Configuration)?;
    let callback_url = format!("{redirect}?state={state}");
    uri.query_pairs_mut().extend_pairs([
        ("provider", "google"),
        ("redirect_to", &callback_url),
        ("code_challenge", &challenge),
        ("code_challenge_method", "s256"),
    ]);
    app.opener()
        .open_url(uri.as_str(), None::<&str>)
        .map_err(|_| Error::Configuration)?;
    let code = tokio::time::timeout(Duration::from_secs(180), callback(listener, &state))
        .await
        .map_err(|_| Error::Expired)??;
    exchange(
        "pkce",
        serde_json::json!({"auth_code":code,"code_verifier":verifier}),
    )
    .await
}

#[cfg(target_os = "android")]
async fn google(_app: &AppHandle) -> Result<Login, Error> {
    let client_id = option_env!("GEMA_GOOGLE_WEB_CLIENT_ID").ok_or(Error::Configuration)?;
    let id_token = crate::mobile::sign_in(client_id).await?;
    exchange(
        "id_token",
        serde_json::json!({"provider":"google","id_token":id_token}),
    )
    .await
}

fn supabase() -> Result<&'static str, Error> {
    option_env!("GEMA_SUPABASE_URL")
        .filter(|url| {
            url.starts_with("https://")
                || cfg!(debug_assertions) && url.starts_with("http://127.0.0.1:")
        })
        .ok_or(Error::Configuration)
}
fn auth_request(path: &str) -> Result<reqwest::RequestBuilder, Error> {
    Ok(client()?
        .post(format!("{}/auth/v1/{path}", supabase()?))
        .header(
            "apikey",
            option_env!("GEMA_SUPABASE_PUBLISHABLE_KEY").ok_or(Error::Configuration)?,
        ))
}
async fn exchange(kind: &str, body: serde_json::Value) -> Result<Login, Error> {
    response(auth_request(&format!("token?grant_type={kind}"))?.json(&body))
        .await?
        .json()
        .await
        .map_err(|_| Error::Invalid)
}

impl Saved {
    pub(super) async fn bearer(&mut self) -> Result<String, Error> {
        let now = Utc::now().timestamp();
        if self.expires <= now + 60 {
            let login = exchange(
                "refresh_token",
                serde_json::json!({"refresh_token":self.refresh_token}),
            )
            .await
            .map_err(|e| {
                if matches!(e, Error::Invalid) {
                    Error::Expired
                } else {
                    e
                }
            })?;
            self.token = login.access_token;
            self.refresh_token = login.refresh_token;
            self.expires = now + login.expires_in;
            persist(Some(self))?;
        }
        Ok(self.token.clone())
    }
    async fn directory(&mut self) -> Result<Identity, Error> {
        me(&self.bearer().await?).await
    }
}

async fn me(token: &str) -> Result<Identity, Error> {
    let identity: Identity = response(
        client()?
            .get(format!("{}/api/session", api()?))
            .bearer_auth(token),
    )
    .await?
    .json()
    .await
    .map_err(|_| Error::Invalid)?;
    Ok(identity)
}

impl Session {
    pub(super) async fn clear(&mut self) {
        if let Some(revoked) = self.revoked.take() {
            revoked.store(true, std::sync::atomic::Ordering::Release);
        }
        if let Some(task) = self.watcher.take() {
            task.abort();
            let _ = task.await;
        }
        if let Some(db) = self.db.take() {
            db.disconnect().await
        }
        self.profile = None;
        self.saved = None;
    }
    pub(super) async fn refresh(&mut self, mut saved: Saved) -> Result<Profile, Error> {
        let now = Utc::now().timestamp();
        match saved.directory().await {
            Ok(identity) => {
                if identity.account.id != saved.identity.account.id {
                    return Err(Error::Forbidden);
                }
                if saved.grant.as_ref().is_some_and(|g| {
                    !identity.businesses.iter().any(|b| {
                        b.membership_id == g.membership
                            && b.version == g.version
                            && b.status == "active"
                            && b.license != "suspended"
                            && !b.needs_pin
                    })
                }) {
                    saved.grant = None;
                }
                saved.identity = identity;
                saved.verified = now;
            }
            Err(Error::Network) if valid(saved.verified, now) => {}
            Err(error) => {
                if matches!(error, Error::Forbidden | Error::Expired) {
                    persist(None)?
                }
                return Err(error);
            }
        }
        self.install(saved)
    }
    fn install(&mut self, saved: Saved) -> Result<Profile, Error> {
        persist(Some(&saved))?;
        let profile = Profile {
            email: saved.identity.account.email.clone(),
            businesses: saved.identity.businesses.clone(),
            active: None,
            operator: None,
            invitations: saved.identity.invitations.clone(),
        };
        self.profile = Some(profile.clone());
        self.saved = Some(saved);
        Ok(profile)
    }
}
pub fn valid(verified: i64, now: i64) -> bool {
    (0..28800).contains(&now.saturating_sub(verified))
}

#[tauri::command]
#[specta::specta]
pub async fn login(app: AppHandle, state: State<'_, App>) -> Result<Profile, Error> {
    let mut session = state.lock().await;
    if session.profile.is_some() {
        return Err(Error::Forbidden);
    }
    let login = google(&app).await?;
    let token = login.access_token;
    let identity = me(&token).await?;
    session.install(Saved {
        identity,
        token,
        refresh_token: login.refresh_token,
        expires: Utc::now().timestamp() + login.expires_in,
        device: installation(&app)?,
        verified: Utc::now().timestamp(),
        grant: None,
    })
}
#[tauri::command]
#[specta::specta]
pub async fn resume(state: State<'_, App>) -> Result<Option<Profile>, Error> {
    let mut session = state.lock().await;
    if let Some(profile) = &session.profile
        && session
            .saved
            .as_ref()
            .is_some_and(|s| valid(s.verified, Utc::now().timestamp()))
    {
        return Ok(Some(profile.clone()));
    }
    session.clear().await;
    let Some(saved) = restore()? else {
        return Ok(None);
    };
    session.refresh(saved).await.map(Some)
}
#[tauri::command]
#[specta::specta]
pub async fn logout(state: State<'_, App>) -> Result<(), Error> {
    let mut session = state.lock().await;
    let saved = session.saved.take();
    session.clear().await;
    persist(None)?;
    if let Some(saved) = saved
        && let Ok(req) = auth_request("logout?scope=local")
    {
        let _ = req.bearer_auth(saved.token).send().await;
    }
    Ok(())
}
#[tauri::command]
#[specta::specta]
pub async fn activate(
    app: AppHandle,
    state: State<'_, App>,
    membership_id: String,
    pin: String,
    setup: bool,
) -> Result<Profile, Error> {
    let mut session = state.lock().await;
    let saved = session.saved.take().ok_or(Error::Expired)?;
    session.clear().await;
    let mut profile = session.refresh(saved).await?;
    let membership = profile
        .businesses
        .iter()
        .find(|b| b.membership_id == membership_id)
        .ok_or(Error::Forbidden)?;
    if !membership.permits("categories.read") {
        return Err(Error::Forbidden);
    }
    let business = membership.business_id.clone();
    let saved = session.saved.as_mut().ok_or(Error::Expired)?;
    let proof = crate::pin::verify(saved, membership, pin, setup).await?;
    if let Some(current) = profile
        .businesses
        .iter_mut()
        .find(|b| b.membership_id == membership_id)
    {
        current.needs_pin = false;
    }
    if let Some(current) = saved
        .identity
        .businesses
        .iter_mut()
        .find(|b| b.membership_id == membership_id)
    {
        current.needs_pin = false;
    }
    persist(Some(saved))?;
    let account = Uuid::parse_str(&saved.identity.account.id).map_err(|_| Error::Invalid)?;
    let tenant = Uuid::parse_str(&business).map_err(|_| Error::Invalid)?;
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| Error::Storage)?
        .join(account.to_string())
        .join(&proof.membership);
    std::fs::create_dir_all(&dir).map_err(|_| Error::Storage)?;
    let db = crate::sync::open(dir.join(format!("{tenant}.sqlite")))?;
    let revoked = std::sync::Arc::<std::sync::atomic::AtomicBool>::default();
    let watcher = crate::sync::connect(
        app,
        &db,
        &business,
        saved.device,
        &proof,
        saved.verified.min(proof.verified).min(proof.until - 28800),
        std::sync::Arc::clone(&revoked),
    )
    .await?;
    session.revoked = Some(revoked);
    session.watcher = Some(watcher);
    session.db = Some(db);
    profile.active = Some(business);
    profile.operator = Some(membership_id);
    session.profile = Some(profile.clone());
    Ok(profile)
}

#[test]
fn session_bounds() {
    assert!(valid(100, 28899));
    assert!(!valid(100, 28900));
    assert!(!valid(100, 99));
}
