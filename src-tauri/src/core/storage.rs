use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;
use std::time::Duration;

pub struct Storage {
    connection: Connection,
}

#[derive(Debug, Clone, Serialize)]
pub struct StorageStatus {
    pub ready: bool,
    pub engine: String,
    pub error: Option<String>,
}

impl StorageStatus {
    pub fn unavailable(error: String) -> Self {
        Self {
            ready: false,
            engine: "SQLite".to_string(),
            error: Some(error),
        }
    }
}

impl Storage {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let connection = Connection::open(path).map_err(|error| error.to_string())?;
        Self::from_connection(connection)
    }

    fn from_connection(connection: Connection) -> Result<Self, String> {
        connection
            .busy_timeout(Duration::from_secs(5))
            .map_err(|error| error.to_string())?;
        connection
            .execute_batch(
                "PRAGMA journal_mode = WAL;\
                 PRAGMA foreign_keys = ON;\
                 CREATE TABLE IF NOT EXISTS settings (\
                     key TEXT PRIMARY KEY,\
                     value TEXT NOT NULL,\
                     updated_at INTEGER NOT NULL\
                 );",
            )
            .map_err(|error| error.to_string())?;
        Ok(Self { connection })
    }

    #[cfg(test)]
    fn open_in_memory() -> Result<Self, String> {
        Self::from_connection(Connection::open_in_memory().map_err(|error| error.to_string())?)
    }

    pub fn status(&self) -> StorageStatus {
        StorageStatus {
            ready: true,
            engine: "SQLite".to_string(),
            error: None,
        }
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        if key.trim().is_empty() || key.len() > 128 {
            return Err("Setting key must contain 1 to 128 characters".to_string());
        }
        if value.len() > 64 * 1024 {
            return Err("Setting value is too large".to_string());
        }
        self.connection
            .execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, unixepoch())\
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![key, value],
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let mut statement = self
            .connection
            .prepare("SELECT value FROM settings WHERE key = ?1")
            .map_err(|error| error.to_string())?;
        let mut rows = statement
            .query(params![key])
            .map_err(|error| error.to_string())?;
        match rows.next().map_err(|error| error.to_string())? {
            Some(row) => row.get(0).map(Some).map_err(|error| error.to_string()),
            None => Ok(None),
        }
    }

    pub fn remove_setting(&self, key: &str) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM settings WHERE key = ?1", params![key])
            .map_err(|error| error.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_round_trip() {
        let storage = Storage::open_in_memory().unwrap();
        assert_eq!(storage.get_setting("displayName").unwrap(), None);
        storage.set_setting("displayName", "Anh").unwrap();
        assert_eq!(
            storage.get_setting("displayName").unwrap(),
            Some("Anh".to_string())
        );
        storage.set_setting("displayName", "Ani").unwrap();
        assert_eq!(
            storage.get_setting("displayName").unwrap(),
            Some("Ani".to_string())
        );
        storage.remove_setting("displayName").unwrap();
        assert_eq!(storage.get_setting("displayName").unwrap(), None);
    }

    #[test]
    fn settings_persist_to_disk() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("awenet.sqlite");
        {
            let storage = Storage::open(&path).unwrap();
            storage.set_setting("theme", "dark").unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(
            storage.get_setting("theme").unwrap(),
            Some("dark".to_string())
        );
    }

    #[test]
    fn empty_keys_are_rejected() {
        let storage = Storage::open_in_memory().unwrap();
        assert!(storage.set_setting("", "value").is_err());
        assert!(storage.set_setting("   ", "value").is_err());
    }
}
