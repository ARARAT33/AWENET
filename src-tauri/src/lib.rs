mod core;

use core::{identity, CoreStatus};
use core::identity::IdentityPublic;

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
        .invoke_handler(tauri::generate_handler![
            get_core_status,
            identity_create,
            identity_public
        ])
        .run(tauri::generate_context!())
        .expect("error while running AWENET");
}
