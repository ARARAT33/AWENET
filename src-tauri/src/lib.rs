mod core;

use core::{identity, storage, CoreStatus};
use core::identity::IdentityPublic;
use tauri::Manager;

#[tauri::command]
fn get_core_status() -> CoreStatus {
    CoreStatus::current()
}

#[tauri::command]
fn identity_create() -> Result<IdentityPublic, String> {
    identity::create()
}

#[tauri::command]
fn identity_public() -> Result<IdentityPublic, String> {
    identity::public_identity()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            storage::initialize(&data_dir.join("awenet.sqlite3"))
                .map_err(std::io::Error::other)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_core_status,
            identity_create,
            identity_public
        ])
        .run(tauri::generate_context!())
        .expect("error while running AWENET");
}
