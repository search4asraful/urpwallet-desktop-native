use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use chrono::Datelike;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_autostart::ManagerExt;

use crate::cron::{self, CronStatus, UpdateInfo};
use crate::db::models::*;
use crate::db::Database;
use crate::gdrive;
use crate::logic::{currency, metrics, safe_to_spend};

pub struct AppState {
    pub db: Database,
    pub cron_status: Arc<Mutex<CronStatus>>,
    pub update_info: Arc<Mutex<UpdateInfo>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExchangeRatesSnapshot {
    pub last_updated: String,
    pub rates: HashMap<String, f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardSnapshot {
    pub net_worth: metrics::NetWorthBreakdown,
    pub cash_flow: metrics::CashFlowSummary,
    pub safe_to_spend: safe_to_spend::SafeToSpendResult,
    pub monthly_trends: Vec<metrics::MonthlyTrend>,
    pub weekly_flow: Vec<metrics::WeeklyFlow>,
    pub category_breakdown: Vec<metrics::CategorySpendingItem>,
    pub recent_transactions: Vec<TransactionWithDetails>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSnapshot {
    pub accounts: Vec<Account>,
    pub categories: Vec<Category>,
    pub tags: Vec<Tag>,
    pub budgets: Vec<BudgetWithProgress>,
    pub bills: Vec<BillWithDetails>,
    pub debts: Vec<Debt>,
    pub goals: Vec<Goal>,
    pub shopping_list: Vec<ShoppingItem>,
    pub payees: Vec<String>,
    pub settings: HashMap<String, String>,
    pub db_path: String,
    pub export_path: String,
    pub exchange_rates: ExchangeRatesSnapshot,
    pub cron_status: CronStatus,
    pub update_info: UpdateInfo,
    pub dashboard: DashboardSnapshot,
    pub app_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportsData {
    pub year: i32,
    pub month: u32,
    pub account_id: Option<String>,
    pub cash_flow: metrics::CashFlowSummary,
    pub category_breakdown: Vec<metrics::CategorySpendingItem>,
    pub weekly_flow: Vec<metrics::WeeklyFlow>,
    pub monthly_trends: Vec<metrics::MonthlyTrend>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GDriveStateSnapshot {
    pub connected: bool,
    pub client_id: String,
    pub client_secret: String,
    pub auto_sync: String,
    pub retention_count: i32,
    pub last_backup_at: String,
    pub last_backup_error: String,
}

fn err_str(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[tauri::command]
pub fn get_app_snapshot(state: State<'_, AppState>) -> Result<AppSnapshot, String> {
    let db = &state.db;
    let raw_settings = db.get_all_settings().map_err(err_str)?;
    let mut settings: HashMap<String, String> = raw_settings.into_iter().collect();
    // Never send pin_hash to frontend
    settings.remove("pin_hash");

    let base_currency = settings
        .get("base_currency")
        .cloned()
        .unwrap_or_else(|| "BDT".to_string());

    let accounts = db.list_accounts(true).map_err(err_str)?;
    let categories = db.list_categories(None).map_err(err_str)?;
    let tags = db.list_tags(true).map_err(err_str)?;
    let budgets = db
        .list_budgets_with_progress(Some(&base_currency))
        .map_err(err_str)?;
    let bills = db.list_bills(false).map_err(err_str)?;
    let debts = db.list_debts(false).map_err(err_str)?;
    let goals = db.list_goals(None).map_err(err_str)?;
    let shopping_list = db.list_shopping_items().map_err(err_str)?;
    let payees = db.list_payees().map_err(err_str)?;

    let all_txs = db
        .list_transactions(&TransactionFilter {
            limit: Some(5000),
            ..Default::default()
        })
        .map_err(err_str)?;

    let today = chrono::Local::now().date_naive();
    let month_prefix = format!("{:04}-{:02}", today.year(), today.month());

    let net_worth = metrics::calculate_net_worth_breakdown(&accounts, &base_currency);
    let cash_flow = metrics::calculate_cash_flow(&all_txs, &month_prefix, &base_currency);
    let sts = safe_to_spend::calculate_safe_to_spend_in_currency(&budgets, today, &base_currency);
    let monthly_trends =
        metrics::calculate_monthly_trends(&all_txs, today.year(), today.month(), 6, &base_currency);
    let weekly_flow =
        metrics::calculate_weekly_flow(&all_txs, today.year(), today.month(), &base_currency);
    let category_breakdown =
        metrics::calculate_category_breakdown(&all_txs, &month_prefix, &base_currency);
    let recent_transactions = all_txs.into_iter().take(10).collect();

    let rates_cache = currency::get_cached_rates_snapshot();
    let last_updated_iso = chrono::DateTime::from_timestamp(rates_cache.time_last_update_unix as i64, 0)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_default();

    let cron_status = state.cron_status.lock().map(|s| s.clone()).unwrap_or_default();
    let update_info = state.update_info.lock().map(|u| u.clone()).unwrap_or_default();

    Ok(AppSnapshot {
        accounts,
        categories,
        tags,
        budgets,
        bills,
        debts,
        goals,
        shopping_list,
        payees,
        settings,
        db_path: db.path().to_string_lossy().to_string(),
        export_path: Database::get_configured_export_path()
            .to_string_lossy()
            .to_string(),
        exchange_rates: ExchangeRatesSnapshot {
            last_updated: last_updated_iso,
            rates: rates_cache.rates,
        },
        cron_status,
        update_info,
        dashboard: DashboardSnapshot {
            net_worth,
            cash_flow,
            safe_to_spend: sts,
            monthly_trends,
            weekly_flow,
            category_breakdown,
            recent_transactions,
        },
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

#[tauri::command]
pub fn get_reports_data(
    state: State<'_, AppState>,
    year: i32,
    month: u32,
    account_id: Option<String>,
) -> Result<ReportsData, String> {
    let db = &state.db;
    let base_currency = db
        .get_setting("base_currency")
        .map_err(err_str)?
        .unwrap_or_else(|| "BDT".to_string());

    let filter = TransactionFilter {
        account_id: account_id.clone().filter(|s| !s.is_empty()),
        limit: Some(10000),
        ..Default::default()
    };
    let txs = db.list_transactions(&filter).map_err(err_str)?;
    let month_prefix = format!("{:04}-{:02}", year, month);

    Ok(ReportsData {
        year,
        month,
        account_id,
        cash_flow: metrics::calculate_cash_flow(&txs, &month_prefix, &base_currency),
        category_breakdown: metrics::calculate_category_breakdown(&txs, &month_prefix, &base_currency),
        weekly_flow: metrics::calculate_weekly_flow(&txs, year, month, &base_currency),
        monthly_trends: metrics::calculate_monthly_trends(&txs, year, month, 6, &base_currency),
    })
}

// --- Transactions ---

#[tauri::command]
pub fn list_transactions(
    state: State<'_, AppState>,
    filter: TransactionFilter,
) -> Result<Vec<TransactionWithDetails>, String> {
    state.db.list_transactions(&filter).map_err(err_str)
}

#[tauri::command]
pub fn create_transaction(
    state: State<'_, AppState>,
    input: CreateTransactionInput,
) -> Result<TransactionWithDetails, String> {
    state.db.create_transaction(input).map_err(err_str)
}

#[tauri::command]
pub fn update_transaction(
    state: State<'_, AppState>,
    id: String,
    input: UpdateTransactionInput,
) -> Result<TransactionWithDetails, String> {
    state.db.update_transaction(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn delete_transaction(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_transaction(&id).map_err(err_str)
}

#[tauri::command]
pub fn delete_transactions_bulk(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, String> {
    state.db.delete_transactions_bulk(&ids).map_err(err_str)
}

// --- Accounts ---

#[tauri::command]
pub fn create_account(
    state: State<'_, AppState>,
    input: CreateAccountInput,
) -> Result<Account, String> {
    state.db.create_account(input).map_err(err_str)
}

#[tauri::command]
pub fn update_account(
    state: State<'_, AppState>,
    id: String,
    input: UpdateAccountInput,
) -> Result<Account, String> {
    state.db.update_account(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn delete_account(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_account(&id).map_err(err_str)
}

#[tauri::command]
pub fn recalculate_account_balance(
    state: State<'_, AppState>,
    id: String,
) -> Result<Account, String> {
    state.db.recalculate_account_balance(&id).map_err(err_str)
}

// --- Categories ---

#[tauri::command]
pub fn create_category(
    state: State<'_, AppState>,
    input: CreateCategoryInput,
) -> Result<Category, String> {
    state.db.create_category(input).map_err(err_str)
}

#[tauri::command]
pub fn update_category(
    state: State<'_, AppState>,
    id: String,
    input: UpdateCategoryInput,
) -> Result<Category, String> {
    state.db.update_category(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn delete_category(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_category(&id).map_err(err_str)
}

// --- Tags ---

#[tauri::command]
pub fn create_tag(state: State<'_, AppState>, input: CreateTagInput) -> Result<Tag, String> {
    state.db.create_tag(input).map_err(err_str)
}

#[tauri::command]
pub fn update_tag(
    state: State<'_, AppState>,
    id: String,
    input: UpdateTagInput,
) -> Result<Tag, String> {
    state.db.update_tag(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn delete_tag(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_tag(&id).map_err(err_str)
}

// --- Budgets ---

#[tauri::command]
pub fn create_budget(
    state: State<'_, AppState>,
    input: CreateBudgetInput,
) -> Result<Budget, String> {
    state.db.create_budget(input).map_err(err_str)
}

#[tauri::command]
pub fn update_budget(
    state: State<'_, AppState>,
    id: String,
    input: UpdateBudgetInput,
) -> Result<Budget, String> {
    state.db.update_budget(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn delete_budget(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_budget(&id).map_err(err_str)
}

// --- Bills & Subscriptions ---

#[tauri::command]
pub fn create_bill(
    state: State<'_, AppState>,
    input: CreateBillInput,
) -> Result<BillSubscription, String> {
    state.db.create_bill(input).map_err(err_str)
}

#[tauri::command]
pub fn update_bill(
    state: State<'_, AppState>,
    id: String,
    input: UpdateBillInput,
) -> Result<BillSubscription, String> {
    state.db.update_bill(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn delete_bill(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_bill(&id).map_err(err_str)
}

#[tauri::command]
pub fn execute_bill_payment(
    state: State<'_, AppState>,
    id: String,
) -> Result<TransactionWithDetails, String> {
    state.db.execute_bill_payment(&id).map_err(err_str)
}

#[tauri::command]
pub fn settle_overdue_bill(state: State<'_, AppState>, id: String) -> Result<usize, String> {
    state.db.settle_overdue_bill(&id).map_err(err_str)
}

#[tauri::command]
pub fn run_bills_cron_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    Ok(cron::run_bills_cron(&app, &state.db, &state.cron_status))
}

// --- Goals ---

#[tauri::command]
pub fn create_goal(state: State<'_, AppState>, input: CreateGoalInput) -> Result<Goal, String> {
    state.db.create_goal(input).map_err(err_str)
}

#[tauri::command]
pub fn update_goal(
    state: State<'_, AppState>,
    id: String,
    input: UpdateGoalInput,
) -> Result<Goal, String> {
    state.db.update_goal(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn add_goal_contribution(
    state: State<'_, AppState>,
    id: String,
    amount: f64,
) -> Result<Goal, String> {
    state.db.add_goal_contribution(&id, amount).map_err(err_str)
}

#[tauri::command]
pub fn delete_goal(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_goal(&id).map_err(err_str)
}

// --- Debts & Loans ---

#[tauri::command]
pub fn create_debt(state: State<'_, AppState>, input: CreateDebtInput) -> Result<Debt, String> {
    state.db.create_debt(input).map_err(err_str)
}

#[tauri::command]
pub fn update_debt(
    state: State<'_, AppState>,
    id: String,
    input: UpdateDebtInput,
) -> Result<Debt, String> {
    state.db.update_debt(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn record_debt_payment(
    state: State<'_, AppState>,
    id: String,
    amount: f64,
    account_id: Option<String>,
) -> Result<Debt, String> {
    state
        .db
        .record_debt_payment(&id, amount, account_id.as_deref())
        .map_err(err_str)
}

#[tauri::command]
pub fn delete_debt(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_debt(&id).map_err(err_str)
}

// --- Shopping List ---

#[tauri::command]
pub fn create_shopping_item(
    state: State<'_, AppState>,
    input: CreateShoppingInput,
) -> Result<ShoppingItem, String> {
    state.db.create_shopping_item(input).map_err(err_str)
}

#[tauri::command]
pub fn update_shopping_item(
    state: State<'_, AppState>,
    id: String,
    input: UpdateShoppingInput,
) -> Result<ShoppingItem, String> {
    state.db.update_shopping_item(&id, input).map_err(err_str)
}

#[tauri::command]
pub fn toggle_shopping_item(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShoppingItem, String> {
    state.db.toggle_shopping_item(&id).map_err(err_str)
}

#[tauri::command]
pub fn clear_checked_shopping_items(state: State<'_, AppState>) -> Result<usize, String> {
    state.db.clear_checked_shopping_items().map_err(err_str)
}

#[tauri::command]
pub fn delete_shopping_item(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_shopping_item(&id).map_err(err_str)
}

// --- Settings, Security, Paths, Autostart, IO ---

#[tauri::command]
pub fn set_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.db.set_setting(&key, &value).map_err(err_str)
}

#[tauri::command]
pub fn set_autostart(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    let autolaunch = app.autolaunch();
    if enabled {
        autolaunch.enable().map_err(err_str)?;
    } else {
        let _ = autolaunch.disable();
    }
    state
        .db
        .set_setting("autostart_enabled", if enabled { "true" } else { "false" })
        .map_err(err_str)?;
    Ok(enabled)
}

#[tauri::command]
pub fn get_autostart_status(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(err_str)
}

#[tauri::command]
pub fn verify_master_pin(state: State<'_, AppState>, pin: String) -> Result<bool, String> {
    state.db.verify_master_pin(&pin).map_err(err_str)
}

#[tauri::command]
pub fn set_master_pin(state: State<'_, AppState>, pin: String) -> Result<(), String> {
    state.db.set_master_pin(&pin).map_err(err_str)
}

#[tauri::command]
pub fn disable_master_pin(
    state: State<'_, AppState>,
    current_pin: String,
) -> Result<(), String> {
    state.db.disable_master_pin(&current_pin).map_err(err_str)
}

#[tauri::command]
pub fn refresh_exchange_rates_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ExchangeRatesSnapshot, String> {
    currency::fetch_and_update_exchange_rates()?;
    let cache = currency::get_cached_rates_snapshot();
    let last_updated_iso = chrono::DateTime::from_timestamp(cache.time_last_update_unix as i64, 0)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_default();
    if let Ok(mut st) = state.cron_status.lock() {
        st.last_rates_check = Some(chrono::Local::now().format("%Y-%m-%d %H:%M").to_string());
    }
    let _ = app.emit("rates-updated", "ok");
    Ok(ExchangeRatesSnapshot {
        last_updated: last_updated_iso,
        rates: cache.rates,
    })
}

#[tauri::command]
pub fn pick_database_path(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let current = state.db.path();
    let mut dialog = rfd::FileDialog::new()
        .set_title("Select SQLite Database File")
        .add_filter("SQLite Database", &["db", "sqlite", "sqlite3"]);
    if let Some(parent) = current.parent() {
        dialog = dialog.set_directory(parent);
    }
    Ok(dialog.save_file().map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn switch_database(
    state: State<'_, AppState>,
    new_path: String,
    copy_existing: bool,
) -> Result<(), String> {
    state
        .db
        .switch_database(PathBuf::from(new_path), copy_existing)
        .map_err(err_str)
}

#[tauri::command]
pub fn reset_default_database(state: State<'_, AppState>) -> Result<(), String> {
    state.db.reset_default_database().map_err(err_str)
}

#[tauri::command]
pub fn pick_export_path() -> Result<Option<String>, String> {
    let current = Database::get_configured_export_path();
    let dialog = rfd::FileDialog::new()
        .set_title("Select Export Directory")
        .set_directory(&current);
    Ok(dialog.pick_folder().map(|p| {
        let _ = Database::set_configured_export_path(&p);
        p.to_string_lossy().to_string()
    }))
}

#[tauri::command]
pub fn reset_default_export_path() -> Result<String, String> {
    Database::reset_default_export_path().map_err(err_str)?;
    Ok(Database::get_configured_export_path()
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
pub fn export_json_backup(state: State<'_, AppState>) -> Result<String, String> {
    let backup = state.db.export_full_backup().map_err(err_str)?;
    let export_dir = Database::get_configured_export_path();
    std::fs::create_dir_all(&export_dir).map_err(err_str)?;
    let ts = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let default_name = format!("urpwallet_backup_{ts}.json");

    let target = rfd::FileDialog::new()
        .set_title("Export JSON Backup")
        .set_directory(&export_dir)
        .set_file_name(&default_name)
        .add_filter("JSON Backup", &["json"])
        .save_file();

    match target {
        Some(path) => {
            let json = serde_json::to_string_pretty(&backup).map_err(err_str)?;
            std::fs::write(&path, json).map_err(err_str)?;
            Ok(path.to_string_lossy().to_string())
        }
        None => Err("Export cancelled".to_string()),
    }
}

#[tauri::command]
pub fn import_json_backup(state: State<'_, AppState>) -> Result<String, String> {
    let export_dir = Database::get_configured_export_path();
    let target = rfd::FileDialog::new()
        .set_title("Import JSON Backup")
        .set_directory(&export_dir)
        .add_filter("JSON Backup", &["json"])
        .pick_file();

    match target {
        Some(path) => {
            let content = std::fs::read_to_string(&path).map_err(err_str)?;
            let backup: FullBackupData = serde_json::from_str(&content).map_err(err_str)?;
            state.db.import_full_backup(&backup).map_err(err_str)?;
            Ok(path.to_string_lossy().to_string())
        }
        None => Err("Import cancelled".to_string()),
    }
}

#[tauri::command]
pub fn export_csv_transactions(state: State<'_, AppState>) -> Result<String, String> {
    let csv_data = state.db.export_transactions_csv().map_err(err_str)?;
    let export_dir = Database::get_configured_export_path();
    std::fs::create_dir_all(&export_dir).map_err(err_str)?;
    let ts = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let default_name = format!("urpwallet_transactions_{ts}.csv");

    let target = rfd::FileDialog::new()
        .set_title("Export Transactions CSV")
        .set_directory(&export_dir)
        .set_file_name(&default_name)
        .add_filter("CSV", &["csv"])
        .save_file();

    match target {
        Some(path) => {
            std::fs::write(&path, csv_data).map_err(err_str)?;
            Ok(path.to_string_lossy().to_string())
        }
        None => Err("Export cancelled".to_string()),
    }
}

#[tauri::command]
pub fn reset_and_seed_demo(state: State<'_, AppState>) -> Result<(), String> {
    state.db.reset_and_seed_demo().map_err(err_str)
}

#[tauri::command]
pub fn check_updates_now(state: State<'_, AppState>) -> Result<UpdateInfo, String> {
    let info = cron::check_latest_release(env!("CARGO_PKG_VERSION"));
    if let Ok(mut guard) = state.update_info.lock() {
        *guard = info.clone();
    }
    Ok(info)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    webbrowser::open(&url).map_err(err_str)
}

// --- Google Drive Sync ---

#[tauri::command]
pub fn get_gdrive_state(state: State<'_, AppState>) -> GDriveStateSnapshot {
    let s = gdrive::load_settings(&state.db);
    GDriveStateSnapshot {
        connected: !s.refresh_token.is_empty(),
        client_id: s.client_id,
        client_secret: s.client_secret,
        auto_sync: if s.auto_backup { s.frequency } else { "manual".to_string() },
        retention_count: s.retention_count,
        last_backup_at: s.last_backup_time,
        last_backup_error: s.last_backup_error,
    }
}

#[tauri::command]
pub fn save_gdrive_settings(
    state: State<'_, AppState>,
    client_id: String,
    client_secret: String,
    auto_sync: String,
    retention_count: i32,
) -> Result<(), String> {
    let auto_backup = auto_sync != "manual";
    gdrive::save_config(
        &state.db,
        &client_id,
        &client_secret,
        auto_backup,
        &auto_sync,
        retention_count,
    )
}

#[tauri::command]
pub fn start_gdrive_oauth(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let s = gdrive::load_settings(&state.db);
    if s.client_id.trim().is_empty() || s.client_secret.trim().is_empty() {
        return Err("Client ID and Client Secret are required".to_string());
    }
    let (port, rx) = gdrive::start_oauth_listener(9008)?;
    let redirect_uri = format!("http://127.0.0.1:{port}");
    let url = gdrive::build_auth_url(&s.client_id, &redirect_uri);
    let db_clone = state.db.clone();
    let app_clone = app.clone();
    let cid = s.client_id.clone();
    let csec = s.client_secret.clone();

    std::thread::spawn(move || {
        match rx.recv_timeout(std::time::Duration::from_secs(300)) {
            Ok(Ok(code)) => {
                match gdrive::exchange_code_for_tokens(&db_clone, &code, &cid, &csec, &redirect_uri) {
                    Ok(_) => {
                        let _ = app_clone.emit("gdrive-updated", "connected");
                    }
                    Err(e) => {
                        let _ = app_clone.emit("gdrive-oauth-error", e);
                    }
                }
            }
            Ok(Err(e)) => {
                let _ = app_clone.emit("gdrive-oauth-error", e);
            }
            Err(_) => {
                let _ = app_clone.emit("gdrive-oauth-error", "OAuth authorization timed out");
            }
        }
    });

    webbrowser::open(&url).map_err(err_str)?;
    Ok(url)
}

#[tauri::command]
pub fn exchange_gdrive_code(
    state: State<'_, AppState>,
    code: String,
) -> Result<(), String> {
    let s = gdrive::load_settings(&state.db);
    if s.client_id.trim().is_empty() || s.client_secret.trim().is_empty() {
        return Err("Client ID and Client Secret are required".to_string());
    }
    gdrive::exchange_code_for_tokens(
        &state.db,
        &code,
        &s.client_id,
        &s.client_secret,
        "http://127.0.0.1:9008",
    )?;
    Ok(())
}

#[tauri::command]
pub fn disconnect_gdrive(state: State<'_, AppState>) -> Result<(), String> {
    gdrive::disconnect(&state.db)
}

#[tauri::command]
pub fn gdrive_upload_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<gdrive::BackupFileInfo, String> {
    let info = gdrive::upload_backup(&state.db)?;
    let _ = app.emit("gdrive-updated", "uploaded");
    Ok(info)
}

#[tauri::command]
pub fn gdrive_list_backups(
    state: State<'_, AppState>,
) -> Result<Vec<gdrive::BackupFileInfo>, String> {
    gdrive::list_backups(&state.db)
}

#[tauri::command]
pub fn gdrive_restore_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    file_id: String,
) -> Result<(), String> {
    gdrive::restore_backup(&file_id, &state.db)?;
    let _ = app.emit("data-updated", "gdrive_restore");
    Ok(())
}

#[tauri::command]
pub fn gdrive_delete_backup(
    state: State<'_, AppState>,
    file_id: String,
) -> Result<(), String> {
    gdrive::delete_backup(&file_id, &state.db)
}
