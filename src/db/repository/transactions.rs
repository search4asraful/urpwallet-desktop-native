use rusqlite::{params, Connection, OptionalExtension};
use chrono::Utc;
use uuid::Uuid;
use crate::db::error::{DbError, DbResult};
use crate::db::models::{
    PaymentType, Tag, Transaction, TransactionFilter, TransactionStatus, TransactionType,
    TransactionWithDetails, CreateTransactionInput, UpdateTransactionInput,
};
use crate::db::repository::tags::list_tags;

pub fn map_transaction_row(row: &rusqlite::Row) -> rusqlite::Result<Transaction> {
    let tx_type_str: String = row.get("type")?;
    let tx_type = TransactionType::from_str_val(&tx_type_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e))))?;

    let status_str: String = row.get("status")?;
    let status = TransactionStatus::from_str_val(&status_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(11, rusqlite::types::Type::Text, Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e))))?;

    let payment_type_str: String = row.get("payment_type")?;
    let payment_type = PaymentType::from_str_val(&payment_type_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(12, rusqlite::types::Type::Text, Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e))))?;

    let tag_ids_raw: String = row.get("tag_ids").unwrap_or_else(|_| "[]".to_string());
    let tag_ids: Vec<String> = serde_json::from_str(&tag_ids_raw).unwrap_or_default();

    Ok(Transaction {
        id: row.get("id")?,
        account_id: row.get("account_id")?,
        to_account_id: row.get("to_account_id")?,
        category_id: row.get("category_id")?,
        tx_type,
        amount: row.get("amount")?,
        currency: row.get("currency")?,
        date: row.get("date")?,
        time: row.get("time")?,
        payee: row.get("payee")?,
        note: row.get("note")?,
        status,
        payment_type,
        warranty_in_month: row.get("warranty_in_month").unwrap_or(0),
        tag_ids,
        debt_id: row.get("debt_id").unwrap_or(None),
        debt_role: row.get("debt_role").unwrap_or(None),
        created_at: row.get("created_at")?,
    })
}

pub fn map_transaction_with_details_row(row: &rusqlite::Row) -> rusqlite::Result<TransactionWithDetails> {
    let transaction = map_transaction_row(row)?;
    Ok(TransactionWithDetails {
        transaction,
        category_name: row.get("category_name")?,
        category_icon: row.get("category_icon")?,
        category_color: row.get("category_color")?,
        account_name: row.get("account_name")?,
        account_color: row.get("account_color")?,
        account_icon: row.get("account_icon")?,
        account_currency: row.get("account_currency")?,
        to_account_name: row.get("to_account_name")?,
        to_account_currency: row.get("to_account_currency")?,
        debt_type: row.get("debt_type").unwrap_or(None),
        debt_person_name: row.get("debt_person_name").unwrap_or(None),
        tags: Vec::new(),
    })
}

