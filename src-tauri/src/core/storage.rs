//! Local SQLite metadata store.
//! Message bodies must only be stored as authenticated encrypted envelopes.
//! This database does not store identity private keys and is not a remote/IPFS store.

use rusqlite::{Connection, OptionalExtension, Transaction};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

const SCHEMA_VERSION: i64 = 1;
static STORAGE_READY: AtomicBool = AtomicBool::new(false);

fn create_schema(tx: &Transaction<'_>) -> Result<(), rusqlite::Error> {
    tx.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS schema_meta (
            key TEXT PRIMARY KEY NOT NULL,
            value TEXT NOT NULL
        );
        ",
    )?;

    // Never silently downgrade or overwrite metadata from a newer application.
    let stored_version: Option<String> = tx
        .query_row(
            "SELECT value FROM schema_meta WHERE key='schema_version'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(value) = stored_version {
        let version = value.parse::<i64>().map_err(|_| rusqlite::Error::InvalidQuery)?;
        if version > SCHEMA_VERSION || version < 0 {
            return Err(rusqlite::Error::InvalidQuery);
        }
    }

    tx.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS peers (
            peer_id TEXT PRIMARY KEY NOT NULL CHECK(length(peer_id) BETWEEN 1 AND 256),
            public_key BLOB NOT NULL CHECK(length(public_key) = 32),
            display_name TEXT NOT NULL DEFAULT '' CHECK(length(display_name) <= 128),
            trust_state TEXT NOT NULL DEFAULT 'unverified'
                CHECK(trust_state IN ('unverified', 'trusted', 'blocked')),
            first_seen INTEGER NOT NULL,
            last_seen INTEGER
        );

        CREATE TABLE IF NOT EXISTS message_envelopes (
            message_id TEXT PRIMARY KEY NOT NULL CHECK(length(message_id) BETWEEN 1 AND 128),
            peer_id TEXT NOT NULL,
            direction TEXT NOT NULL CHECK(direction IN ('incoming', 'outgoing')),
            envelope BLOB NOT NULL CHECK(length(envelope) BETWEEN 1 AND 1048576),
            delivery_state TEXT NOT NULL
                CHECK(delivery_state IN ('queued', 'sent', 'delivered', 'read', 'failed')),
            created_at INTEGER NOT NULL,
            FOREIGN KEY(peer_id) REFERENCES peers(peer_id)
        );

        CREATE INDEX IF NOT EXISTS idx_messages_peer_time
            ON message_envelopes(peer_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS file_transfers (
            transfer_id TEXT PRIMARY KEY NOT NULL CHECK(length(transfer_id) BETWEEN 1 AND 128),
            peer_id TEXT NOT NULL,
            file_name TEXT NOT NULL CHECK(length(file_name) BETWEEN 1 AND 255),
            byte_size INTEGER NOT NULL CHECK(byte_size >= 0),
            sha256 BLOB NOT NULL CHECK(length(sha256) = 32),
            state TEXT NOT NULL
                CHECK(state IN ('offered', 'accepted', 'transferring', 'completed', 'failed', 'cancelled')),
            created_at INTEGER NOT NULL,
            FOREIGN KEY(peer_id) REFERENCES peers(peer_id)
        );
        ",
    )?;
    tx.execute(
        "INSERT INTO schema_meta(key, value) VALUES('schema_version', ?1)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [SCHEMA_VERSION.to_string()],
    )?;
    Ok(())
}

/// Initialize the app-local database. Only ciphertext envelopes belong in the message table.
pub fn initialize(database_path: &Path) -> Result<(), String> {
    let parent = database_path
        .parent()
        .ok_or_else(|| "invalid application data directory".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|_| "could not create application data directory".to_string())?;

    let mut connection = Connection::open(database_path)
        .map_err(|_| "could not open local database".to_string())?;
    connection
        .pragma_update(None, "journal_mode", "WAL")
        .map_err(|_| "could not configure local database".to_string())?;
    connection
        .pragma_update(None, "foreign_keys", "ON")
        .map_err(|_| "could not configure local database constraints".to_string())?;
    connection
        .pragma_update(None, "secure_delete", "ON")
        .map_err(|_| "could not configure local database".to_string())?;

    let tx = connection
        .transaction()
        .map_err(|_| "could not start database migration".to_string())?;
    create_schema(&tx).map_err(|_| "local database migration failed or requires a newer AWENET version".to_string())?;
    tx.commit()
        .map_err(|_| "could not commit database migration".to_string())?;

    let integrity: String = connection
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|_| "could not verify local database integrity".to_string())?;
    if integrity != "ok" {
        return Err("local database integrity check failed".to_string());
    }

    // Restrict the database file on Unix. Platform ACLs still govern Windows/macOS.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = std::fs::Permissions::from_mode(0o600);
        std::fs::set_permissions(database_path, permissions)
            .map_err(|_| "could not restrict local database permissions".to_string())?;
    }

    STORAGE_READY.store(true, Ordering::Release);
    Ok(())
}

