use crate::Local;
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str = "https://github.com/Junroll/Net-Worth-Tracker-Dashboard/releases";

async fn latest(app: &AppHandle) -> Result<Option<Update>, String> {
    if option_env!("LUMEN_UPDATE_PUBLIC_KEY").unwrap_or("").trim().is_empty()
        || std::env::var_os("LUMEN_LAUNCH_TEST").is_some()
    {
        return Err("disabled".into());
    }
    let updater = app.updater_builder()
        .timeout(Duration::from_secs(300))
        .build().map_err(|e| e.to_string())?;
    let update = tokio::time::timeout(Duration::from_secs(15), updater.check())
        .await.map_err(|_| "Check timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if let Some(item) = &update {
        let prefix = format!("{RELEASES}/download/v{}/", item.version);
        if !item.download_url.as_str().starts_with(&prefix) {
            return Err("Unexpected release location".into());
        }
    }
    Ok(update)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Value, String> {
    Ok(match latest(&app).await? {
        Some(item) => json!({"version": item.version, "notes": item.body.unwrap_or_default()}),
        None => Value::Null,
    })
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle, state: tauri::State<'_, Local>, version: String,
) -> Result<(), String> {
    // Never accept a URL, signature or package from the webview.
    let mut item = latest(&app).await?.filter(|u| u.version == version)
        .ok_or_else(|| "changed".to_string())?;
    item.timeout = Some(Duration::from_secs(300));
    let bytes = item.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    let local = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        // Wait for the current request, then release the database and executable
        // locks before replacing the app. Download already checked the signature.
        let mut ledger = local.lock().map_err(|_| "Ledger unavailable".to_string())?;
        drop(ledger.child.stdin.take());
        if ledger.child.wait().is_err() {
            app.restart();
        }
        if item.install(bytes).is_err() {
            // Restore the ledger connection if authorization was denied or installation failed.
            let Ok(mut child) = ledger.command.spawn() else { app.restart() };
            ledger.replies = std::io::BufReader::new(child.stdout.take().expect("piped output"));
            ledger.child = child;
            return Err("install".into());
        }
        drop(ledger);
        app.restart();
    }).await.map_err(|e| e.to_string())??;
    Ok(())
}
