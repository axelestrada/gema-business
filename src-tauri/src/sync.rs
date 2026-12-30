use crate::Error;
use powersync::{
    ConnectionPool, PowerSyncDatabase,
    env::PowerSyncEnvironment,
    schema::{Column, Index, IndexedColumn, Schema, Table},
};

pub fn open(path: impl AsRef<std::path::Path>) -> Result<PowerSyncDatabase, Error> {
    PowerSyncEnvironment::powersync_auto_extension()?;
    let table = Table::create(
        "categories",
        vec![
            Column::text("business_id"),
            Column::text("name"),
            Column::text("description"),
            Column::integer("is_active"),
            Column::integer("deleted"),
            Column::text("created_at"),
            Column::text("updated_at"),
        ],
        |table| {
            table.options.track_metadata = true;
            table.indexes.push(Index {
                name: "by_name".into(),
                columns: vec![IndexedColumn {
                    name: "name".into(),
                    ascending: true,
                    type_name: "TEXT".into(),
                }],
            })
        },
    );
    let schema = Schema {
        tables: vec![table],
        raw_tables: vec![],
    };
    schema.validate()?;
    let pool = if path.as_ref() == std::path::Path::new(":memory:") {
        ConnectionPool::single_connection(rusqlite::Connection::open_in_memory()?)
    } else {
        ConnectionPool::open(path)?
    };
    let env = PowerSyncEnvironment::custom(
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| Error::Network)?,
        pool,
        PowerSyncEnvironment::tokio(),
    );
    Ok(PowerSyncDatabase::new(env, schema))
}

use crate::{Changed, auth};
use futures_util::StreamExt;
use powersync::{Authenticator, MutationUploader, SyncOptions, error::PowerSyncError};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tauri_specta::Event;

#[derive(Clone)]
struct Connector {
    app: tauri::AppHandle,
    device: uuid::Uuid,
    membership: String,
    ticket: String,
    business: String,
    verified: i64,
    revoked: Arc<AtomicBool>,
}
impl Connector {
    async fn bearer(&self) -> Result<String, Error> {
        use tauri::Manager;
        let state = self.app.state::<crate::App>();
        // El cierre de la base puede estar esperando al uploader.
        let mut session = state.try_lock().map_err(|_| Error::Network)?;
        if !session
            .revoked
            .as_ref()
            .is_some_and(|flag| Arc::ptr_eq(flag, &self.revoked))
        {
            return Err(Error::Network);
        }
        let result = session.saved.as_mut().ok_or(Error::Expired)?.bearer().await;
        if matches!(result, Err(Error::Expired | Error::Forbidden)) {
            self.revoked.store(true, Ordering::Release)
        }
        result
    }
    async fn post(
        &self,
        action: &str,
        body: serde_json::Value,
    ) -> Result<reqwest::Response, Error> {
        if self.revoked.load(Ordering::Acquire)
            || !auth::valid(self.verified, chrono::Utc::now().timestamp())
        {
            return Err(Error::Expired);
        }
        let url = format!(
            "{}/api/businesses/{}/{}",
            auth::api()?,
            self.business,
            action
        );
        let result = auth::response(
            auth::client()?
                .post(url)
                .bearer_auth(self.bearer().await?)
                .header("x-installation-id", self.device.to_string())
                .header("x-membership-id", &self.membership)
                .header("x-profile-session", &self.ticket)
                .json(&body),
        )
        .await;
        if matches!(result, Err(Error::Expired | Error::Forbidden)) {
            self.revoked.store(true, Ordering::Release)
        }
        result
    }
}

#[async_trait::async_trait]
impl Authenticator for Connector {
    async fn resolve_credentials(&self) -> Result<Arc<String>, PowerSyncError> {
        #[derive(serde::Deserialize)]
        struct Credentials {
            token: String,
        }
        let response = self
            .post("replication/token", serde_json::json!({}))
            .await
            .map_err(PowerSyncError::upload_error)?;
        let credentials = response
            .json::<Credentials>()
            .await
            .map_err(|_| PowerSyncError::upload_error(Error::Network))?;
        Ok(Arc::new(credentials.token))
    }
}

