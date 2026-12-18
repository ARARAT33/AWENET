pub mod identity; pub mod network; pub mod storage;
use serde::Serialize;
#[derive(Debug,Serialize)] pub struct CoreStatus { pub name:&'static str,pub version:&'static str,pub runtime:&'static str,pub modules:ModuleStatus }
#[derive(Debug,Serialize)] pub struct ModuleStatus { pub identity:&'static str,pub network:&'static str,pub storage:&'static str }
impl CoreStatus { pub fn current()->Self { Self{name:"AWENET",version:env!("CARGO_PKG_VERSION"),runtime:"Tauri 2 / Rust",modules:ModuleStatus{identity:identity::status(),network:network::module_status(),storage:storage::status()}} } }