pub mod identity;
pub mod network;
pub mod storage;

use identity::IdentityStatus;
use serde::Serialize;
use storage::StorageStatus;

#[derive(Debug, Serialize)]
pub struct CoreStatus {
    pub name: &'static str,
    pub version: &'static str,
    pub runtime: &'static str,
    pub modules: ModuleStatus,
    pub identity: IdentityStatus,
    pub storage: StorageStatus,
}

#[derive(Debug, Serialize)]
pub struct ModuleStatus {
    pub identity: &'static str,
    pub network: &'static str,
    pub storage: &'static str,
}

impl CoreStatus {
    pub fn current(identity: IdentityStatus, storage: StorageStatus) -> Self {
        let identity_module = if identity.initialized {
            "initialized"
        } else if identity.error.is_some() {
            "unavailable"
        } else {
            "not initialized"
        };
        let storage_module = if storage.ready {
            "ready"
        } else {
            "unavailable"
        };
        Self {
            name: "AWENET",
            version: env!("CARGO_PKG_VERSION"),
            runtime: "Tauri 2 / Rust",
            modules: ModuleStatus {
                identity: identity_module,
                network: network::status(),
                storage: storage_module,
            },
            identity,
            storage,
        }
    }
}