pub fn create_transaction(
    conn: &mut Connection,
    input: CreateTransactionInput,
) -> DbResult<TransactionWithDetails> {
    if input.amount <= 0.0 {
        return Err(DbError::Validation("Transaction amount must be greater than zero".into()));
    }

    if input.tx_type == TransactionType::Transfer
        && input.to_account_id.as_deref() == Some(&input.account_id)
    {
        return Err(DbError::Validation("Source and destination accounts cannot be identical".into()));
    }

    let id = input.id.unwrap_or_else(|| format!("tx_{}", &Uuid::new_v4().to_string()[..8]));
    let now = Utc::now().to_rfc3339();
    let date = input.date.unwrap_or_else(|| Utc::now().format("%Y-%m-%d").to_string());
    let time = input.time.or_else(|| Some(Utc::now().format("%H:%M").to_string()));
    let status = input.status.unwrap_or(TransactionStatus::Cleared);
    let payment_type = input.payment_type.unwrap_or(PaymentType::Cash);

    // If currency not specified, fetch currency from the source account
    let currency = match input.currency {
        Some(c) => c,
        None => {
            conn.query_row(
                "SELECT currency FROM accounts WHERE id = ?1",
                params![input.account_id],
                |row| row.get(0),
            )
            .map_err(|_| DbError::NotFound(format!("Account not found: {}", input.account_id)))?
        }
    };

    let warranty = input.warranty_in_month.unwrap_or(0);
    let tag_ids_json = serde_json::to_string(&input.tag_ids).unwrap_or_else(|_| "[]".to_string());

    let tx = conn.transaction()?;

    // 1. Insert transaction
    tx.execute(
        "INSERT INTO transactions (
            id, account_id, to_account_id, category_id, type, amount, currency,
            date, time, payee, note, status, payment_type, warranty_in_month, tag_ids, debt_id, debt_role, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
        params![
            id,
            input.account_id,
            input.to_account_id,
            input.category_id,
            input.tx_type.as_str(),
            input.amount,
            currency,
            date,
            time,
            input.payee,
            input.note,
            status.as_str(),
            payment_type.as_str(),
            warranty,
            tag_ids_json,
            input.debt_id,
            input.debt_role,
            now
        ],
    )?;

    // 2. Adjust account balances
    match input.tx_type {
        TransactionType::Expense => {
            let rows = tx.execute(
                "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                params![input.amount, now, input.account_id],
            )?;
            if rows == 0 {
                return Err(DbError::NotFound(format!("Account not found: {}", input.account_id)));
            }
        }
        TransactionType::Income => {
            let rows = tx.execute(
                "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                params![input.amount, now, input.account_id],
            )?;
            if rows == 0 {
                return Err(DbError::NotFound(format!("Account not found: {}", input.account_id)));
            }
        }
        TransactionType::Transfer => {
            let rows = tx.execute(
                "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                params![input.amount, now, input.account_id],
            )?;
            if rows == 0 {
                return Err(DbError::NotFound(format!("Source account not found: {}", input.account_id)));
            }

            if let Some(ref to_id) = input.to_account_id {
                let rows_to = tx.execute(
                    "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                    params![input.amount, now, to_id],
                )?;
                if rows_to == 0 {
                    return Err(DbError::NotFound(format!("Destination account not found: {to_id}")));
                }
            }
        }
    }

    tx.commit()?;

    get_transaction(conn, &id)
}

pub fn get_transaction(conn: &Connection, id: &str) -> DbResult<TransactionWithDetails> {
    let sql = "
        SELECT 
            t.id, t.account_id, t.to_account_id, t.category_id, t.type, t.amount, t.currency,
            t.date, t.time, t.payee, t.note, t.status, t.payment_type, t.warranty_in_month, t.tag_ids,
            t.debt_id, t.debt_role, t.created_at,
            c.name as category_name, c.icon as category_icon, c.color as category_color,
            a.name as account_name, a.color as account_color, a.icon as account_icon, a.currency as account_currency,
            a2.name as to_account_name, a2.currency as to_account_currency,
            d.type as debt_type, d.person_name as debt_person_name
        FROM transactions t
        LEFT JOIN categories c ON t.category_id = c.id
        LEFT JOIN accounts a ON t.account_id = a.id
        LEFT JOIN accounts a2 ON t.to_account_id = a2.id
        LEFT JOIN debts d ON t.debt_id = d.id
        WHERE t.id = ?1
    ";

    let mut stmt = conn.prepare(sql)?;
    let mut tx = stmt
        .query_row(params![id], map_transaction_with_details_row)
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Transaction not found: {id}")))?;

    if !tx.transaction.tag_ids.is_empty() {
        let all_tags = list_tags(conn, true).unwrap_or_default();
        tx.tags = all_tags
            .into_iter()
            .filter(|tg| tx.transaction.tag_ids.contains(&tg.id))
            .collect();
    }

    Ok(tx)
}