struct Uploader {
    db: PowerSyncDatabase,
    remote: Connector,
}

#[async_trait::async_trait]
impl MutationUploader for Uploader {
    async fn upload(&self) -> Result<(), PowerSyncError> {
        let Some(tx) = self.db.next_crud_transaction().await? else {
            return Ok(());
        };
        for entry in &tx.crud {
            let mut data = entry
                .data
                .clone()
                .ok_or_else(|| PowerSyncError::upload_error(Error::Invalid))?;
            if entry.table != "categories" || entry.metadata.is_none() {
                return Err(PowerSyncError::upload_error(Error::Invalid));
            }
            data.remove("business_id");
            // PowerSync codifica el tipo de operación a partir de la vista.
            let body = serde_json::json!({"op":entry.update_type,"mutation":entry.metadata,"id":entry.id,"data":data});
            self.remote
                .post("categories/mutations", body)
                .await
                .map_err(PowerSyncError::upload_error)?;
        }
        tx.complete().await
    }
}

pub async fn connect(
    app: tauri::AppHandle,
    db: &PowerSyncDatabase,
    business: &str,
    device: uuid::Uuid,
    grant: &crate::pin::Grant,
    verified: i64,
    revoked: Arc<AtomicBool>,
) -> Result<tokio::task::JoinHandle<()>, Error> {
    let endpoint = option_env!("GEMA_POWERSYNC_URL")
        .filter(|s| {
            s.starts_with("https://")
                || cfg!(debug_assertions) && s.starts_with("http://127.0.0.1:")
        })
        .ok_or(Error::Configuration)?;
    let remote = Connector {
        business: business.into(),
        app: app.clone(),
        device,
        membership: grant.membership.to_string(),
        ticket: grant.ticket.clone(),
        verified,
        revoked: revoked.clone(),
    };

    let options = SyncOptions::new(
        endpoint,
        remote.clone(),
        Uploader {
            db: db.clone(),
            remote,
        },
    );
    db.connect(options).await;
    let instance = db.clone();
    let business = business.to_owned();
    Ok(tokio::spawn(async move {
        let updates = instance.watch_tables(true, ["categories"]);
        let status = instance.watch_status();
        tokio::pin!(updates, status);
        let remaining = (verified + 28800 - chrono::Utc::now().timestamp())
            .max(0)
            .unsigned_abs();
        let deadline = tokio::time::sleep(std::time::Duration::from_secs(remaining));
        tokio::pin!(deadline);
        loop {
            tokio::select! {
            Some(_)=updates.next()=>{},
            Some(_)=status.next()=>{},
            ()=&mut deadline=>{revoked.store(true,Ordering::Release);}
            }
            let current = instance.status();
            let expired = revoked.load(Ordering::Acquire);
            let event = Changed {
                business: business.clone(),
                connected: current.is_connected(),
                expired,
                blocked: expired || current.upload_error().is_some(),
            };
            if expired {
                use tauri::Manager;
                let state = app.state::<crate::App>();
                let mut session = state.lock().await;
                if session
                    .revoked
                    .as_ref()
                    .is_some_and(|flag| Arc::ptr_eq(flag, &revoked))
                {
                    // No restaurar un permiso cuya revocación llegó por el canal de sincronización.
                    if let Some(mut saved) = session.saved.take() {
                        saved.grant = None;
                        if auth::persist(Some(&saved)).is_err() {
                            let _ = auth::persist(None);
                        }
                    }
                    session.profile = None;
                    session.db = None;
                    instance.disconnect().await;
                    let _ = event.emit(&app);
                }
                break;
            }
            let _ = event.emit(&app);
        }
    }))
}
