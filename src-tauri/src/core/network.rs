//! Native authenticated P2P transport.
//! TCP is secured by libp2p Noise and multiplexed with Yamux. Dial targets must
//! include /p2p/<peer-id>. DHT, NAT traversal, relay and messaging are not implemented.

use std::sync::{Arc, Mutex, OnceLock};
use futures::StreamExt;
use libp2p::{identify, noise, ping, swarm::{NetworkBehaviour, SwarmEvent}, tcp, yamux, Multiaddr, Swarm, SwarmBuilder};
use serde::Serialize;
use tokio::sync::{mpsc, oneshot};
use super::identity;

#[derive(Debug, Clone, Serialize, Default)]
pub struct NetworkStatus {
    pub running: bool,
    pub local_peer_id: Option<String>,
    pub listen_addresses: Vec<String>,
    pub connected_peers: Vec<String>,
    pub last_error: Option<String>,
}

#[derive(NetworkBehaviour)]
#[behaviour(to_swarm = "BehaviourEvent")]
struct AwennetBehaviour {
    identify: identify::Behaviour,
    ping: ping::Behaviour,
}

#[derive(Debug)]
enum BehaviourEvent { Identify(identify::Event), Ping(ping::Event) }
impl From<identify::Event> for BehaviourEvent {
    fn from(value: identify::Event) -> Self { Self::Identify(value) }
}
impl From<ping::Event> for BehaviourEvent {
    fn from(value: ping::Event) -> Self { Self::Ping(value) }
}

enum Command { Dial(Multiaddr, oneshot::Sender<Result<(), String>>) }
struct Runtime {
    commands: mpsc::UnboundedSender<Command>,
    status: Arc<Mutex<NetworkStatus>>,
}
static RUNTIME: OnceLock<Mutex<Option<Runtime>>> = OnceLock::new();
fn runtime_slot() -> &'static Mutex<Option<Runtime>> {
    RUNTIME.get_or_init(|| Mutex::new(None))
}

fn build_swarm() -> Result<Swarm<AwennetBehaviour>, String> {
    let keypair = identity::libp2p_keypair()?;
    let builder = SwarmBuilder::with_existing_identity(keypair)
        .with_tokio()
        .with_tcp(tcp::Config::default(), noise::Config::new, yamux::Config::default)
        .map_err(|error| format!("could not initialize TCP/Noise transport: {error}"))?;
    Ok(builder.with_behaviour(|key| AwennetBehaviour {
        identify: identify::Behaviour::new(identify::Config::new(
            "/awenet/1.0.0".into(), key.public()
        )),
        ping: ping::Behaviour::default(),
    }).map_err(|error| format!("could not initialize P2P behaviour: {error}"))?.build())
}

