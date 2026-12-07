use rusqlite::{params, Connection, OptionalExtension};
use chrono::Utc;
use uuid::Uuid;
use crate::db::error::{DbError, DbResult};
use crate::db::models::{CreateGoalInput, Goal, GoalStatus, UpdateGoalInput};

pub fn map_goal_row(row: &rusqlite::Row) -> rusqlite::Result<Goal> {
    let status_str: String = row.get("status")?;
    let status = GoalStatus::from_str_val(&status_str).unwrap_or(GoalStatus::Active);

    Ok(Goal {
        id: row.get("id")?,
        name: row.get("name")?,
        target_amount: row.get("target_amount")?,
        current_amount: row.get("current_amount")?,
        currency: row.get("currency")?,
        deadline: row.get("deadline")?,
        color: row.get("color")?,
        icon: row.get("icon")?,
        note: row.get("note")?,
        status,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn create_goal(conn: &Connection, input: CreateGoalInput) -> DbResult<Goal> {
    let id = input.id.unwrap_or_else(|| format!("goal_{}", &Uuid::new_v4().to_string()[..8]));
    let now = Utc::now().to_rfc3339();
    let current_amount = input.current_amount.unwrap_or(0.0);
    let currency = input.currency.unwrap_or_else(|| "BDT".to_string());
    let color = input.color.unwrap_or_else(|| "#10B981".to_string());
    let icon = input.icon.unwrap_or_else(|| "Target".to_string());
    let status = input.status.unwrap_or_else(|| {
        if current_amount >= input.target_amount && input.target_amount > 0.0 {
            GoalStatus::Completed
        } else {
            GoalStatus::Active
        }
    });

    conn.execute(
        "INSERT INTO goals (id, name, target_amount, current_amount, currency, deadline, color, icon, note, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
        params![
            id,
            input.name,
            input.target_amount,
            current_amount,
            currency,
            input.deadline,
            color,
            icon,
            input.note,
            status.as_str(),
            now
        ],
    )?;

    get_goal(conn, &id)
}

pub fn get_goal(conn: &Connection, id: &str) -> DbResult<Goal> {
    let mut stmt = conn.prepare(
        "SELECT id, name, target_amount, current_amount, currency, deadline, color, icon, note, status, created_at, updated_at
         FROM goals WHERE id = ?1",
    )?;
    stmt.query_row(params![id], map_goal_row)
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Goal not found: {id}")))
}

pub fn list_goals(conn: &Connection, status_filter: Option<GoalStatus>) -> DbResult<Vec<Goal>> {
    let mut goals = Vec::new();
    if let Some(status) = status_filter {
        let mut stmt = conn.prepare(
            "SELECT id, name, target_amount, current_amount, currency, deadline, color, icon, note, status, created_at, updated_at
             FROM goals WHERE status = ?1 ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![status.as_str()], map_goal_row)?;
        for r in rows {
            goals.push(r?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, name, target_amount, current_amount, currency, deadline, color, icon, note, status, created_at, updated_at
             FROM goals ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map([], map_goal_row)?;
        for r in rows {
            goals.push(r?);
        }
    }
    Ok(goals)
}

pub fn update_goal(conn: &Connection, id: &str, input: UpdateGoalInput) -> DbResult<Goal> {
    let current = get_goal(conn, id)?;
    let now = Utc::now().to_rfc3339();
    let name = input.name.unwrap_or(current.name);
    let target_amount = input.target_amount.unwrap_or(current.target_amount);
    let current_amount = input.current_amount.unwrap_or(current.current_amount);
    let currency = input.currency.unwrap_or(current.currency);
    let deadline = input.deadline.unwrap_or(current.deadline);
    let color = input.color.unwrap_or(current.color);
    let icon = input.icon.unwrap_or(current.icon);
    let note = input.note.unwrap_or(current.note);
    let status = input.status.unwrap_or_else(|| {
        if current_amount >= target_amount && target_amount > 0.0 {
            GoalStatus::Completed
        } else {
            current.status
        }
    });

    conn.execute(
        "UPDATE goals SET
            name = ?1, target_amount = ?2, current_amount = ?3, currency = ?4,
            deadline = ?5, color = ?6, icon = ?7, note = ?8, status = ?9, updated_at = ?10
         WHERE id = ?11",
        params![
            name, target_amount, current_amount, currency,
            deadline, color, icon, note, status.as_str(), now, id
        ],
    )?;

    get_goal(conn, id)
}

pub fn add_goal_contribution(conn: &Connection, id: &str, amount: f64) -> DbResult<Goal> {
    let current = get_goal(conn, id)?;
    let new_amount = (current.current_amount + amount).max(0.0);
    let new_status = if new_amount >= current.target_amount && current.target_amount > 0.0 {
        GoalStatus::Completed
    } else if current.status == GoalStatus::Completed && new_amount < current.target_amount {
        GoalStatus::Active
    } else {
        current.status
    };

    update_goal(
        conn,
        id,
        UpdateGoalInput {
            current_amount: Some(new_amount),
            status: Some(new_status),
            ..Default::default()
        },
    )
}

pub fn delete_goal(conn: &Connection, id: &str) -> DbResult<()> {
    let rows = conn.execute("DELETE FROM goals WHERE id = ?1", params![id])?;
    if rows == 0 {
        return Err(DbError::NotFound(format!("Goal not found: {id}")));
    }
    Ok(())
}
