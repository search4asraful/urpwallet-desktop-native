use rusqlite::{params, Connection, OptionalExtension};
use chrono::{Datelike, Days, Local, Months, NaiveDate, Utc};
use uuid::Uuid;
use crate::db::error::{DbError, DbResult};
use crate::db::models::{
    BillFrequency, BillSubscription, BillWithDetails, CreateBillInput, CreateTransactionInput,
    TransactionType, TransactionWithDetails, UpdateBillInput,
};
use crate::db::repository::transactions::create_transaction;

pub fn map_bill_row(row: &rusqlite::Row) -> rusqlite::Result<BillSubscription> {
    let bill_type_str: String = row.get("type")?;
    let bill_type = TransactionType::from_str_val(&bill_type_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e))))?;

    let freq_str: String = row.get("frequency")?;
    let frequency = BillFrequency::from_str_val(&freq_str)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e))))?;

    let auto_record_int: i32 = row.get("auto_record")?;
    let is_active_int: i32 = row.get("is_active")?;
    let tag_ids_raw: String = row.get("tag_ids").unwrap_or_else(|_| "[]".to_string());
    let tag_ids: Vec<String> = serde_json::from_str(&tag_ids_raw).unwrap_or_default();

    Ok(BillSubscription {
        id: row.get("id")?,
        name: row.get("name")?,
        amount: row.get("amount")?,
        currency: row.get("currency").unwrap_or_else(|_| "BDT".to_string()),
        bill_type,
        account_id: row.get("account_id")?,
        category_id: row.get("category_id")?,
        payee: row.get("payee")?,
        frequency,
        next_date: row.get("next_date")?,
        next_time: row.get("next_time").unwrap_or(None),
        auto_record: auto_record_int != 0,
        is_active: is_active_int != 0,
        tag_ids,
        created_at: row.get("created_at")?,
    })
}

pub fn create_bill(conn: &Connection, input: CreateBillInput) -> DbResult<BillSubscription> {
    if input.amount <= 0.0 {
        return Err(DbError::Validation("Bill amount must be greater than zero".into()));
    }

    let id = input.id.unwrap_or_else(|| format!("plan_{}", &Uuid::new_v4().to_string()[..8]));
    let now = Utc::now().to_rfc3339();
    let currency = input.currency.unwrap_or_else(|| {
        conn.query_row(
            "SELECT currency FROM accounts WHERE id = ?1",
            params![input.account_id],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "BDT".to_string())
    });
    let bill_type = input.bill_type.unwrap_or(TransactionType::Expense);
    let frequency = input.frequency.unwrap_or(BillFrequency::Monthly);
    let next_time = input.next_time.or_else(|| Some("09:00".to_string()));
    let auto_record = input.auto_record.unwrap_or(false);
    let is_active = input.is_active.unwrap_or(true);
    let tag_ids_json = serde_json::to_string(&input.tag_ids).unwrap_or_else(|_| "[]".to_string());

    conn.execute(
        "INSERT INTO bills_subscriptions (
            id, name, amount, currency, type, account_id, category_id, payee, frequency, next_date, next_time, auto_record, is_active, tag_ids, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            id,
            input.name,
            input.amount,
            currency,
            bill_type.as_str(),
            input.account_id,
            input.category_id,
            input.payee,
            frequency.as_str(),
            input.next_date,
            next_time,
            if auto_record { 1 } else { 0 },
            if is_active { 1 } else { 0 },
            tag_ids_json,
            now
        ],
    )?;

    get_bill(conn, &id)
}

pub fn get_bill(conn: &Connection, id: &str) -> DbResult<BillSubscription> {
    let mut stmt = conn.prepare(
        "SELECT id, name, amount, currency, type, account_id, category_id, payee, frequency, next_date, next_time, auto_record, is_active, tag_ids, created_at
         FROM bills_subscriptions WHERE id = ?1",
    )?;

    let bill = stmt
        .query_row(params![id], map_bill_row)
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("Bill/Subscription not found: {id}")))?;

    Ok(bill)
}

pub fn list_bills(conn: &Connection, active_only: bool) -> DbResult<Vec<BillWithDetails>> {
    let sql = if active_only {
        "SELECT 
            b.id, b.name, b.amount, b.currency, b.type, b.account_id, b.category_id, b.payee, b.frequency, b.next_date, b.next_time, b.auto_record, b.is_active, b.tag_ids, b.created_at,
            a.name as account_name,
            c.name as category_name, c.color as category_color, c.icon as category_icon
         FROM bills_subscriptions b
         LEFT JOIN accounts a ON b.account_id = a.id
         LEFT JOIN categories c ON b.category_id = c.id
         WHERE b.is_active = 1
         ORDER BY b.next_date ASC"
    } else {
        "SELECT 
            b.id, b.name, b.amount, b.currency, b.type, b.account_id, b.category_id, b.payee, b.frequency, b.next_date, b.next_time, b.auto_record, b.is_active, b.tag_ids, b.created_at,
            a.name as account_name,
            c.name as category_name, c.color as category_color, c.icon as category_icon
         FROM bills_subscriptions b
         LEFT JOIN accounts a ON b.account_id = a.id
         LEFT JOIN categories c ON b.category_id = c.id
         ORDER BY b.is_active DESC, b.next_date ASC"
    };

    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        let bill = map_bill_row(row)?;
        let account_name: Option<String> = row.get("account_name")?;
        let category_name: Option<String> = row.get("category_name")?;
        let category_color: Option<String> = row.get("category_color")?;
        let category_icon: Option<String> = row.get("category_icon")?;

        Ok(BillWithDetails {
            bill,
            account_name,
            category_name,
            category_color,
            category_icon,
        })
    })?;

    let mut list = Vec::new();
    for r in rows {
        list.push(r?);
    }
    Ok(list)
}

