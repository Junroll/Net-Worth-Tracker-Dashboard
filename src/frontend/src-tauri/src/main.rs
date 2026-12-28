#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod escape;
#[cfg(not(lumen_lab))]
mod updates;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::Manager;

struct Ledger {
    #[cfg(not(lumen_lab))]
    command: Command,
    child: Child,
    replies: BufReader<ChildStdout>,
}

impl Ledger {
    fn request(&mut self, message: Value) -> Result<Value, String> {
        let pipe = self.child.stdin.as_mut().ok_or("Local ledger closed")?;
        writeln!(pipe, "{}", message).map_err(|e| e.to_string())?;
        let mut reply = String::new();
        let bytes = self
            .replies
            .read_line(&mut reply)
            .map_err(|e| e.to_string())?;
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
async fn dashboard(
    app: tauri::AppHandle,
    state: tauri::State<'_, Local>,
    mut message: Value,
) -> Result<Value, String> {
    if !backup::destination(&app, &mut message).await? {
        return Ok(serde_json::json!({"status":200,"body":r#"{"cancelled":true}"#}));
    }
    let local = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        local
            .lock()
            .map_err(|_| "Local ledger unavailable".to_string())?
            .request(message)
    })
    .await
    .map_err(|e| e.to_string())?
}

// The packaging test launches the actual application with an isolated ledger.
// A normal close (exit 0) must not count as a successful dashboard render.
#[tauri::command]
fn dashboard_ready(app: tauri::AppHandle, version: String, identifier: String, view_ms: f64) {
    if std::env::var_os("LUMEN_LAUNCH_TEST").is_some() {
        let expected = std::env::var("LUMEN_EXPECTED_VERSION").unwrap_or_default();
        if version != expected
            || identifier != app.config().identifier
            || std::env::var("LUMEN_NATIVE_VERSION").unwrap_or_default()
                != app.package_info().version.to_string()
        {
            app.exit(43);
            return;
        }
        let elapsed = app.state::<std::time::Instant>().elapsed().as_millis();
        let profile = app.state::<Profile>();
        let stages = serde_json::json!({
            "overviewMs": elapsed,
            "requestToFrameMs": view_ms.round(),
            "windowBuildStartMs": app.state::<WindowStart>().inner().0,
        });
        std::fs::write(profile.0.join("dashboard-ready-ms"), stages.to_string()).unwrap();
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

struct Profile(std::path::PathBuf);

fn checked_profile(data: std::path::PathBuf, identifier: &str) -> std::io::Result<Profile> {
    use std::io::{Error, ErrorKind};
    if data.file_name() != Some(std::ffi::OsStr::new(identifier))
        || (cfg!(lumen_lab) && data.is_symlink())
    {
        return Err(Error::new(
            ErrorKind::InvalidInput,
            "Unexpected desktop profile",
        ));
    }
    Ok(Profile(data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merged_config_matches_compiled_edition() {
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let config = context.config();
        assert_eq!(config.identifier, env!("LUMEN_IDENTIFIER"));
        assert_eq!(config.plugins.0.contains_key("updater"), !cfg!(lumen_lab));
        assert_eq!(
            config.app.windows[0].title,
            *config.product_name.as_ref().unwrap()
        );
    }

    #[test]
    fn profile_must_match_the_edition() {
        assert!(checked_profile("test/app.lumen.lab".into(), "app.lumen.lab").is_ok());
        assert!(checked_profile("test/app.lumen.local".into(), "app.lumen.lab").is_err());
    }
}

fn main() {
    let started = std::time::Instant::now();
    let builder = tauri::Builder::default();
    #[cfg(not(lumen_lab))]
    let builder = builder.plugin(
        tauri_plugin_updater::Builder::new()
            .pubkey(option_env!("LUMEN_UPDATE_PUBLIC_KEY").unwrap_or("").trim())
            .build(),
    );
    macro_rules! handlers {
        ($($update:path),*) => {
            tauri::generate_handler![$($update,)* escape::panel_open, dashboard, dashboard_ready,
                open_support_checkout, backup::choose_backup, backup::read_backup, backup::close_backup]
        };
    }
    #[cfg(lumen_lab)]
    let builder = builder.invoke_handler(handlers!());
    #[cfg(not(lumen_lab))]
    let builder = builder.invoke_handler(handlers!(updates::check_update, updates::install_update));
    builder
        .manage(started)
        .manage(Mutex::new(backup::Selection::default()))
        .setup(|app| {
            let identifier = &app.config().identifier;
            if identifier != env!("LUMEN_IDENTIFIER")
                || (cfg!(lumen_lab) && app.config().plugins.0.contains_key("updater"))
            {
                return Err("Desktop identity mismatch".into());
            }
            let data = match std::env::var_os("LUMEN_LAUNCH_TEST") {
                Some(path) => std::path::PathBuf::from(path).join(identifier),
                None => app.path().app_local_data_dir()?,
            };
            app.manage(checked_profile(data.clone(), identifier)?);
            std::fs::create_dir_all(&data)?;
            let runtime = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("binaries")
                    .join(env!("LUMEN_EDITION"))
                    .join("lumen-local")
            } else {
                let shell = std::env::current_exe()?;
                let relative = if cfg!(target_os = "macos") {
                    "../Resources/ledger"
                } else if cfg!(target_os = "linux") {
                    concat!("../lib/", env!("LUMEN_BINARY"), "/ledger")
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
            command
                .current_dir(&data)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped());
            let mut child = command.spawn()?;
            let replies = BufReader::new(child.stdout.take().expect("piped output"));
            app.manage(Arc::new(Mutex::new(Ledger {
                #[cfg(not(lumen_lab))]
                command,
                child,
                replies,
            })));
            // Overlap ledger initialization with native WebView startup.
            app.manage(WindowStart(
                app.state::<std::time::Instant>().elapsed().as_millis(),
            ));
            let mut window = tauri::WebviewWindowBuilder::from_config(
                app.handle(),
                &app.config().app.windows[0],
            )?;
            #[cfg(all(lumen_lab, target_os = "macos"))]
            {
                window = window.profile_identifier([
                    147, 116, 183, 177, 26, 77, 74, 149, 138, 203, 43, 115, 47, 242, 95, 17,
                ]);
            }
            #[cfg(all(lumen_lab, not(target_os = "macos")))]
            {
                window = window.data_directory(data.join("WebView"));
            }
            if std::env::var_os("LUMEN_LAUNCH_TEST").is_some() {
                // On an isolated first launch, exercise Skip setup before verifying Overview.
                window = window.initialization_script(
                    r#"
                    const observer = new MutationObserver(() => {
                        const skip = document.querySelector('#lumenSetup .setupBar button');
                        if (skip || document.querySelector('#app main')) observer.disconnect();
                        if (skip) skip.click();
                    });
                    observer.observe(document, {childList:true, subtree:true});
                "#,
                );
            }
            let _webview = window.build()?;
            #[cfg(target_os = "macos")]
            escape::install(_webview);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Could not start Lumen");
}
