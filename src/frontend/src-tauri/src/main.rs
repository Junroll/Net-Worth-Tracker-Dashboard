#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::Manager;

struct Ledger {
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
async fn dashboard(state: tauri::State<'_, Local>, message: Value) -> Result<Value, String> {
    let local = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        local.lock().map_err(|_| "Local ledger unavailable".to_string())?.request(message)
    }).await.map_err(|e| e.to_string())?
}

// The packaging test launches the actual application with an isolated ledger.
// A normal close (exit 0) must not count as a successful dashboard render.
#[tauri::command]
fn dashboard_ready(app: tauri::AppHandle, version: String) {
    if std::env::var_os("LUMEN_LAUNCH_TEST").is_some() {
        let expected = std::env::var("LUMEN_EXPECTED_VERSION").unwrap_or_default();
        if version != expected || app.package_info().version.to_string() != expected {
            app.exit(43);
            return;
        }
        app.exit(42);
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let data = match std::env::var_os("LUMEN_LAUNCH_TEST") {
                Some(path) => std::path::PathBuf::from(path),
                None => app.path().app_local_data_dir()?,
            };
            std::fs::create_dir_all(&data)?;
            let binary = std::env::current_exe()?.with_file_name(
                format!("lumen-local{}", std::env::consts::EXE_SUFFIX)
            );
            let mut command = Command::new(binary);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000);
            }
            let mut child = command.current_dir(data)
                .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
            let replies = BufReader::new(child.stdout.take().expect("piped output"));
            app.manage(Arc::new(Mutex::new(Ledger { child, replies })));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dashboard, dashboard_ready])
        .run(tauri::generate_context!())
        .expect("Could not start Lumen");
}
