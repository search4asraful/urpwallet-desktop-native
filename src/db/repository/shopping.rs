use rusqlite::{params, Connection, OptionalExtension};
use chrono::Utc;
use uuid::Uuid;
use crate::db::error::{DbError, DbResult};
use crate::db::models::{CreateShoppingInput, ShoppingItem, ShoppingPriority, UpdateShoppingInput};

pub fn map_shopping_row(row: &rusqlite::Row) -> rusqlite::Result<ShoppingItem> {
    let prio_str: String = row.get("priority")?;
    let priority = ShoppingPriority::from_str_val(&prio_str).unwrap_or(ShoppingPriority::Normal);
    let is_checked_int: i32 = row.get("is_checked")?;

    Ok(ShoppingItem {
        id: row.get("id")?,
        title: row.get("title")?,
        quantity: row.get("quantity")?,
        estimated_price: row.get("estimated_price")?,
        currency: row.get("currency")?,
        category: row.get("category")?,
        note: row.get("note")?,
        is_checked: is_checked_int != 0,
        priority,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn create_shopping_item(conn: &Connection, input: CreateShoppingInput) -> DbResult<ShoppingItem> {
    let id = input.id.unwrap_or_else(|| format!("shop_{}", &Uuid::new_v4().to_string()[..8]));
    let now = Utc::now().to_rfc3339();
    let quantity = input.quantity.unwrap_or_else(|| "1".to_string());
    let currency = input.currency.unwrap_or_else(|| "BDT".to_string());
    let category = input.category.unwrap_or_else(|| "General".to_string());
    let priority = input.priority.unwrap_or(ShoppingPriority::Normal);

    conn.execute(
        "INSERT INTO shopping_items (id, title, quantity, estimated_price, currency, category, note, is_checked, priority, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?9)",
        params![
            id,
            input.title,
            quantity,
            input.estimated_price,
            currency,
            category,
            input.note,
            priority.as_str(),
            now
        ],
    )?;

    get_shopping_item(conn, &id)
}

pub fn get_shopping_item(conn: &Connection, id: &str) -> DbResult<ShoppingItem> {
    let mut stmt = conn.prepare(
        "SELECT id, title, quantity, estimated_price, currency, category, note, is_checked, priority, created_at, updated_at
         FROM shopping_items WHERE id = ?1",
    )?;
    stmt.query_row(params![id], map_shopping_row)
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Shopping item not found: {id}")))
}

pub fn list_shopping_items(conn: &Connection) -> DbResult<Vec<ShoppingItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, quantity, estimated_price, currency, category, note, is_checked, priority, created_at, updated_at
         FROM shopping_items
         ORDER BY is_checked ASC,
                  CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
                  created_at DESC",
    )?;
    let rows = stmt.query_map([], map_shopping_row)?;
    let mut items = Vec::new();
    for r in rows {
        items.push(r?);
    }
    Ok(items)
}

pub fn update_shopping_item(conn: &Connection, id: &str, input: UpdateShoppingInput) -> DbResult<ShoppingItem> {
    let current = get_shopping_item(conn, id)?;
    let now = Utc::now().to_rfc3339();
    let title = input.title.unwrap_or(current.title);
    let quantity = input.quantity.unwrap_or(current.quantity);
    let estimated_price = input.estimated_price.unwrap_or(current.estimated_price);
    let currency = input.currency.unwrap_or(current.currency);
    let category = input.category.unwrap_or(current.category);
    let note = input.note.unwrap_or(current.note);
    let is_checked = input.is_checked.unwrap_or(current.is_checked);
    let priority = input.priority.unwrap_or(current.priority);

    conn.execute(
        "UPDATE shopping_items SET
            title = ?1, quantity = ?2, estimated_price = ?3, currency = ?4,
            category = ?5, note = ?6, is_checked = ?7, priority = ?8, updated_at = ?9
         WHERE id = ?10",
        params![
            title,
            quantity,
            estimated_price,
            currency,
            category,
            note,
            if is_checked { 1 } else { 0 },
            priority.as_str(),
            now,
            id
        ],
    )?;

    get_shopping_item(conn, id)
}

pub fn toggle_shopping_item(conn: &Connection, id: &str) -> DbResult<ShoppingItem> {
    let current = get_shopping_item(conn, id)?;
    update_shopping_item(
        conn,
        id,
        UpdateShoppingInput {
            is_checked: Some(!current.is_checked),
            ..Default::default()
        },
    )
}

pub fn clear_checked_shopping_items(conn: &Connection) -> DbResult<usize> {
    let count = conn.execute("DELETE FROM shopping_items WHERE is_checked = 1", [])?;
    Ok(count)
}

pub fn delete_shopping_item(conn: &Connection, id: &str) -> DbResult<()> {
    let rows = conn.execute("DELETE FROM shopping_items WHERE id = ?1", params![id])?;
    if rows == 0 {
        return Err(DbError::NotFound(format!("Shopping item not found: {id}")));
    }
    Ok(())
}
