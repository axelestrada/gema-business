use crate::{
    Business, Error,
    auth::{self, Saved},
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone)]
pub struct Grant {
    pub membership: String,
    pub ticket: String,
    pub verified: i64,
    pub until: i64,
    pub version: i32,
    salt: String,
    digest: [u8; 32],
    failures: u8,
    locked_until: i64,
}

#[derive(Deserialize)]
struct Ticket {
    ticket: String,
    verified: i64,
    until: i64,
}

fn digest(pin: &str, salt: &str) -> Result<[u8; 32], Error> {
    let params = scrypt::Params::new(14, 8, 1, 32).map_err(|_| Error::Configuration)?;
    let mut out = [0; 32];
    scrypt::scrypt(pin.as_bytes(), salt.as_bytes(), &params, &mut out)
        .map_err(|_| Error::Storage)?;
    Ok(out)
}

impl Grant {
    fn verify_offline(&mut self, attempt: &[u8; 32], now: i64) -> Result<(), Error> {
        if now >= self.until || !auth::valid(self.verified, now) {
            return Err(Error::Expired);
        }
        if self.locked_until > now {
            return Err(Error::Locked);
        }
        if !bool::from(self.digest.ct_eq(attempt)) {
            self.failures += 1;
            if self.failures >= 5 {
                self.locked_until = now + 900;
                self.failures = 0;
                return Err(Error::Locked);
            }
            return Err(Error::Pin);
        }
        self.failures = 0;
        Ok(())
    }
}

pub async fn verify(
    saved: &mut Saved,
    profile: &Business,
    pin: String,
    setup: bool,
) -> Result<Grant, Error> {
    if pin.len() != 4 || !pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Error::Invalid);
    }
    let id = Uuid::parse_str(&profile.membership_id)
        .map_err(|_| Error::Invalid)?
        .to_string();
    let tenant = Uuid::parse_str(&profile.business_id).map_err(|_| Error::Invalid)?;
    let previous = saved.grant.as_ref().filter(|g| g.membership == id);
    let now = Utc::now().timestamp();
    if previous.is_some_and(|grant| grant.locked_until > now) {
        return Err(Error::Locked);
    }
    let req = auth::client()?
        .post(format!("{}/api/businesses/{tenant}/profile", auth::api()?))
        .bearer_auth(&saved.token)
        .header("x-installation-id", saved.device.to_string())
        .header("x-membership-id", &id)
        .json(&serde_json::json!({"pin":pin,"setup":setup}));
    match auth::response(req).await {
        Ok(response) => {
            let ticket = response
                .json::<Ticket>()
                .await
                .map_err(|_| Error::Invalid)?;
            let salt = Uuid::new_v4().to_string();
            let hash = digest(&pin, &salt)?;
            saved.grant = Some(Grant {
                membership: id,
                ticket: ticket.ticket,
                verified: ticket.verified,
                until: ticket.until,
                version: profile.version,
                salt,
                digest: hash,
                failures: 0,
                locked_until: 0,
            });
        }
        Err(Error::Network) if !setup && previous.is_some() => {
            let cached = saved.grant.as_mut().ok_or(Error::Expired)?;
            let check = cached.verify_offline(&digest(&pin, &cached.salt)?, now);
            auth::persist(Some(saved))?;
            check?;
        }
        Err(error) => {
            saved.grant = None;
            auth::persist(Some(saved))?;
            return Err(error);
        }
    }
    auth::persist(Some(saved))?;
    saved.grant.clone().ok_or(Error::Expired)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_lock_and_expiration() {
        let mut grant = Grant {
            membership: "a".into(),
            ticket: "t".into(),
            verified: 100,
            until: 28900,
            version: 1,
            salt: "s".into(),
            digest: [1; 32],
            failures: 0,
            locked_until: 0,
        };
        for _ in 0..4 {
            assert!(matches!(
                grant.verify_offline(&[2; 32], 101),
                Err(Error::Pin)
            ))
        }
        assert!(matches!(
            grant.verify_offline(&[2; 32], 101),
            Err(Error::Locked)
        ));
        assert!(matches!(
            grant.verify_offline(&[1; 32], 1000),
            Err(Error::Locked)
        ));
        assert!(grant.verify_offline(&[1; 32], 1001).is_ok());
        assert!(matches!(
            grant.verify_offline(&[1; 32], 28900),
            Err(Error::Expired)
        ));
    }
}
