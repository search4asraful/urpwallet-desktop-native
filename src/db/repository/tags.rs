use rusqlite::{params, Connection, OptionalExtension};
use chrono::Utc;
use uuid::Uuid;
use crate::db::error::{DbError, DbResult};
use crate::db::models::{CreateTagInput, Tag, TagStatus, UpdateTagInput};

pub fn map_tag_row(row: &rusqlite::Row) -> rusqlite::Result<Tag> {
    let status_str: String = row.get("status")?;
    let status = TagStatus::from_str_val(&status_str).unwrap_or(TagStatus::Active);

    Ok(Tag {
        id: row.get("id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        note: row.get("note")?,
        status,
        created_at: row.get("created_at")?,
    })
}

pub fn create_tag(conn: &Connection, input: CreateTagInput) -> DbResult<Tag> {
    let id = input.id.unwrap_or_else(|| format!("tag_{}", &Uuid::new_v4().to_string()[..8]));
    let now = Utc::now().to_rfc3339();
    let color = input.color.unwrap_or_else(|| "#10B981".to_string());
    let status = input.status.unwrap_or(TagStatus::Active);

    conn.execute(
        "INSERT INTO tags (id, name, color, note, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, input.name, color, input.note, status.as_str(), now],
    )?;

    get_tag(conn, &id)
}

pub fn get_tag(conn: &Connection, id: &str) -> DbResult<Tag> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color, note, status, created_at FROM tags WHERE id = ?1",
    )?;
    stmt.query_row(params![id], map_tag_row)
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Tag not found: {id}")))
}

pub fn list_tags(conn: &Connection, include_archived: bool) -> DbResult<Vec<Tag>> {
    let sql = if include_archived {
        "SELECT id, name, color, note, status, created_at FROM tags ORDER BY name ASC"
    } else {
        "SELECT id, name, color, note, status, created_at FROM tags WHERE status = 'active' ORDER BY name ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], map_tag_row)?;
    let mut tags = Vec::new();
    for r in rows {
        tags.push(r?);
    }
    Ok(tags)
}

pub fn update_tag(conn: &Connection, id: &str, input: UpdateTagInput) -> DbResult<Tag> {
    let current = get_tag(conn, id)?;
    let name = input.name.unwrap_or(current.name);
    let color = input.color.unwrap_or(current.color);
    let note = input.note.unwrap_or(current.note);
    let status = input.status.unwrap_or(current.status);

    conn.execute(
        "UPDATE tags SET name = ?1, color = ?2, note = ?3, status = ?4 WHERE id = ?5",
        params![name, color, note, status.as_str(), id],
    )?;
    get_tag(conn, id)
}

pub fn delete_tag(conn: &Connection, id: &str) -> DbResult<()> {
    let rows = conn.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
    if rows == 0 {
        return Err(DbError::NotFound(format!("Tag not found: {id}")));
    }
    // Clean up tag_ids references in transactions & bills
    let mut stmt = conn.prepare("SELECT id, tag_ids FROM transactions WHERE tag_ids LIKE ?1")?;
    let pattern = format!("%\"{id}\"%");
    let tx_rows: Vec<(String, String)> = stmt
        .query_map(params![pattern.clone()], |r| Ok((r.get(0)?, r.get(1)?)))?
        .filter_map(|r| r.ok())
        .collect();
    for (tx_id, raw) in tx_rows {
        if let Ok(mut ids) = serde_json::from_str::<Vec<String>>(&raw) {
            ids.retain(|t| t != id);
            let updated = serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_string());
            conn.execute("UPDATE transactions SET tag_ids = ?1 WHERE id = ?2", params![updated, tx_id])?;
        }
    }

    let mut bstmt = conn.prepare("SELECT id, tag_ids FROM bills_subscriptions WHERE tag_ids LIKE ?1")?;
    let bill_rows: Vec<(String, String)> = bstmt
        .query_map(params![pattern], |r| Ok((r.get(0)?, r.get(1)?)))?
        .filter_map(|r| r.ok())
        .collect();
    for (b_id, raw) in bill_rows {
        if let Ok(mut ids) = serde_json::from_str::<Vec<String>>(&raw) {
            ids.retain(|t| t != id);
            let updated = serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_string());
            conn.execute("UPDATE bills_subscriptions SET tag_ids = ?1 WHERE id = ?2", params![updated, b_id])?;
        }
    }

    Ok(())
}
