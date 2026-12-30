use super::{App, Error, Profile, auth};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    pub membership_id: String,
    pub business_name: String,
}

#[derive(Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    membership_id: String,
    email: String,
    role_key: String,
    status: String,

    permissions: Vec<String>,
}

#[derive(Deserialize, Type)]
pub enum BusinessAction {
    Register {
        membership: String,
    },
    Switch,
    Create {
        name: String,
    },
    Claim {
        membership: String,
    },
    Assign {
        business: String,

        email: String,
        role: Role,
    },
    UpdateRole {
        business: String,
        membership: String,
        role: Role,
    },
    SetPermissions {
        business: String,
        role: Role,
        name: String,
        permissions: Vec<String>,
    },
    Rename {
        business: String,
        name: String,
    },
    Revoke {
        business: String,
        membership: String,
    },
}

#[derive(Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    Cashier,
    Inventory,
    Readonly,
}

fn parse(value: &str) -> Result<Uuid, Error> {
    Uuid::parse_str(value).map_err(|_| Error::Invalid)
}

fn scoped(
    session: &crate::Session,
    business: &str,
    permission: &str,
    method: reqwest::Method,
    route: &str,
) -> Result<reqwest::RequestBuilder, Error> {
    let profile = session.profile.as_ref().ok_or(Error::Expired)?;
    let operator = profile.operator.as_deref().ok_or(Error::Expired)?;
    session.access(operator, permission)?;
    if profile.active.as_deref() != Some(business) {
        return Err(Error::Forbidden);
    }
    let saved = session.saved.as_ref().ok_or(Error::Expired)?;
    let grant = saved.grant.as_ref().ok_or(Error::Expired)?;
    Ok(auth::client()?
        .request(
            method,
            format!(
                "{}/api/businesses/{}{}",
                auth::api()?,
                parse(business)?,
                route
            ),
        )
        .header("x-membership-id", operator)
        .header("x-installation-id", saved.device.to_string())
        .header("x-profile-session", &grant.ticket))
}

#[derive(Deserialize, Serialize, Type)]
pub struct RoleInfo {
    key: String,
    name: String,
    permissions: Vec<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn business_roles(state: State<'_, App>, scope: String) -> Result<Vec<RoleInfo>, Error> {
    let mut session = state.lock().await;
    let req = scoped(
        &session,
        &scope,
        "members.read",
        reqwest::Method::GET,
        "/roles",
    )?;
    let token = session
        .saved
        .as_mut()
        .ok_or(Error::Expired)?
        .bearer()
        .await?;
    auth::response(req.bearer_auth(token))
        .await?
        .json()
        .await
        .map_err(|_| Error::Invalid)
}

#[tauri::command]
#[specta::specta]
pub async fn members(state: State<'_, App>, scope: String) -> Result<Vec<Member>, Error> {
    let mut session = state.lock().await;
    let req = scoped(
        &session,
        &scope,
        "members.read",
        reqwest::Method::GET,
        "/members",
    )?;
    let token = session
        .saved
        .as_mut()
        .ok_or(Error::Expired)?
        .bearer()
        .await?;
    auth::response(req.bearer_auth(token))
        .await?
        .json()
        .await
        .map_err(|_| Error::Invalid)
}

#[tauri::command]
#[specta::specta]
pub async fn business_action(
    state: State<'_, App>,
    action: BusinessAction,
) -> Result<Profile, Error> {
    use reqwest::Method;
    use serde_json::json;
    let mut session = state.lock().await;
    let profile = session.profile.as_ref().ok_or(Error::Expired)?;
    let saved = session.saved.as_ref().ok_or(Error::Expired)?;
    let base = format!("{}/api", auth::api()?);
    let client = auth::client()?;
    let request = match action {
        BusinessAction::Switch => return switch(&mut session).await,
        BusinessAction::Create { name } => client
            .post(format!("{base}/businesses"))
            .json(&json!({"name":name.trim()})),
        BusinessAction::Claim { membership } => {
            if !profile
                .invitations
                .iter()
                .any(|i| i.membership_id == membership)
            {
                return Err(Error::Forbidden);
            }
            client
                .post(format!("{base}/invitations/{}/accept", parse(&membership)?))
                .json(&json!({}))
        }
        BusinessAction::Register { membership } => {
            let business = profile
                .businesses
                .iter()
                .find(|b| b.membership_id == membership)
                .ok_or(Error::Forbidden)?;
            let id = parse(&business.business_id)?;
            client.post(format!("{base}/businesses/{id}/installations")).json(&json!({"installationId":saved.device,"label":"Gema Business","platform":std::env::consts::OS}))
        }
        BusinessAction::Assign {
            business,
            email,
            role,
        } => scoped(
            &session,
            &business,
            "members.write",
            Method::POST,
            "/invitations",
        )?
        .json(&json!({"email":email.trim(),"role":role})),
        BusinessAction::Revoke {
            business,
            membership,
        } => scoped(
            &session,
            &business,
            "members.write",
            Method::DELETE,
            &format!("/members/{}", parse(&membership)?),
        )?,
        BusinessAction::UpdateRole {
            business,
            membership,
            role,
        } => scoped(
            &session,
            &business,
            "roles.write",
            Method::PATCH,
            &format!("/members/{}", parse(&membership)?),
        )?
        .json(&json!({"role":role})),
        BusinessAction::SetPermissions {
            business,
            role,
            name,
            permissions,
        } => {
            let key = serde_json::to_value(role).map_err(|_| Error::Invalid)?;
            let key = key.as_str().ok_or(Error::Invalid)?;
            scoped(
                &session,
                &business,
                "roles.write",
                Method::PUT,
                &format!("/roles/{key}"),
            )?
            .json(&json!({"name":name.trim(),"permissions":permissions}))
        }
        BusinessAction::Rename { business, name } => {
            scoped(&session, &business, "business.write", Method::PATCH, "")?
                .json(&json!({"name":name.trim()}))
        }
    };
    let token = session
        .saved
        .as_mut()
        .ok_or(Error::Expired)?
        .bearer()
        .await?;
    auth::response(request.bearer_auth(token)).await?;
    switch(&mut session).await
}

async fn switch(session: &mut crate::Session) -> Result<Profile, Error> {
    let saved = session.saved.take().ok_or(Error::Expired)?;
    session.clear().await;
    session.refresh(saved).await
}

#[test]
fn roles_cannot_assign_ownership() {
    assert!(serde_json::from_str::<Role>(r#""owner""#).is_err());
    assert!(serde_json::from_str::<Role>(r#""readonly""#).is_ok());
}
