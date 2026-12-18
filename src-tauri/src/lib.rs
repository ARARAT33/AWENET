mod core;
use core::CoreStatus;
#[tauri::command]
fn get_core_status() -> CoreStatus { CoreStatus::current() }
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() { tauri::Builder::default().invoke_handler(tauri::generate_handler![get_core_status]).run(tauri::generate_context!()).expect("error while running AWENET"); }