pub fn status() -> &'static str {
    if STORAGE_READY.load(Ordering::Acquire) {
        "ready"
    } else {
        "not initialized"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_database(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let directory = std::env::temp_dir().join(format!(
            "awenet-storage-{name}-{}",
            std::process::id()
        ));
        let path = directory.join("awenet.sqlite3");
        let _ = std::fs::remove_dir_all(&directory);
        (directory, path)
    }

    #[test]
    fn initializes_schema_and_reopens_database() {
        let (directory, path) = test_database("reopen");
        initialize(&path).expect("database should initialize");
        initialize(&path).expect("initialization should be idempotent");
        let connection = Connection::open(&path).expect("database should reopen");
        let version: String = connection
            .query_row(
                "SELECT value FROM schema_meta WHERE key='schema_version'",
                [],
                |row| row.get(0),
            )
            .expect("schema version should exist");
        assert_eq!(version, SCHEMA_VERSION.to_string());
        let integrity: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .expect("integrity check should run");
        assert_eq!(integrity, "ok");
        drop(connection);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn enforces_peer_and_ciphertext_envelope_constraints() {
        let (directory, path) = test_database("constraints");
        initialize(&path).expect("database should initialize");
        let connection = Connection::open(&path).expect("database should open");
        connection.pragma_update(None, "foreign_keys", "ON")
            .expect("foreign key enforcement should be enabled");

        let peer_key = [3u8; 32];
        connection.execute(
            "INSERT INTO peers(peer_id, public_key, display_name, first_seen)
             VALUES(?1, ?2, 'test peer', 1)",
            rusqlite::params!["peer-test", peer_key.as_slice()],
        ).expect("valid peer should be accepted");

        // An envelope without a known peer must be rejected by the foreign key.
        assert!(connection.execute(
            "INSERT INTO message_envelopes(message_id, peer_id, direction, envelope, delivery_state, created_at)
             VALUES('msg-orphan', 'missing-peer', 'incoming', X'01', 'queued', 2)",
            [],
        ).is_err());

        // Plain empty payloads are not valid encrypted envelopes.
        assert!(connection.execute(
            "INSERT INTO message_envelopes(message_id, peer_id, direction, envelope, delivery_state, created_at)
             VALUES('msg-empty', 'peer-test', 'incoming', X'', 'queued', 2)",
            [],
        ).is_err());

        // Only ciphertext envelopes up to the documented 1 MiB bound fit this schema.
        let oversized = vec![0u8; 1_048_577];
        assert!(connection.execute(
            "INSERT INTO message_envelopes(message_id, peer_id, direction, envelope, delivery_state, created_at)
             VALUES('msg-large', 'peer-test', 'incoming', ?1, 'queued', 2)",
            [oversized],
        ).is_err());

        drop(connection);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn refuses_to_downgrade_a_newer_schema() {
        let (directory, path) = test_database("newer-schema");
        std::fs::create_dir_all(&directory).expect("test directory should exist");
        let connection = Connection::open(&path).expect("test database should open");
        connection.execute_batch(
            "CREATE TABLE schema_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
             INSERT INTO schema_meta(key, value) VALUES('schema_version', '999');",
        ).expect("future schema marker should be written");
        drop(connection);

        assert!(initialize(&path).is_err());
        let connection = Connection::open(&path).expect("database should remain readable");
        let version: String = connection.query_row(
            "SELECT value FROM schema_meta WHERE key='schema_version'",
            [],
            |row| row.get(0),
        ).expect("schema version should remain");
        assert_eq!(version, "999");
        drop(connection);
        let _ = std::fs::remove_dir_all(directory);
    }
}
