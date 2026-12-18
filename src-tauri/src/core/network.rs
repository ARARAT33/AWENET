//! P2P adapter boundary for rust-libp2p (DHT, QUIC/TCP, relay, AutoNAT).
//! Armenian: live peer discovery and authenticated connections are not implemented.
//! Never report a peer as connected without a verified live handshake.
pub fn status()->&'static str { "not connected" }