use crate::Error;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use specta::Type;
use uuid::Uuid;

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub data: Vec<Category>,
    pub total_pages: u32,
}

#[derive(Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub page: u32,
    pub page_size: u32,
    pub search: String,
    pub active: Option<bool>,
}

#[derive(Deserialize, Type)]
pub enum Change {
    Create {
        name: String,
        description: Option<String>,
    },
    Edit {
        id: String,
        name: String,
        description: Option<String>,
    },
    Toggle {
        id: String,
        active: bool,
    },
    Delete {
        id: String,
    },
}

const FILTER: &str =
    " FROM categories WHERE business_id=?1 AND deleted=0 AND (?2 IS NULL OR is_active=?2)
AND (name LIKE ?3 OR description LIKE ?3)";

pub fn list(db: &Connection, business: &str, f: Filter) -> Result<Page, Error> {
    if !matches!(f.page_size, 5 | 10 | 20) || f.page == 0 || f.search.len() > 4096 {
        return Err(Error::Invalid);
    }
    let pattern = format!("%{}%", f.search.trim());
    let count: u32 = db.query_row(
        &format!("SELECT count(*){FILTER}"),
        params![business, f.active, pattern],
        |r| r.get(0),
    )?;
    let mut stmt=db.prepare(&format!("SELECT id,name,description,is_active,created_at{FILTER} ORDER BY name,id LIMIT ?4 OFFSET ?5"))?;
    let data = stmt
        .query_map(
            params![
                business,
                f.active,
                pattern,
                f.page_size,
                i64::from(f.page - 1) * i64::from(f.page_size)
            ],
            |r| {
                Ok(Category {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    is_active: r.get(3)?,
                    created_at: r.get(4)?,
                })
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Page {
        data,
        total_pages: count.div_ceil(f.page_size).max(1),
    })
}

fn normalize(name: &str, description: Option<&str>) -> Result<Option<String>, Error> {
    if name.trim().is_empty()
        || name.trim().encode_utf16().count() > 512
        || description.is_some_and(|s| s.trim().encode_utf16().count() > 8192)
        || name.contains('\0')
        || description.is_some_and(|s| s.contains('\0'))
    {
        return Err(Error::Invalid);
    }
    Ok(description
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned))
}

