use rusqlite::{params, Connection};
use chrono::Utc;
use crate::db::error::{DbError, DbResult};
use crate::db::models::{
    BillSubscription, FullBackupData, TransactionFilter,
};
use crate::db::repository::{
    accounts::list_accounts,
    bills::list_bills,
    budgets::list_budgets,
    categories::list_categories,
    debts::list_debts,
    goals::list_goals,
    settings::get_all_settings,
    shopping::list_shopping_items,
    tags::list_tags,
    transactions::{list_transactions, map_transaction_row},
};

pub fn export_full_backup(conn: &Connection) -> DbResult<FullBackupData> {
    let accounts = list_accounts(conn, true)?;
    let categories = list_categories(conn, None)?;

    let mut stmt = conn.prepare(
        "SELECT id, account_id, to_account_id, category_id, type, amount, currency,
                date, time, payee, note, status, payment_type, warranty_in_month, tag_ids,
                debt_id, debt_role, created_at
         FROM transactions ORDER BY date DESC, time DESC, created_at DESC",
    )?;
    let tx_rows = stmt.query_map([], map_transaction_row)?;
    let mut transactions = Vec::new();
    for r in tx_rows {
        transactions.push(r?);
    }

    let budgets = list_budgets(conn)?;
    let bills_with_details = list_bills(conn, false)?;
    let bills_subscriptions: Vec<BillSubscription> = bills_with_details.into_iter().map(|b| b.bill).collect();
    let debts = list_debts(conn, false)?;
    let tags = list_tags(conn, true)?;
    let goals = list_goals(conn, None)?;
    let shopping_list = list_shopping_items(conn)?;
    let settings: Vec<(String, String)> = get_all_settings(conn)?
        .into_iter()
        .filter(|(k, _)| !k.starts_with("gdrive_") && !k.starts_with("sys_cache_"))
        .collect();

    Ok(FullBackupData {
        version: 8,
        exported_at: Utc::now().to_rfc3339(),
        accounts,
        categories,
        transactions,
        budgets,
        bills_subscriptions,
        debts,
        tags,
        goals,
        shopping_list,
        settings,
    })
}

pub fn export_transactions_csv(conn: &Connection) -> DbResult<String> {
    let filter = TransactionFilter {
        limit: Some(1_000_000),
        ..Default::default()
    };
    let transactions = list_transactions(conn, &filter)?;

    let mut wtr = csv::Writer::from_writer(vec![]);

    wtr.write_record([
        "id",
        "date",
        "time",
        "type",
        "amount",
        "currency",
        "account",
        "to_account",
        "category",
        "payee",
        "note",
        "payment_type",
        "status",
        "warranty_in_month",
    ])?;

    for item in transactions {
        let tx = item.transaction;
        wtr.write_record([
            &tx.id,
            &tx.date,
            tx.time.as_deref().unwrap_or(""),
            tx.tx_type.as_str(),
            &tx.amount.to_string(),
            &tx.currency,
            item.account_name.as_deref().unwrap_or(&tx.account_id),
            item.to_account_name.as_deref().unwrap_or(""),
            item.category_name.as_deref().unwrap_or(""),
            tx.payee.as_deref().unwrap_or(""),
            tx.note.as_deref().unwrap_or(""),
            tx.payment_type.as_str(),
            tx.status.as_str(),
            &tx.warranty_in_month.to_string(),
        ])?;
    }

    let data = wtr.into_inner().map_err(|e| DbError::Validation(e.to_string()))?;
    String::from_utf8(data).map_err(|e| DbError::Validation(e.to_string()))
}

