// Only the native dialog supplies a path. The webview receives an opaque selection ID.
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    sync::Mutex,
};

#[derive(Default)]
pub struct Selection {
    id: u64,
    file: Option<File>,
}

#[tauri::command]
pub async fn choose_backup(
    selection: tauri::State<'_, Mutex<Selection>>,
) -> Result<Option<serde_json::Value>, String> {
    let Some(chosen) = rfd::AsyncFileDialog::new()
        .set_title("Choose a Lumen backup")
        .add_filter("Lumen backup", &["lumen"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = chosen.path();
    if !path.extension().and_then(|s| s.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("lumen")) || !path.is_file() {
        return Err("Choose a .lumen backup file.".into());
    }
    let file = File::open(path).map_err(|_| "Could not open this backup.")?;
    let size = file.metadata().map_err(|_| "Could not read this backup.")?.len();
    let mut slot = selection.lock().map_err(|_| "Selection unavailable.")?;
    slot.id += 1;
    slot.file = Some(file);
    Ok(Some(serde_json::json!({"id": slot.id, "name": chosen.file_name(), "size": size})))
}

#[tauri::command]
pub fn read_backup(
    selection: tauri::State<'_, Mutex<Selection>>,
    id: u64,
    offset: u64,
    length: usize,
) -> Result<tauri::ipc::Response, String> {
    let mut slot = selection.lock().map_err(|_| "Selection unavailable.")?;
    if slot.id != id || length > 1024 * 1024 {
        return Err("Invalid backup selection.".into());
    }
    let file = slot.file.as_mut().ok_or("Choose the backup again.")?;
    let mut bytes = vec![0; length];
    file.seek(SeekFrom::Start(offset))
        .and_then(|_| file.read_exact(&mut bytes))
        .map_err(|_| "Could not read this backup. Choose the file again.")?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn close_backup(selection: tauri::State<'_, Mutex<Selection>>, id: u64) {
    if let Ok(mut slot) = selection.lock() {
        if slot.id == id {
            slot.file = None;
        }
    }
}

// Paths are supplied only by native dialogs. Strip any path sent by the webview.
pub async fn destination(app: &tauri::AppHandle, message: &mut serde_json::Value) -> Result<bool, String> {
    use tauri::Manager;
    let target = message["path"].as_str().unwrap_or_default().to_owned();
    let Some(object) = message.as_object_mut() else { return Err("Invalid request".into()) };
    object.remove("destination");
    let save = target == "/api/dashboard/download" && message["payload"]["offset"].as_u64() == Some(0);
    let folder = target == "/desktop/automatic" && message["payload"]["action"] == "folder";
    if !save && !folder { return Ok(true); }

    let last = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("export-directory");
    let mut dialog = rfd::AsyncFileDialog::new();
    if let Ok(dir) = std::fs::read_to_string(&last) {
        if std::path::Path::new(&dir).is_dir() { dialog = dialog.set_directory(dir); }
    }
    let chosen = if save {
        let name = message["payload"]["suggestion"].as_str()
            .filter(|s| s.len() <= 80 && s.ends_with(".lumen") &&
                s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)))
            .unwrap_or("Lumen.lumen");
        dialog.set_title("Save Lumen backup").set_file_name(name)
            .add_filter("Lumen backup", &["lumen"]).save_file().await
    } else {
        dialog.set_title("Automatic backup folder").pick_folder().await
    };
    let Some(file) = chosen else { return Ok(false) };
    let mut path = file.path().to_owned();
    if save {
        if path.extension().is_none() {
            path.set_extension("lumen");
            if path.exists() { return Err("Choose the existing .lumen file to confirm replacement.".into()); }
        }
        if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("lumen")) {
            return Err("Use a .lumen filename.".into());
        }
        if let Some(dir) = path.parent().and_then(|p| p.to_str()) {
            let _ = std::fs::write(last, dir);
        }
    }
    message["destination"] = serde_json::Value::from(path.to_str().ok_or("Unsupported folder name")?);
    Ok(true)
}