pub fn apply(conn: &mut Connection, business: &str, change: Change) -> Result<(), Error> {
    let tx = conn.transaction()?;
    let mutation = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339();
    let id = match &change {
        Change::Create { .. } => Uuid::new_v4().to_string(),
        Change::Edit { id, .. } | Change::Toggle { id, .. } | Change::Delete { id } => {
            Uuid::parse_str(id).map_err(|_| Error::Invalid)?.to_string()
        }
    };
    if !matches!(change, Change::Create { .. })
        && !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM categories WHERE id=? AND business_id=? AND deleted=0)",
            params![id, business],
            |row| row.get::<_, bool>(0),
        )?
    {
        return Err(Error::Invalid);
    }
    match change {
        Change::Create { name, description } => {
            let desc = normalize(&name, description.as_deref())?;
            tx.execute("INSERT INTO categories(id,business_id,name,description,is_active,created_at,updated_at,deleted,_metadata) VALUES(?,?,?,?,1,?,?,0,?)",params![id,business,name.trim(),desc,now,now,mutation])?;
        }
        Change::Edit {
            name, description, ..
        } => {
            let desc = normalize(&name, description.as_deref())?;
            let original=tx.query_row("SELECT name,description FROM categories WHERE id=? AND business_id=? AND deleted=0",
             params![id,business],|row|Ok((row.get::<_,String>(0)?,row.get::<_,Option<String>>(1)?)))?;
            match (name.trim()!=original.0,desc!=original.1){
              (true,true)=>tx.execute("UPDATE categories SET name=?,description=?,updated_at=?,_metadata=? WHERE id=? AND business_id=? AND deleted=0",params![name.trim(),desc,now,mutation,id,business])?,
              (true,false)=>tx.execute("UPDATE categories SET name=?,updated_at=?,_metadata=? WHERE id=? AND business_id=? AND deleted=0",params![name.trim(),now,mutation,id,business])?,
              (false,true)=>tx.execute("UPDATE categories SET description=?,updated_at=?,_metadata=? WHERE id=? AND business_id=? AND deleted=0",params![desc,now,mutation,id,business])?,
              (false,false)=>return Ok(())
            };
        }
        Change::Toggle { active, .. } => {
            tx.execute("UPDATE categories SET is_active=?,updated_at=?,_metadata=? WHERE id=? AND business_id=? AND deleted=0",params![active,now,mutation,id,business])?;
        }
        Change::Delete { .. } => {
            tx.execute("UPDATE categories SET deleted=1,updated_at=?,_metadata=? WHERE id=? AND business_id=? AND deleted=0",params![now,mutation,id,business])?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validation() {
        assert!(normalize(&"é".repeat(513), None).is_err());
        assert!(normalize("Pan", Some(&"x".repeat(8193))).is_err());
        assert!(normalize(" ", None).is_err());
        assert_eq!(normalize("Pan", Some("  ")).ok(), Some(None));
    }
    #[tokio::test]
    async fn transaction_rollback_and_soft_delete() -> Result<(), Error> {
        let db = crate::sync::open(":memory:")?;
        let mut writer = db.writer().await?;
        let filter = || Filter {
            page: 1,
            page_size: 5,
            search: "".into(),
            active: None,
        };
        apply(
            &mut writer,
            "a",
            Change::Create {
                name: "Pan".into(),
                description: Some("Dulce".into()),
            },
        )?;
        let row = list(&writer, "a", filter())?.data.remove(0);
        let id = row.id;
        {
            let tx = writer.transaction()?;
            tx.execute("UPDATE categories SET name='Otro' WHERE id=?", [&id])?;
            tx.rollback()?;
        }
        assert_eq!(list(&writer, "a", filter())?.data[0].name, "Pan");
        apply(
            &mut writer,
            "a",
            Change::Edit {
                id: id.clone(),
                name: "Pan".into(),
                description: None,
            },
        )?;
        assert!(list(&writer, "a", filter())?.data[0].description.is_none());
        apply(&mut writer, "a", Change::Delete { id: id.clone() })?;
        assert!(list(&writer, "a", filter())?.data.is_empty());
        assert!(
            writer.query_row("SELECT deleted FROM categories WHERE id=?", [&id], |row| {
                row.get::<_, bool>(0)
            })?
        );
        assert!(apply(&mut writer, "a", Change::Toggle { id, active: true }).is_err());
        Ok(())
    }

    #[tokio::test]
    async fn offline_queue_and_isolation() -> Result<(), Error> {
        let db = crate::sync::open(":memory:")?;
        let mut writer = db.writer().await?;
        apply(
            &mut writer,
            "a",
            Change::Create {
                name: "Pan".into(),
                description: None,
            },
        )?;
        let filter = || Filter {
            page: 1,
            page_size: 5,
            search: "Pa".into(),
            active: Some(true),
        };
        assert!(list(&writer, "b", filter())?.data.is_empty());
        let id = list(&writer, "a", filter())?
            .data
            .into_iter()
            .next()
            .ok_or(Error::Storage)?
            .id;
        assert!(apply(&mut writer, "b", Change::Delete { id: id.clone() }).is_err());
        apply(&mut writer, "a", Change::Toggle { id, active: false })?;
        assert!(list(&writer, "a", filter())?.data.is_empty());
        drop(writer);
        let first = db.next_crud_transaction().await?.ok_or(Error::Storage)?;
        assert_eq!(first.crud.len(), 1);
        let key = first.crud[0].metadata.clone().ok_or(Error::Storage)?;
        Uuid::parse_str(&key).map_err(|_| Error::Invalid)?;
        // Una respuesta perdida deja la misma operación al frente de la cola.
        drop(first);
        let first = db.next_crud_transaction().await?.ok_or(Error::Storage)?;
        assert_eq!(first.crud[0].metadata.as_ref(), Some(&key));
        first.complete().await?;
        let second = db.next_crud_transaction().await?.ok_or(Error::Storage)?;
        let fields = second.crud[0].data.as_ref().ok_or(Error::Storage)?;
        assert!(fields.contains_key("is_active") && !fields.contains_key("name"));
        Ok(())
    }
}
