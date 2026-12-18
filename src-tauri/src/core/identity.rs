//! Identity adapter boundary. Private keys must remain on the user's device.
//! Armenian: Ed25519/X25519 key lifecycle, recovery and device approval are pending.
pub fn status()->&'static str { "not initialized" }