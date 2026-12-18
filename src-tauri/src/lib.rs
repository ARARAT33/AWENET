mod core;

use crate::core::identity::{self, IdentityProof, IdentityStatus, KeyringSecretStore};
use crate::core::storage::{Storage, StorageStatus};
use crate::core::CoreStatus;
use std::path::PathBuf;
use tauri::Manager;

fn database_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("awenet.sqlite"))
}

fn open_storage(app: &tauri::AppHandle) -> Result<Storage, String> {
    Storage::open(&database_path(app)?)
}

#[tauri::command]
fn get_core_status(app: tauri::AppHandle) -> Result<CoreStatus, String> {
    let identity_status = identity::status_with_store(&KeyringSecretStore);
    let storage_status = match open_storage(&app) {
        Ok(storage) => storage.status(),
        Err(error) => StorageStatus::unavailable(error),
    };
    Ok(CoreStatus::current(identity_status, storage_status))
}

#[tauri::command]
fn get_identity_status() -> IdentityStatus {
    identity::status_with_store(&KeyringSecretStore)
}

#[tauri::command]
fn initialize_identity() -> Result<IdentityStatus, String> {
    identity::create_with_store(&KeyringSecretStore)
}

#[tauri::command]
fn sign_identity_challenge(message: String) -> Result<IdentityProof, String> {
    identity::sign_challenge_with_store(&KeyringSecretStore, &message)
}

#[tauri::command]
fn verify_identity_proof(
    public_key: String,
    message: String,
    signature: String,
) -> Result<bool, String> {
    identity::Identity::verify(&public_key, message.as_bytes(), &signature)
}

#[tauri::command]
fn set_setting(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    open_storage(&app)?.set_setting(&key, &value)
}

#[tauri::command]
fn get_setting(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    open_storage(&app)?.get_setting(&key)
}

#[tauri::command]
fn remove_setting(app: tauri::AppHandle, key: String) -> Result<(), String> {
    open_storage(&app)?.remove_setting(&key)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_core_status,
            get_identity_status,
            initialize_identity,
            sign_identity_challenge,
            verify_identity_proof,
            set_setting,
            get_setting,
            remove_setting
        ])
        .run(tauri::generate_context!())
        .expect("error while running AWENET");
}