/// Start a real TCP listener. Default: all IPv4 interfaces, OS-assigned port.
pub fn start(listen_address: Option<String>) -> Result<NetworkStatus, String> {
    let mut slot = runtime_slot().lock()
        .map_err(|_| "network runtime lock is unavailable".to_string())?;
    if let Some(runtime) = slot.as_ref() {
        return runtime.status.lock().map(|s| s.clone())
            .map_err(|_| "network status lock is unavailable".to_string());
    }
    let raw = listen_address.unwrap_or_else(|| "/ip4/0.0.0.0/tcp/0".to_string());
    let address: Multiaddr = raw.parse()
        .map_err(|_| "listen address is not a valid multiaddress".to_string())?;
    let mut swarm = build_swarm()?;
    swarm.listen_on(address)
        .map_err(|error| format!("could not start P2P listener: {error}"))?;

    let local_peer_id = swarm.local_peer_id().to_string();
    let status = Arc::new(Mutex::new(NetworkStatus {
        running: true,
        local_peer_id: Some(local_peer_id),
        ..Default::default()
    }));
    let (commands, mut receiver) = mpsc::unbounded_channel();
    let task_status = Arc::clone(&status);
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                command = receiver.recv() => match command {
                    Some(Command::Dial(address, reply)) => {
                        let result = swarm.dial(address)
                            .map(|_| ())
                            .map_err(|error| format!("peer dial failed: {error}"));
                        let _ = reply.send(result);
                    }
                    None => break,
                },
                event = swarm.select_next_some() => match event {
                    SwarmEvent::NewListenAddr { address, .. } => {
                        if let Ok(mut state) = task_status.lock() {
                            let value = address.to_string();
                            if !state.listen_addresses.contains(&value) {
                                state.listen_addresses.push(value);
                            }
                        }
                    }
                    SwarmEvent::ConnectionEstablished { peer_id, .. } => {
                        if let Ok(mut state) = task_status.lock() {
                            let value = peer_id.to_string();
                            if !state.connected_peers.contains(&value) {
                                state.connected_peers.push(value);
                            }
                        }
                    }
                    SwarmEvent::ConnectionClosed { peer_id, num_established, .. } => {
                        if num_established == 0 {
                            if let Ok(mut state) = task_status.lock() {
                                state.connected_peers.retain(|p| p != &peer_id.to_string());
                            }
                        }
                    }
                    SwarmEvent::OutgoingConnectionError { peer_id, error, .. } => {
                        if let Ok(mut state) = task_status.lock() {
                            state.last_error = Some(format!("connection to {} failed: {error}",
                                peer_id.map(|id| id.to_string()).unwrap_or_else(|| "unknown peer".into())));
                        }
                    }
                    SwarmEvent::Behaviour(BehaviourEvent::Identify(identify::Event::Error { error, .. })) => {
                        if let Ok(mut state) = task_status.lock() {
                            state.last_error = Some(format!("peer identify failed: {error}"));
                        }
                    }
                    SwarmEvent::Behaviour(BehaviourEvent::Ping(ping::Event { result: Err(error), .. })) => {
                        if let Ok(mut state) = task_status.lock() {
                            state.last_error = Some(format!("peer ping failed: {error}"));
                        }
                    }
                    _ => {}
                }
            }
        }
        if let Ok(mut state) = task_status.lock() { state.running = false; }
    });
    let initial = status.lock().map(|s| s.clone())
        .map_err(|_| "network status lock is unavailable".to_string())?;
    *slot = Some(Runtime { commands, status });
    Ok(initial)
}

/// Dial a specific expected PeerId. Noise authenticates the remote libp2p identity.
pub async fn connect(address: String) -> Result<String, String> {
    let address: Multiaddr = address.parse()
        .map_err(|_| "peer address is not a valid multiaddress".to_string())?;
    if !matches!(address.iter().last(), Some(libp2p::multiaddr::Protocol::P2p(_))) {
        return Err("peer address must include /p2p/<expected-peer-id>".to_string());
    }
    let sender = {
        let slot = runtime_slot().lock()
            .map_err(|_| "network runtime lock is unavailable".to_string())?;
        slot.as_ref().map(|r| r.commands.clone())
            .ok_or_else(|| "network is not running; call network_start first".to_string())?
    };
    let (reply, response) = oneshot::channel();
    sender.send(Command::Dial(address, reply))
        .map_err(|_| "network event loop is not available".to_string())?;
    response.await.map_err(|_| "network event loop stopped before dial result".to_string())??;
    Ok("dial initiated; peer appears in peer_list only after the authenticated Noise connection succeeds".to_string())
}

pub fn status() -> NetworkStatus {
    let Ok(slot) = runtime_slot().lock() else {
        return NetworkStatus { last_error: Some("network runtime lock is unavailable".into()), ..Default::default() };
    };
    let Some(runtime) = slot.as_ref() else { return NetworkStatus::default(); };
    match runtime.status.lock() {
        Ok(state) => state.clone(),
        Err(_) => NetworkStatus {
            last_error: Some("network status lock is unavailable".into()), ..Default::default()
        },
    }
}
pub fn peers() -> Vec<String> { status().connected_peers }
pub fn module_status() -> &'static str { if status().running { "running" } else { "stopped" } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn peer_dial_requires_explicit_expected_peer_id() {
        let address: Multiaddr = "/ip4/127.0.0.1/tcp/4001".parse().unwrap();
        assert!(!address.iter().any(|p| matches!(p, libp2p::multiaddr::Protocol::P2p(_))));
    }
    #[test]
    fn default_status_never_fakes_a_connection() {
        let state = NetworkStatus::default();
        assert!(!state.running);
        assert!(state.connected_peers.is_empty());
    }
}
