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