pub fn list_transactions(
    conn: &Connection,
    filter: &TransactionFilter,
) -> DbResult<Vec<TransactionWithDetails>> {
    let mut conditions = Vec::new();
    let mut params_vec: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(t) = filter.tx_type {
        conditions.push("t.type = ?");
        params_vec.push(Box::new(t.as_str().to_string()));
    }

    if let Some(ref acc_id) = filter.account_id {
        conditions.push("(t.account_id = ? OR t.to_account_id = ?)");
        params_vec.push(Box::new(acc_id.clone()));
        params_vec.push(Box::new(acc_id.clone()));
    }

    if let Some(ref cat_id) = filter.category_id {
        conditions.push("t.category_id = ?");
        params_vec.push(Box::new(cat_id.clone()));
    }

    if let Some(ref tag_id) = filter.tag_id {
        conditions.push("t.tag_ids LIKE ?");
        params_vec.push(Box::new(format!("%\"{tag_id}\"%")));
    }

    if let Some(ref start) = filter.start_date {
        conditions.push("t.date >= ?");
        params_vec.push(Box::new(start.clone()));
    }

    if let Some(ref end) = filter.end_date {
        conditions.push("t.date <= ?");
        params_vec.push(Box::new(end.clone()));
    }

    if let Some(ref search) = filter.search
        && !search.trim().is_empty()
    {
        conditions.push("(t.payee LIKE ? OR t.note LIKE ? OR c.name LIKE ? OR a.name LIKE ? OR a2.name LIKE ?)");
        let pattern = format!("%{}%", search.trim());
        params_vec.push(Box::new(pattern.clone()));
        params_vec.push(Box::new(pattern.clone()));
        params_vec.push(Box::new(pattern.clone()));
        params_vec.push(Box::new(pattern.clone()));
        params_vec.push(Box::new(pattern));
    }

    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };

    let limit = filter.limit.unwrap_or(100);
    let offset = filter.offset.unwrap_or(0);

    let sql = format!(
        "SELECT 
            t.id, t.account_id, t.to_account_id, t.category_id, t.type, t.amount, t.currency,
            t.date, t.time, t.payee, t.note, t.status, t.payment_type, t.warranty_in_month, t.tag_ids,
            t.debt_id, t.debt_role, t.created_at,
            c.name as category_name, c.icon as category_icon, c.color as category_color,
            a.name as account_name, a.color as account_color, a.icon as account_icon, a.currency as account_currency,
            a2.name as to_account_name, a2.currency as to_account_currency,
            d.type as debt_type, d.person_name as debt_person_name
        FROM transactions t
        LEFT JOIN categories c ON t.category_id = c.id
        LEFT JOIN accounts a ON t.account_id = a.id
        LEFT JOIN accounts a2 ON t.to_account_id = a2.id
        LEFT JOIN debts d ON t.debt_id = d.id
        {where_clause}
        ORDER BY t.date DESC, t.time DESC, t.created_at DESC
        LIMIT ? OFFSET ?"
    );

    params_vec.push(Box::new(limit));
    params_vec.push(Box::new(offset));

    let mut stmt = conn.prepare(&sql)?;
    let rusqlite_params: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|p| p.as_ref()).collect();
    let rows = stmt.query_map(rusqlite_params.as_slice(), map_transaction_with_details_row)?;

    let all_tags: Vec<Tag> = list_tags(conn, true).unwrap_or_default();
    let mut list = Vec::new();
    for row in rows {
        let mut item = row?;
        if !item.transaction.tag_ids.is_empty() && !all_tags.is_empty() {
            item.tags = all_tags
                .iter()
                .filter(|tg| item.transaction.tag_ids.contains(&tg.id))
                .cloned()
                .collect();
        }
        list.push(item);
    }
    Ok(list)
}