pub fn import_full_backup(conn: &mut Connection, backup: &FullBackupData) -> DbResult<()> {
    let tx = conn.transaction()?;

    tx.execute_batch(
        "DELETE FROM transactions;
         DELETE FROM budgets;
         DELETE FROM bills_subscriptions;
         DELETE FROM debts;
         DELETE FROM tags;
         DELETE FROM goals;
         DELETE FROM shopping_items;
         DELETE FROM accounts;
         DELETE FROM categories;",
    )?;

    // 1. Categories
    for c in &backup.categories {
        tx.execute(
            "INSERT INTO categories (id, name, type, icon, color, parent_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![c.id, c.name, c.category_type.as_str(), c.icon, c.color, c.parent_id, c.created_at],
        )?;
    }

    // 2. Accounts
    for a in &backup.accounts {
        tx.execute(
            "INSERT INTO accounts (id, name, type, currency, balance, initial_balance, color, icon, is_archived, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                a.id,
                a.name,
                a.account_type.as_str(),
                a.currency,
                a.balance,
                a.initial_balance,
                a.color,
                a.icon,
                if a.is_archived { 1 } else { 0 },
                a.created_at,
                a.updated_at
            ],
        )?;
    }

    // 3. Tags
    for tg in &backup.tags {
        tx.execute(
            "INSERT INTO tags (id, name, color, note, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![tg.id, tg.name, tg.color, tg.note, tg.status.as_str(), tg.created_at],
        )?;
    }

    // 4. Transactions
    for t in &backup.transactions {
        let tag_ids_json = serde_json::to_string(&t.tag_ids).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
            "INSERT INTO transactions (
                id, account_id, to_account_id, category_id, type, amount, currency,
                date, time, payee, note, status, payment_type, warranty_in_month, tag_ids,
                debt_id, debt_role, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                t.id,
                t.account_id,
                t.to_account_id,
                t.category_id,
                t.tx_type.as_str(),
                t.amount,
                t.currency,
                t.date,
                t.time,
                t.payee,
                t.note,
                t.status.as_str(),
                t.payment_type.as_str(),
                t.warranty_in_month,
                tag_ids_json,
                t.debt_id,
                t.debt_role,
                t.created_at
            ],
        )?;
    }

    // 5. Budgets
    for b in &backup.budgets {
        let cat_ids_json = serde_json::to_string(&b.category_ids).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
            "INSERT INTO budgets (id, name, amount, currency, period, category_id, category_ids, start_date, end_date, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                b.id,
                b.name,
                b.amount,
                b.currency,
                b.period.as_str(),
                b.category_id,
                cat_ids_json,
                b.start_date,
                b.end_date,
                b.created_at
            ],
        )?;
    }

    // 6. Bills / Subscriptions
    for b in &backup.bills_subscriptions {
        let tag_ids_json = serde_json::to_string(&b.tag_ids).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
            "INSERT INTO bills_subscriptions (
                id, name, amount, currency, type, account_id, category_id, payee, frequency, next_date, next_time, auto_record, is_active, tag_ids, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                b.id,
                b.name,
                b.amount,
                b.currency,
                b.bill_type.as_str(),
                b.account_id,
                b.category_id,
                b.payee,
                b.frequency.as_str(),
                b.next_date,
                b.next_time,
                if b.auto_record { 1 } else { 0 },
                if b.is_active { 1 } else { 0 },
                tag_ids_json,
                b.created_at
            ],
        )?;
    }

    // 7. Debts
    for d in &backup.debts {
        tx.execute(
            "INSERT INTO debts (id, type, person_name, amount, currency, account_id, settled_amount, due_date, notes, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                d.id,
                d.debt_type.as_str(),
                d.person_name,
                d.amount,
                d.currency,
                d.account_id,
                d.settled_amount,
                d.due_date,
                d.notes,
                d.status.as_str(),
                d.created_at
            ],
        )?;
    }

    // 8. Goals
    for g in &backup.goals {
        tx.execute(
            "INSERT INTO goals (id, name, target_amount, current_amount, currency, deadline, color, icon, note, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                g.id,
                g.name,
                g.target_amount,
                g.current_amount,
                g.currency,
                g.deadline,
                g.color,
                g.icon,
                g.note,
                g.status.as_str(),
                g.created_at,
                g.updated_at
            ],
        )?;
    }

    // 9. Shopping Items
    for s in &backup.shopping_list {
        tx.execute(
            "INSERT INTO shopping_items (id, title, quantity, estimated_price, currency, category, note, is_checked, priority, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                s.id,
                s.title,
                s.quantity,
                s.estimated_price,
                s.currency,
                s.category,
                s.note,
                if s.is_checked { 1 } else { 0 },
                s.priority.as_str(),
                s.created_at,
                s.updated_at
            ],
        )?;
    }

    // 10. Settings
    for (k, v) in &backup.settings {
        if k.starts_with("gdrive_") || k.starts_with("sys_cache_") {
            continue;
        }
        tx.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![k, v],
        )?;
    }

    tx.commit()?;
    Ok(())
}
