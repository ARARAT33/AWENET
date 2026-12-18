mod core;

use core::{identity, network, storage, CoreStatus};
use core::identity::IdentityPublic;
use core::network::NetworkStatus;
use tauri::Manager;

#[tauri::command]
fn get_core_status() -> CoreStatus { CoreStatus::current() }
#[tauri::command]
fn identity_create() -> Result<IdentityPublic, String> { identity::create() }
#[tauri::command]
fn identity_public() -> Result<IdentityPublic, String> { identity::public_identity() }
#[tauri::command]
fn network_start(listen_address: Option<String>) -> Result<NetworkStatus, String> {
    network::start(listen_address)
}
#[tauri::command]
fn network_status() -> NetworkStatus { network::status() }
#[tauri::command]
async fn peer_connect(address: String) -> Result<String, String> {
    network::connect(address).await
}
#[tauri::command]
fn peer_list() -> Vec<String> { network::peers() }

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
            get_core_status, identity_create, identity_public,
            network_start, network_status, peer_connect, peer_list
        ])
        .run(tauri::generate_context!())
        .expect("error while running AWENET");
}