pub fn update_transaction(
    conn: &mut Connection,
    id: &str,
    input: UpdateTransactionInput,
) -> DbResult<TransactionWithDetails> {
    let old_tx = get_transaction(conn, id)?.transaction;
    let now = Utc::now().to_rfc3339();

    let new_type = input.tx_type.unwrap_or(old_tx.tx_type);
    let new_amount = input.amount.unwrap_or(old_tx.amount);
    let new_account_id = input.account_id.unwrap_or(old_tx.account_id.clone());
    let new_to_account_id = match input.to_account_id {
        Some(val) => val,
        None => old_tx.to_account_id.clone(),
    };
    let new_category_id = match input.category_id {
        Some(val) => val,
        None => old_tx.category_id.clone(),
    };
    let new_currency = match input.currency {
        Some(c) => c,
        None if new_account_id != old_tx.account_id => {
            let account_currency: Option<String> = conn
                .query_row(
                    "SELECT currency FROM accounts WHERE id = ?1",
                    params![new_account_id],
                    |row| row.get(0),
                )
                .optional()?;
            account_currency.unwrap_or(old_tx.currency)
        }
        None => old_tx.currency,
    };
    let new_date = input.date.unwrap_or(old_tx.date);
    let new_time = match input.time {
        Some(val) => val,
        None => old_tx.time,
    };
    let new_payee = match input.payee {
        Some(val) => val,
        None => old_tx.payee,
    };
    let new_note = match input.note {
        Some(val) => val,
        None => old_tx.note,
    };
    let new_status = input.status.unwrap_or(old_tx.status);
    let new_payment_type = input.payment_type.unwrap_or(old_tx.payment_type);
    let new_warranty = input.warranty_in_month.unwrap_or(old_tx.warranty_in_month);
    let new_tag_ids = input.tag_ids.unwrap_or(old_tx.tag_ids);
    let new_tag_ids_json = serde_json::to_string(&new_tag_ids).unwrap_or_else(|_| "[]".to_string());

    if new_amount <= 0.0 {
        return Err(DbError::Validation("Transaction amount must be greater than zero".into()));
    }

    if new_type == TransactionType::Transfer
        && new_to_account_id.as_deref() == Some(&new_account_id)
    {
        return Err(DbError::Validation("Source and destination accounts cannot be identical".into()));
    }

    let tx = conn.transaction()?;

    // 1. Revert old transaction's effect on balances
    match old_tx.tx_type {
        TransactionType::Expense => {
            tx.execute(
                "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                params![old_tx.amount, now, old_tx.account_id],
            )?;
        }
        TransactionType::Income => {
            tx.execute(
                "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                params![old_tx.amount, now, old_tx.account_id],
            )?;
        }
        TransactionType::Transfer => {
            tx.execute(
                "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                params![old_tx.amount, now, old_tx.account_id],
            )?;
            if let Some(ref to_id) = old_tx.to_account_id {
                tx.execute(
                    "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                    params![old_tx.amount, now, to_id],
                )?;
            }
        }
    }

    // 2. Update transaction
    tx.execute(
        "UPDATE transactions SET
            account_id = ?1,
            to_account_id = ?2,
            category_id = ?3,
            type = ?4,
            amount = ?5,
            currency = ?6,
            date = ?7,
            time = ?8,
            payee = ?9,
            note = ?10,
            status = ?11,
            payment_type = ?12,
            warranty_in_month = ?13,
            tag_ids = ?14
         WHERE id = ?15",
        params![
            new_account_id,
            new_to_account_id,
            new_category_id,
            new_type.as_str(),
            new_amount,
            new_currency,
            new_date,
            new_time,
            new_payee,
            new_note,
            new_status.as_str(),
            new_payment_type.as_str(),
            new_warranty,
            new_tag_ids_json,
            id
        ],
    )?;

    // 3. Apply new transaction's effect on balances
    match new_type {
        TransactionType::Expense => {
            tx.execute(
                "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                params![new_amount, now, new_account_id],
            )?;
        }
        TransactionType::Income => {
            tx.execute(
                "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                params![new_amount, now, new_account_id],
            )?;
        }
        TransactionType::Transfer => {
            tx.execute(
                "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                params![new_amount, now, new_account_id],
            )?;
            if let Some(ref to_id) = new_to_account_id {
                tx.execute(
                    "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                    params![new_amount, now, to_id],
                )?;
            }
        }
    }

    // 4. Sync linked debt/loan if this transaction was auto-created from a debt
    if let Some(ref debt_id) = old_tx.debt_id {
        let debt_row: Option<(f64, f64, String)> = tx
            .query_row(
                "SELECT amount, settled_amount, person_name FROM debts WHERE id = ?1",
                params![debt_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;

        if let Some((debt_amount, debt_settled, debt_person)) = debt_row {
            match old_tx.debt_role.as_deref() {
                Some("principal") => {
                    let updated_person = new_payee
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&debt_person)
                        .to_string();
                    let updated_status = if debt_settled >= new_amount {
                        "settled"
                    } else {
                        "active"
                    };
                    tx.execute(
                        "UPDATE debts SET amount = ?1, person_name = ?2, account_id = ?3, status = ?4 WHERE id = ?5",
                        params![new_amount, updated_person, new_account_id, updated_status, debt_id],
                    )?;
                }
                Some("repayment") => {
                    let new_settled = (debt_settled - old_tx.amount + new_amount).max(0.0);
                    let updated_status = if new_settled >= debt_amount {
                        "settled"
                    } else {
                        "active"
                    };
                    tx.execute(
                        "UPDATE debts SET settled_amount = ?1, status = ?2 WHERE id = ?3",
                        params![new_settled, updated_status, debt_id],
                    )?;
                }
                _ => {}
            }
        }
    }

    tx.commit()?;

    get_transaction(conn, id)
}

pub fn delete_transaction(conn: &mut Connection, id: &str) -> DbResult<()> {
    let old_tx = get_transaction(conn, id)?.transaction;
    let now = Utc::now().to_rfc3339();

    let tx = conn.transaction()?;

    // Revert balances
    match old_tx.tx_type {
        TransactionType::Expense => {
            tx.execute(
                "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                params![old_tx.amount, now, old_tx.account_id],
            )?;
        }
        TransactionType::Income => {
            tx.execute(
                "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                params![old_tx.amount, now, old_tx.account_id],
            )?;
        }
        TransactionType::Transfer => {
            tx.execute(
                "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                params![old_tx.amount, now, old_tx.account_id],
            )?;
            if let Some(ref to_id) = old_tx.to_account_id {
                tx.execute(
                    "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                    params![old_tx.amount, now, to_id],
                )?;
            }
        }
    }

    // Revert linked debt repayment if applicable
    if let Some(ref debt_id) = old_tx.debt_id {
        if old_tx.debt_role.as_deref() == Some("repayment") {
            let debt_row: Option<(f64, f64)> = tx
                .query_row(
                    "SELECT amount, settled_amount FROM debts WHERE id = ?1",
                    params![debt_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            if let Some((debt_amount, debt_settled)) = debt_row {
                let new_settled = (debt_settled - old_tx.amount).max(0.0);
                let updated_status = if new_settled >= debt_amount {
                    "settled"
                } else {
                    "active"
                };
                tx.execute(
                    "UPDATE debts SET settled_amount = ?1, status = ?2 WHERE id = ?3",
                    params![new_settled, updated_status, debt_id],
                )?;
            }
        }
    }

    tx.execute("DELETE FROM transactions WHERE id = ?1", params![id])?;

    tx.commit()?;
    Ok(())
}

pub fn delete_transactions_bulk(conn: &mut Connection, ids: &[String]) -> DbResult<usize> {
    if ids.is_empty() {
        return Ok(0);
    }

    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction()?;
    let mut deleted_count = 0;

    for id in ids {
        let old_tx_opt = tx.query_row(
            "SELECT account_id, to_account_id, type, amount, debt_id, debt_role FROM transactions WHERE id = ?1",
            params![id],
            |row| {
                let tx_type_str: String = row.get(2)?;
                let tx_type = TransactionType::from_str_val(&tx_type_str).unwrap_or(TransactionType::Expense);
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    tx_type,
                    row.get::<_, f64>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            },
        ).optional()?;

        let Some((account_id, to_account_id, tx_type, amount, debt_id, debt_role)) = old_tx_opt else { continue };

        // Revert balances
        match tx_type {
            TransactionType::Expense => {
                tx.execute(
                    "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                    params![amount, now, account_id],
                )?;
            }
            TransactionType::Income => {
                tx.execute(
                    "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                    params![amount, now, account_id],
                )?;
            }
            TransactionType::Transfer => {
                tx.execute(
                    "UPDATE accounts SET balance = balance + ?1, updated_at = ?2 WHERE id = ?3",
                    params![amount, now, account_id],
                )?;
                if let Some(ref to_id) = to_account_id {
                    tx.execute(
                        "UPDATE accounts SET balance = balance - ?1, updated_at = ?2 WHERE id = ?3",
                        params![amount, now, to_id],
                    )?;
                }
            }
        }

        if let Some(ref debt_id) = debt_id {
            if debt_role.as_deref() == Some("repayment") {
                let debt_row: Option<(f64, f64)> = tx
                    .query_row(
                        "SELECT amount, settled_amount FROM debts WHERE id = ?1",
                        params![debt_id],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()?;
                if let Some((debt_amount, debt_settled)) = debt_row {
                    let new_settled = (debt_settled - amount).max(0.0);
                    let updated_status = if new_settled >= debt_amount {
                        "settled"
                    } else {
                        "active"
                    };
                    tx.execute(
                        "UPDATE debts SET settled_amount = ?1, status = ?2 WHERE id = ?3",
                        params![new_settled, updated_status, debt_id],
                    )?;
                }
            }
        }

        tx.execute("DELETE FROM transactions WHERE id = ?1", params![id])?;
        deleted_count += 1;
    }

    tx.commit()?;
    Ok(deleted_count)
}

pub fn list_payees(conn: &Connection) -> DbResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT payee FROM transactions WHERE payee IS NOT NULL AND TRIM(payee) != '' ORDER BY payee ASC LIMIT 200",
    )?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    let mut payees = Vec::new();
    for r in rows {
        payees.push(r?);
    }
    Ok(payees)
}
