use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use chrono::Timelike;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use crate::db::Database;
use crate::gdrive;
use crate::logic::currency;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_url: Option<String>,
    pub has_update: bool,
    pub checked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CronStatus {
    pub last_bills_check: Option<String>,
    pub last_rates_check: Option<String>,
    pub last_gdrive_check: Option<String>,
    pub auto_bills_recorded_count: usize,
}

pub fn check_latest_release(current_version: &str) -> UpdateInfo {
    let mut info = UpdateInfo {
        current_version: current_version.to_string(),
        latest_version: None,
        release_url: None,
        has_update: false,
        checked_at: Some(chrono::Utc::now().to_rfc3339()),
    };

    #[derive(Deserialize)]
    struct GhRelease {
        tag_name: String,
        html_url: String,
    }

    let url = "https://api.github.com/repos/search4asraful/urpwallet-desktop-native/releases/latest";
    if let Ok(res) = ureq::get(url)
        .set("User-Agent", "urpwallet-desktop")
        .timeout(Duration::from_secs(10))
        .call()
        && let Ok(rel) = res.into_json::<GhRelease>()
    {
        let clean_latest = rel.tag_name.trim_start_matches('v').to_string();
        let clean_current = current_version.trim_start_matches('v');
        let has_update = is_newer_version(&clean_latest, clean_current);
        info.latest_version = Some(clean_latest);
        info.release_url = Some(rel.html_url);
        info.has_update = has_update;
    }

    info
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let parse = |s: &str| -> Vec<u32> {
        s.split('.')
            .filter_map(|p| p.split('-').next()?.parse::<u32>().ok())
            .collect()
    };
    let l = parse(latest);
    let c = parse(current);
    let len = l.len().max(c.len());
    for i in 0..len {
        let lv = *l.get(i).unwrap_or(&0);
        let cv = *c.get(i).unwrap_or(&0);
        if lv > cv {
            return true;
        }
        if lv < cv {
            return false;
        }
    }
    false
}

fn send_notification(app: &AppHandle, db: &Database, title: &str, body: &str) {
    let enabled = db
        .get_setting("notifications_enabled")
        .ok()
        .flatten()
        .map(|v| v != "false")
        .unwrap_or(true);
    if !enabled {
        return;
    }
    let _ = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show();
}

pub fn run_bills_cron(app: &AppHandle, db: &Database, status: &Arc<Mutex<CronStatus>>) -> usize {
    let now_str = chrono::Local::now().format("%Y-%m-%d %H:%M").to_string();
    let count = match db.process_due_auto_bills() {
        Ok(recorded) => {
            if !recorded.is_empty() {
                let total_occ: usize = recorded.iter().map(|r| r.occurrences).sum();
                let summary: Vec<String> = recorded
                    .iter()
                    .map(|r| {
                        if r.occurrences > 1 {
                            format!("{} (x{})", r.bill_name, r.occurrences)
                        } else {
                            r.bill_name.clone()
                        }
                    })
                    .collect();
                let body = format!(
                    "Auto-recorded {} bill(s): {}",
                    total_occ,
                    summary.join(", ")
                );
                send_notification(app, db, "urpwallet — Recurring Bills", &body);
                let _ = app.emit("data-updated", "bills_cron");
                total_occ
            } else {
                0
            }
        }
        Err(e) => {
            eprintln!("[cron] recurring bills error: {e}");
            0
        }
    };

    if let Ok(mut st) = status.lock() {
        st.last_bills_check = Some(now_str);
        st.auto_bills_recorded_count += count;
    }
    count
}

pub fn run_rates_cron(app: &AppHandle, status: &Arc<Mutex<CronStatus>>, force: bool) {
    let should_run = if force {
        true
    } else {
        let needs_24h = currency::needs_rates_refresh();
        let snap = currency::get_cached_rates_snapshot();
        let local_now = chrono::Local::now();
        let past_3am_today = if local_now.hour() >= 3 {
            let today = local_now.date_naive();
            let last_dt = chrono::DateTime::from_timestamp(snap.time_last_update_unix as i64, 0)
                .map(|dt| dt.with_timezone(&chrono::Local).date_naive());
            last_dt != Some(today)
        } else {
            false
        };

        needs_24h || past_3am_today
    };

    if should_run {
        match currency::fetch_and_update_exchange_rates() {
            Ok(_) => {
                let _ = app.emit("rates-updated", "ok");
            }
            Err(e) => {
                eprintln!("[cron] exchange rates error: {e}");
            }
        }
    }

    if let Ok(mut st) = status.lock() {
        st.last_rates_check = Some(chrono::Local::now().format("%Y-%m-%d %H:%M").to_string());
    }
}

pub fn run_gdrive_cron(app: &AppHandle, db: &Database, status: &Arc<Mutex<CronStatus>>) {
    let settings = gdrive::load_settings(db);
    if settings.auto_backup && settings.frequency != "manual" && !settings.refresh_token.is_empty() {
        match gdrive::sync_if_due(db, false) {
            Ok(gdrive::SyncResult::Uploaded(_)) => {
                let _ = app.emit("gdrive-updated", "synced");
            }
            Ok(_) => {}
            Err(e) => {
                eprintln!("[cron] gdrive sync error: {e}");
                let _ = app.emit("gdrive-updated", "error");
            }
        }
    }
    if let Ok(mut st) = status.lock() {
        st.last_gdrive_check = Some(chrono::Local::now().format("%Y-%m-%d %H:%M").to_string());
    }
}

/// Starts the persistent background cron service thread (lives as long as the app/tray process).
pub fn start_cron_service(
    app: AppHandle,
    db: Database,
    cron_status: Arc<Mutex<CronStatus>>,
    update_info: Arc<Mutex<UpdateInfo>>,
) {
    std::thread::spawn(move || {
        // Initial delay so UI/tray finishes initializing
        std::thread::sleep(Duration::from_secs(3));

        // Run all cron jobs once on startup
        run_bills_cron(&app, &db, &cron_status);
        run_rates_cron(&app, &cron_status, false);
        run_gdrive_cron(&app, &db, &cron_status);

        // Check GitHub release update on startup
        let current_ver = env!("CARGO_PKG_VERSION");
        let info = check_latest_release(current_ver);
        if info.has_update
            && let Some(ref latest) = info.latest_version
        {
            send_notification(
                &app,
                &db,
                "urpwallet Update Available",
                &format!("Version v{latest} is available on GitHub."),
            );
        }
        if let Ok(mut guard) = update_info.lock() {
            *guard = info;
        }
        let _ = app.emit("update-checked", "ok");

        let mut last_update_check = Instant::now();

        loop {
            std::thread::sleep(Duration::from_secs(60));

            // 1. Recurring Auto-Bills (checks every 60s so next_time is honored accurately)
            run_bills_cron(&app, &db, &cron_status);

            // 2. Daily Exchange Rates (24h / 03:00 local time)
            run_rates_cron(&app, &cron_status, false);

            // 3. Google Drive Differential Auto-Backup (hourly / every_6h / daily / weekly)
            run_gdrive_cron(&app, &db, &cron_status);

            // 4. Daily Release Update Check (every 24h)
            if last_update_check.elapsed() >= Duration::from_secs(24 * 3600) {
                let info = check_latest_release(current_ver);
                if let Ok(mut guard) = update_info.lock() {
                    *guard = info;
                }
                last_update_check = Instant::now();
            }
        }
    });
}
