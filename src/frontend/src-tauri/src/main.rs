#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod escape;
mod updates;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::Manager;

struct Ledger {
    command: Command,
    child: Child,
    replies: BufReader<ChildStdout>,
}

impl Ledger {
    fn request(&mut self, message: Value) -> Result<Value, String> {
        let pipe = self.child.stdin.as_mut().ok_or("Local ledger closed")?;
        writeln!(pipe, "{}", message).map_err(|e| e.to_string())?;
        let mut reply = String::new();
        let bytes = self.replies.read_line(&mut reply).map_err(|e| e.to_string())?;
        if bytes == 0 {
            return Err(
                "The bundled ledger stopped before it could respond. Quit Lumen and reopen it."
                    .into(),
            );
        }
        serde_json::from_str(&reply).map_err(|_| "Invalid reply from the local ledger.".into())
    }
}

impl Drop for Ledger {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

type Local = Arc<Mutex<Ledger>>;

#[tauri::command]
async fn dashboard(app: tauri::AppHandle, state: tauri::State<'_, Local>, mut message: Value) -> Result<Value, String> {
    if !backup::destination(&app, &mut message).await? {
        return Ok(serde_json::json!({"status":200,"body":r#"{"cancelled":true}"#}));
    }
    let local = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        local.lock().map_err(|_| "Local ledger unavailable".to_string())?.request(message)
    }).await.map_err(|e| e.to_string())?
}

// The packaging test launches the actual application with an isolated ledger.
// A normal close (exit 0) must not count as a successful dashboard render.
#[tauri::command]
fn dashboard_ready(app: tauri::AppHandle, version: String, view_ms: f64) {
    if std::env::var_os("LUMEN_LAUNCH_TEST").is_some() {
        let expected = std::env::var("LUMEN_EXPECTED_VERSION").unwrap_or_default();
        if version != expected || app.package_info().version.to_string() != expected {
            app.exit(43);
            return;
        }
        let elapsed = app.state::<std::time::Instant>().elapsed().as_millis();
        let profile = std::path::PathBuf::from(std::env::var_os("LUMEN_LAUNCH_TEST").unwrap());
        let stages = serde_json::json!({
            "overviewMs": elapsed,
            "requestToFrameMs": view_ms.round(),
            "windowBuildStartMs": app.state::<WindowStart>().inner().0,
        });
        std::fs::write(profile.join("dashboard-ready-ms"), stages.to_string()).unwrap();
        app.exit(42);
    }
}

struct WindowStart(u128);

// The webview can request this single destination only.
#[tauri::command]
async fn open_support_checkout() -> Result<(), String> {
    let url = include_str!("../../src/core/support-url.txt").trim();
    tauri::async_runtime::spawn_blocking(move || open::that(url))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

fn main() {
    let started = std::time::Instant::now();
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().pubkey(option_env!("LUMEN_UPDATE_PUBLIC_KEY").unwrap_or("").trim()).build())
        .manage(started)
        .manage(Mutex::new(backup::Selection::default()))
        .setup(|app| {
            let data = match std::env::var_os("LUMEN_LAUNCH_TEST") {
                Some(path) => std::path::PathBuf::from(path),
                None => app.path().app_local_data_dir()?,
            };
            std::fs::create_dir_all(&data)?;
            let runtime = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries/lumen-local")
            } else {
                let shell = std::env::current_exe()?;
                let relative = if cfg!(target_os = "macos") {
                    "../Resources/ledger"
                } else if cfg!(target_os = "linux") {
                    "../lib/lumen/ledger"
                } else {
                    "ledger"
                };
                shell.with_file_name(relative)
            };
            let binary = runtime.join(format!("lumen-local{}", std::env::consts::EXE_SUFFIX));
            let mut command = Command::new(binary);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000);
            }
            command.current_dir(data).stdin(Stdio::piped()).stdout(Stdio::piped());
            let mut child = command.spawn()?;
            let replies = BufReader::new(child.stdout.take().expect("piped output"));
            app.manage(Arc::new(Mutex::new(Ledger { command, child, replies })));
            // Overlap ledger initialization with native WebView startup.
            app.manage(WindowStart(app.state::<std::time::Instant>().elapsed().as_millis()));
            let mut window = tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?;
            if std::env::var_os("LUMEN_LAUNCH_TEST").is_some() {
                // On an isolated first launch, exercise Skip setup before verifying Overview.
                window = window.initialization_script(r#"
                    const observer = new MutationObserver(() => {
                        const skip = document.querySelector('#lumenSetup .setupBar button');
                        if (skip || document.querySelector('#app main')) observer.disconnect();
                        if (skip) skip.click();
                    });
                    observer.observe(document, {childList:true, subtree:true});
                "#);
            }
            let _webview = window.build()?;
            #[cfg(target_os = "macos")]
            escape::install(_webview);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![updates::check_update, updates::install_update, escape::panel_open, dashboard, dashboard_ready, open_support_checkout, backup::choose_backup, backup::read_backup, backup::close_backup])
        .run(tauri::generate_context!())
        .expect("Could not start Lumen");
}