pub fn update_bill(conn: &Connection, id: &str, input: UpdateBillInput) -> DbResult<BillSubscription> {
    let current = get_bill(conn, id)?;

    let name = input.name.unwrap_or(current.name);
    let amount = input.amount.unwrap_or(current.amount);
    let currency = input.currency.unwrap_or(current.currency);
    let bill_type = input.bill_type.unwrap_or(current.bill_type);
    let account_id = input.account_id.unwrap_or(current.account_id);
    let category_id = match input.category_id {
        Some(val) => val,
        None => current.category_id,
    };
    let payee = match input.payee {
        Some(val) => val,
        None => current.payee,
    };
    let frequency = input.frequency.unwrap_or(current.frequency);
    let next_date = input.next_date.unwrap_or(current.next_date);
    let next_time = match input.next_time {
        Some(val) => val,
        None => current.next_time,
    };
    let auto_record = input.auto_record.unwrap_or(current.auto_record);
    let is_active = input.is_active.unwrap_or(current.is_active);
    let tag_ids = input.tag_ids.unwrap_or(current.tag_ids);
    let tag_ids_json = serde_json::to_string(&tag_ids).unwrap_or_else(|_| "[]".to_string());

    conn.execute(
        "UPDATE bills_subscriptions SET
            name = ?1,
            amount = ?2,
            currency = ?3,
            type = ?4,
            account_id = ?5,
            category_id = ?6,
            payee = ?7,
            frequency = ?8,
            next_date = ?9,
            next_time = ?10,
            auto_record = ?11,
            is_active = ?12,
            tag_ids = ?13
         WHERE id = ?14",
        params![
            name,
            amount,
            currency,
            bill_type.as_str(),
            account_id,
            category_id,
            payee,
            frequency.as_str(),
            next_date,
            next_time,
            if auto_record { 1 } else { 0 },
            if is_active { 1 } else { 0 },
            tag_ids_json,
            id
        ],
    )?;

    get_bill(conn, id)
}

pub fn delete_bill(conn: &Connection, id: &str) -> DbResult<()> {
    let rows = conn.execute("DELETE FROM bills_subscriptions WHERE id = ?1", params![id])?;
    if rows == 0 {
        return Err(DbError::NotFound(format!("Bill not found: {id}")));
    }
    Ok(())
}

pub fn calculate_next_date(current_date_str: &str, freq: BillFrequency) -> String {
    let parsed = NaiveDate::parse_from_str(current_date_str, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());

    let next = match freq {
        BillFrequency::Daily => parsed.checked_add_days(Days::new(1)).unwrap_or(parsed),
        BillFrequency::Weekly => parsed.checked_add_days(Days::new(7)).unwrap_or(parsed),
        BillFrequency::Monthly => parsed.checked_add_months(Months::new(1)).unwrap_or_else(|| {
            // Fallback for end-of-month rollover (e.g. Jan 31 -> Feb 28)
            let (year, month) = if parsed.month() == 12 {
                (parsed.year() + 1, 1)
            } else {
                (parsed.year(), parsed.month() + 1)
            };
            NaiveDate::from_ymd_opt(year, month, 28).unwrap_or(parsed)
        }),
        BillFrequency::Yearly => {
            NaiveDate::from_ymd_opt(parsed.year() + 1, parsed.month(), parsed.day())
                .unwrap_or_else(|| NaiveDate::from_ymd_opt(parsed.year() + 1, parsed.month(), 28).unwrap_or(parsed))
        }
    };

    next.format("%Y-%m-%d").to_string()
}

