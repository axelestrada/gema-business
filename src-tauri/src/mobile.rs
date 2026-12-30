use crate::Error;
use serde::Deserialize;
use serde_json::json;
use std::sync::OnceLock;
use tauri::{
    Wry,
    plugin::{Builder, PluginHandle, TauriPlugin},
};

static VAULT: OnceLock<PluginHandle<Wry>> = OnceLock::new();

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("identity")
        .setup(|_, api| {
            let handle =
                api.register_android_plugin("com.gemasuite.gemabusiness", "IdentityPlugin")?;
            VAULT
                .set(handle)
                .map_err(|_| std::io::Error::other("identity"))?;
            Ok(())
        })
        .build()
}

fn handle() -> Result<&'static PluginHandle<Wry>, Error> {
    VAULT.get().ok_or(Error::Configuration)
}

#[derive(Deserialize)]
struct Value {
    value: Option<String>,
}

pub fn read() -> Result<Option<String>, Error> {
    let saved = handle()?
        .run_mobile_plugin::<Value>("read", json!({"scope":crate::auth::api()?}))
        .map_err(|_| Error::Storage)?;
    Ok(saved.value)
}

pub fn write(value: Option<String>) -> Result<(), Error> {
    handle()?
        .run_mobile_plugin::<()>("write", json!({"scope":crate::auth::api()?,"value":value}))
        .map_err(|_| Error::Storage)
}

pub async fn sign_in(client_id: &str) -> Result<String, Error> {
    let token = handle()?
        .run_mobile_plugin_async::<Value>("login", json!({"clientId":client_id}))
        .await
        .map_err(|_| Error::Expired)?;
    token.value.ok_or(Error::Expired)
}
