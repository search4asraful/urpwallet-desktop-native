#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;

use urpwallet::commands::{self, AppState};
use urpwallet::cron::{self, CronStatus, UpdateInfo};
use urpwallet::db::Database;
use urpwallet::logic::currency;
use urpwallet::single_instance::{self, AcquireResult};

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    let start_minimized = std::env::args().any(|a| a == "--minimized" || a == "--background");

    let instance_guard = match single_instance::acquire(
        &single_instance::default_port_file(),
        !start_minimized,
    ) {
        Ok(AcquireResult::SecondaryNotified) => return,
        Ok(AcquireResult::Primary(guard)) => Some(guard),
        Err(err) => {
            eprintln!("Warning: single-instance lock failed: {err}");
            None
        }
    };

    let db = Database::open_default().expect("Failed to initialize urpwallet SQLite database");
    currency::load_cached_exchange_rates();

    let cron_status = Arc::new(Mutex::new(CronStatus::default()));
    let update_info = Arc::new(Mutex::new(UpdateInfo {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        ..Default::default()
    }));

    let db_for_setup = db.clone();
    let cron_for_setup = cron_status.clone();
    let update_for_setup = update_info.clone();

    let db_for_window = db.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .manage(AppState {
            db,
            cron_status,
            update_info,
        })
        .setup(move |app| {
            // 0. Start single-instance wakeup listener
            if let Some(mut guard) = instance_guard {
                let app_handle_instance = app.handle().clone();
                guard.start_listener(move || {
                    show_main_window(&app_handle_instance);
                });
                app.manage(guard);
            }

            // 1. Hide window if launched with --minimized (autostart background mode)
            if start_minimized
                && let Some(win) = app.get_webview_window("main")
            {
                let _ = win.hide();
            }

            // 2. Build System Tray
            let open_item = MenuItem::with_id(app, "open", "Open urpwallet", true, None::<&str>)?;
            let sync_item =
                MenuItem::with_id(app, "sync", "Run Bills & Sync Now", true, None::<&str>)?;
            let lock_item = MenuItem::with_id(app, "lock", "Lock App", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit urpwallet", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &sync_item, &lock_item, &quit_item])?;

            let icon_bytes = include_bytes!("../assets/icon-256.png");
            let tray_icon = tauri::image::Image::from_bytes(icon_bytes)
                .unwrap_or_else(|_| app.default_window_icon().unwrap().clone());

            let app_handle_menu = app.handle().clone();
            let db_menu = db_for_setup.clone();
            let cron_menu = cron_for_setup.clone();

            let _tray = TrayIconBuilder::new()
                .icon(tray_icon)
                .tooltip("urpwallet — Personal Finance")
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => {
                        show_main_window(app);
                    }
                    "sync" => {
                        let app_c = app_handle_menu.clone();
                        let db_c = db_menu.clone();
                        let cron_c = cron_menu.clone();
                        std::thread::spawn(move || {
                            cron::run_bills_cron(&app_c, &db_c, &cron_c);
                            cron::run_rates_cron(&app_c, &cron_c, true);
                            cron::run_gdrive_cron(&app_c, &db_c, &cron_c);
                        });
                    }
                    "lock" => {
                        let _ = app.emit("lock-app", "tray");
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // 3. Start persistent background cron service
            cron::start_cron_service(
                app.handle().clone(),
                db_for_setup,
                cron_for_setup,
                update_for_setup,
            );

            Ok(())
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let minimize_to_tray = db_for_window
                    .get_setting("minimize_to_tray")
                    .ok()
                    .flatten()
                    .map(|v| v != "false")
                    .unwrap_or(true);

                if minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.emit("window-hidden", "tray");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_snapshot,
            commands::get_reports_data,
            commands::list_transactions,
            commands::create_transaction,
            commands::update_transaction,
            commands::delete_transaction,
            commands::delete_transactions_bulk,
            commands::create_account,
            commands::update_account,
            commands::delete_account,
            commands::recalculate_account_balance,
            commands::create_category,
            commands::update_category,
            commands::delete_category,
            commands::create_tag,
            commands::update_tag,
            commands::delete_tag,
            commands::create_budget,
            commands::update_budget,
            commands::delete_budget,
            commands::create_bill,
            commands::update_bill,
            commands::delete_bill,
            commands::execute_bill_payment,
            commands::settle_overdue_bill,
            commands::run_bills_cron_now,
            commands::create_goal,
            commands::update_goal,
            commands::add_goal_contribution,
            commands::delete_goal,
            commands::create_debt,
            commands::update_debt,
            commands::record_debt_payment,
            commands::delete_debt,
            commands::create_shopping_item,
            commands::update_shopping_item,
            commands::toggle_shopping_item,
            commands::clear_checked_shopping_items,
            commands::delete_shopping_item,
            commands::set_setting,
            commands::set_autostart,
            commands::get_autostart_status,
            commands::verify_master_pin,
            commands::set_master_pin,
            commands::disable_master_pin,
            commands::refresh_exchange_rates_now,
            commands::pick_database_path,
            commands::switch_database,
            commands::reset_default_database,
            commands::pick_export_path,
            commands::reset_default_export_path,
            commands::export_json_backup,
            commands::import_json_backup,
            commands::export_csv_transactions,
            commands::reset_and_seed_demo,
            commands::check_updates_now,
            commands::open_external_url,
            commands::get_gdrive_state,
            commands::save_gdrive_settings,
            commands::start_gdrive_oauth,
            commands::exchange_gdrive_code,
            commands::disconnect_gdrive,
            commands::gdrive_upload_now,
            commands::gdrive_list_backups,
            commands::gdrive_restore_backup,
            commands::gdrive_delete_backup,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