pub fn execute_bill_payment(
    conn: &mut Connection,
    id: &str,
) -> DbResult<TransactionWithDetails> {
    let bill = get_bill(conn, id)?;
    let today = Utc::now().format("%Y-%m-%d").to_string();
    let current_time = Utc::now().format("%H:%M").to_string();

    let payee_name = bill.payee.clone().unwrap_or_else(|| bill.name.clone());
    let note = format!("Recurring: {}", bill.name);

    // 1. Log transaction and adjust balance
    let tx = create_transaction(
        conn,
        CreateTransactionInput {
            id: None,
            account_id: bill.account_id.clone(),
            to_account_id: None,
            category_id: bill.category_id.clone(),
            tx_type: bill.bill_type,
            amount: bill.amount,
            currency: Some(bill.currency.clone()),
            date: Some(today),
            time: Some(current_time),
            payee: Some(payee_name),
            note: Some(note),
            status: None,
            payment_type: None,
            warranty_in_month: None,
            tag_ids: bill.tag_ids.clone(),
            debt_id: None,
            debt_role: None,
        },
    )?;

    // 2. Advance next_date in bills_subscriptions
    let next_date_str = calculate_next_date(&bill.next_date, bill.frequency);
    conn.execute(
        "UPDATE bills_subscriptions SET next_date = ?1 WHERE id = ?2",
        params![next_date_str, id],
    )?;

    Ok(tx)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AutoRecordedBillResult {
    pub bill_id: String,
    pub bill_name: String,
    pub amount: f64,
    pub currency: String,
    pub occurrences: usize,
}

/// Settles all overdue occurrences (up to today) for a given bill, recording a transaction for each missed date.
pub fn settle_overdue_bill(conn: &mut Connection, id: &str) -> DbResult<usize> {
    let mut bill = get_bill(conn, id)?;
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut count = 0usize;

    // Safety cap at 60 occurrences to prevent infinite loops on malformed dates
    while bill.next_date <= today && count < 60 {
        let payee_name = bill.payee.clone().unwrap_or_else(|| bill.name.clone());
        let note = format!("Recurring (Settled): {}", bill.name);
        let time_str = bill.next_time.clone().unwrap_or_else(|| "09:00".to_string());

        create_transaction(
            conn,
            CreateTransactionInput {
                id: None,
                account_id: bill.account_id.clone(),
                to_account_id: None,
                category_id: bill.category_id.clone(),
                tx_type: bill.bill_type,
                amount: bill.amount,
                currency: Some(bill.currency.clone()),
                date: Some(bill.next_date.clone()),
                time: Some(time_str),
                payee: Some(payee_name),
                note: Some(note),
                status: None,
                payment_type: None,
                warranty_in_month: None,
                tag_ids: bill.tag_ids.clone(),
                debt_id: None,
                debt_role: None,
            },
        )?;

        let next_d = calculate_next_date(&bill.next_date, bill.frequency);
        if next_d == bill.next_date {
            break;
        }
        conn.execute(
            "UPDATE bills_subscriptions SET next_date = ?1 WHERE id = ?2",
            params![next_d, id],
        )?;
        bill.next_date = next_d;
        count += 1;
    }

    Ok(count)
}

/// Cron-job worker: processes all active `auto_record` bills whose `next_date` + `next_time` is due now.
pub fn process_due_auto_bills(conn: &mut Connection) -> DbResult<Vec<AutoRecordedBillResult>> {
    let now_local = Local::now();
    let today = now_local.format("%Y-%m-%d").to_string();
    let now_time = now_local.format("%H:%M").to_string();

    let bills = list_bills(conn, true)?;
    let mut results = Vec::new();

    for details in bills {
        let mut bill = details.bill;
        if !bill.auto_record || !bill.is_active {
            continue;
        }

        let mut occurrences = 0usize;
        while occurrences < 60 {
            let due_time = bill.next_time.as_deref().unwrap_or("09:00");
            let is_due = bill.next_date < today || (bill.next_date == today && due_time <= now_time.as_str());
            if !is_due {
                break;
            }

            let payee_name = bill.payee.clone().unwrap_or_else(|| bill.name.clone());
            let note = format!("Auto-recorded: {}", bill.name);

            create_transaction(
                conn,
                CreateTransactionInput {
                    id: None,
                    account_id: bill.account_id.clone(),
                    to_account_id: None,
                    category_id: bill.category_id.clone(),
                    tx_type: bill.bill_type,
                    amount: bill.amount,
                    currency: Some(bill.currency.clone()),
                    date: Some(bill.next_date.clone()),
                    time: Some(due_time.to_string()),
                    payee: Some(payee_name),
                    note: Some(note),
                    status: None,
                    payment_type: None,
                    warranty_in_month: None,
                    tag_ids: bill.tag_ids.clone(),
                    debt_id: None,
                    debt_role: None,
                },
            )?;

            let next_d = calculate_next_date(&bill.next_date, bill.frequency);
            if next_d == bill.next_date {
                break;
            }
            conn.execute(
                "UPDATE bills_subscriptions SET next_date = ?1 WHERE id = ?2",
                params![next_d, bill.id],
            )?;
            bill.next_date = next_d;
            occurrences += 1;
        }

        if occurrences > 0 {
            results.push(AutoRecordedBillResult {
                bill_id: bill.id,
                bill_name: bill.name,
                amount: bill.amount,
                currency: bill.currency,
                occurrences,
            });
        }
    }

    Ok(results)
}
