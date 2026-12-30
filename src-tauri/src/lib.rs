mod auth;
mod memberships;
#[cfg(target_os = "android")]
mod mobile;
mod pin;
use auth::{activate, login, logout, resume};
use memberships::{business_action, business_roles, members};
mod categories;
mod sync;
use categories::{Change, Filter, Page};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;
use tauri_specta::{Builder, Event, collect_commands, collect_events};

#[derive(Debug, thiserror::Error, Serialize, Type)]
#[error("{self:?}")]
pub enum Error {
    Invalid,
    Forbidden,
    Expired,
    Storage,
    Network,
    Pin,
    Locked,
    Configuration,
}
impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}
impl From<powersync::error::PowerSyncError> for Error {
    fn from(_: powersync::error::PowerSyncError) -> Self {
        Self::Storage
    }
}

#[derive(Clone, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Business {
    membership_id: String,
    business_id: String,
    business_name: String,
    role_key: String,
    permissions: Vec<String>,
    needs_pin: bool,
    version: i32,
    status: String,
    license: String,
    plan: String,
}
impl Business {
    fn permits(&self, key: &str) -> bool {
        self.role_key == "owner" || self.permissions.iter().any(|p| p == "*" || p == key)
    }
}

#[derive(Clone, Serialize, Type, Event)]
pub struct Changed {
    business: String,
    connected: bool,
    blocked: bool,
    expired: bool,
}

#[derive(Clone, Serialize, Type)]
pub struct Profile {
    invitations: Vec<memberships::Invitation>,
    email: String,
    businesses: Vec<Business>,
    operator: Option<String>,
    active: Option<String>,
}

#[derive(Default)]
struct Session {
    saved: Option<auth::Saved>,
    revoked: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    watcher: Option<tokio::task::JoinHandle<()>>,
    profile: Option<Profile>,
    db: Option<powersync::PowerSyncDatabase>,
}
type App = tokio::sync::Mutex<Session>;

impl Session {
    fn access(&self, scope: &str, key: &str) -> Result<&powersync::PowerSyncDatabase, Error> {
        if self
            .revoked
            .as_ref()
            .is_some_and(|flag| flag.load(std::sync::atomic::Ordering::Acquire))
            || !self.saved.as_ref().is_some_and(|s| {
                s.grant.as_ref().is_some_and(|g| {
                    chrono::Utc::now().timestamp() < g.until
                        && auth::valid(s.verified.min(g.verified), chrono::Utc::now().timestamp())
                })
            })
        {
            return Err(Error::Expired);
        }
        let profile = self.profile.as_ref().ok_or(Error::Expired)?;
        if profile.operator.as_deref() != Some(scope)
            || !profile.businesses.iter().any(|b| {
                profile.operator.as_ref() == Some(&b.membership_id)
                    && profile.active.as_ref() == Some(&b.business_id)
                    && b.permits(key)
            })
        {
            return Err(Error::Forbidden);
        }
        self.db.as_ref().ok_or(Error::Expired)
    }
}

#[tauri::command]
#[specta::specta]
async fn categories(state: State<'_, App>, scope: String, filter: Filter) -> Result<Page, Error> {
    let session = state.lock().await;
    let db = session.access(&scope, "categories.read")?;
    let mut reader = db.reader().await?;
    let tx = reader.transaction()?;
    let tenant = session
        .profile
        .as_ref()
        .and_then(|p| p.active.as_deref())
        .ok_or(Error::Expired)?;
    let page = categories::list(&tx, tenant, filter)?;
    tx.commit()?;
    Ok(page)
}
#[tauri::command]
#[specta::specta]
async fn mutate(state: State<'_, App>, scope: String, change: Change) -> Result<(), Error> {
    let session = state.lock().await;
    let db = session.access(&scope, "categories.write")?;
    let mut writer = db.writer().await?;
    let tenant = session
        .profile
        .as_ref()
        .and_then(|p| p.active.as_deref())
        .ok_or(Error::Expired)?;
    categories::apply(&mut writer, tenant, change)
}

#[tauri::command]
#[specta::specta]
async fn sync_status(state: State<'_, App>, scope: String) -> Result<Changed, Error> {
    let session = state.lock().await;
    let db = session.access(&scope, "categories.read")?;
    let business = session
        .profile
        .as_ref()
        .and_then(|p| p.active.clone())
        .ok_or(Error::Expired)?;
    let current = db.status();
    Ok(Changed {
        business,
        connected: current.is_connected(),
        blocked: current.upload_error().is_some(),
        expired: false,
    })
}

fn bindings() -> Builder<tauri::Wry> {
    Builder::new()
        .commands(collect_commands![
            login,
            resume,
            activate,
            logout,
            business_action,
            members,
            business_roles,
            sync_status,
            categories,
            mutate
        ])
        .events(collect_events![Changed])
}
#[test]
fn export_bindings() {
    bindings()
        .export(
            specta_typescript::Typescript::default(),
            "../src/bindings.ts",
        )
        .expect("exportar IPC");
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = bindings();
    let runtime = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let runtime = runtime.plugin(mobile::plugin());
    #[cfg(not(target_os = "android"))]
    let runtime = runtime.plugin(tauri_plugin_opener::init());
    runtime
        .manage(App::default())
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            builder.mount_events(app);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("inicializar Gema Business");
}

#[cfg(test)]
mod access_tests {
    use super::*;
    #[test]
    fn session_contract() {
        let identity:crate::auth::Identity=serde_json::from_value(serde_json::json!({
        "account":{"id":"a","email":"store@example.test"},"invitations":[],
        "businesses":[{"membershipId":"m","businessId":"b","businessName":"Tienda","roleKey":"readonly","permissions":["categories.read"],"status":"active","license":"trial","plan":"free","needsPin":true,"version":1}]
        })).expect("session");
        assert!(identity.businesses[0].permits("categories.read"));
        assert!(!identity.businesses[0].permits("categories.write"));
    }
    #[test]
    fn profiles_do_not_inherit_each_others_permissions() {
        let owner = Business {
            membership_id: "a".into(),
            business_id: "shop".into(),
            business_name: "A".into(),
            role_key: "owner".into(),
            permissions: vec![],
            needs_pin: false,
            version: 1,
            status: "active".into(),
            license: "active".into(),
            plan: "free".into(),
        };
        let employee = Business {
            membership_id: "b".into(),
            role_key: "readonly".into(),
            permissions: vec!["categories.read".into()],
            ..owner.clone()
        };
        assert!(owner.permits("categories.write"));
        assert!(employee.permits("categories.read"));
        assert!(!employee.permits("categories.write"));
        let session = Session::default();
        assert!(matches!(
            session.access("a", "categories.read"),
            Err(Error::Expired)
        ));
    }
}
