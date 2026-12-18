# AWENET

AWENET is a cross-device application project using existing technologies. The repository is the source of truth for implementation status.

## Product direction

One installable experience for Browser, Messenger, App Store, ONECOIN wallet, Files, P2P networking, resource sharing, identity, and founder administration.

**Engineering rule:** reuse mature technologies. Do not invent a browser engine, cryptographic algorithms, transport protocols, programming language, or blockchain.

## What works in this repository today

- React + TypeScript user interface with Armenian navigation.
- Tauri 2 desktop application shell.
- Progressive Web App (PWA) manifest and service-worker build integration, allowing installation from a supported browser after the web build is hosted over HTTPS.
- Cross-platform desktop build workflows for Windows, Linux, and macOS.
- The native core implements Ed25519 identity creation, signing/verification and OS credential-store storage, plus SQLite-backed local settings.
- P2P, messaging, encrypted file storage, wallet, app marketplace and admin operations are not yet implemented. Identity unit tests use an in-memory secret store; OS keyring integration still requires on-device validation.

A build workflow is not proof that an installer has been successfully produced. Check GitHub Actions and the release artifacts before installing. See [IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

## Install on different devices

### Web / Android / iPhone / tablet
After the PWA build is deployed to an HTTPS website:
- Android / desktop Chrome or Edge: open the site and choose **Install app**.
- iPhone / iPad: open the site in Safari, choose **Share**, then **Add to Home Screen**.

The service worker caches the app shell; it does not make network-dependent services work offline.

### Windows / macOS / Linux
Run the **AWENET desktop builds** workflow in GitHub Actions, or push a version tag such as `v0.1.0`. The workflow is configured to produce platform-native installers and attach release files for tags. The first successful run is still required before installers can be called verified.

## Technology baseline

- Desktop shell: Tauri 2
- Native core: Rust
- UI: React + TypeScript + Vite
- PWA: vite-plugin-pwa / Workbox
- Local persistence: SQLite for settings; encrypted file storage remains a target
- P2P integration target: rust-libp2p (Kademlia, QUIC/TCP, relay, AutoNAT)
- Browser target: system WebView (WebView2 on Windows)
- Calls target: WebRTC
- Distributed content target: IPFS/Kubo adapter
- Identity: Ed25519 through ed25519-dalek; X25519 remains a target
- Wallet target: selected external blockchain integration; no custom blockchain
- Sandboxed app execution target: WebAssembly / Wasmtime

## Development

Requirements: Rust stable, Node.js LTS, npm, and platform prerequisites for Tauri 2.

```sh
npm install
npm run dev
```

Desktop development and builds:

```sh
npm run tauri dev
npm run build
npm run tauri build
```

On Ubuntu/Debian, install the Tauri and AppImage build prerequisites first:

```sh
sudo apt-get install build-essential pkg-config dpkg-dev squashfs-tools patchelf libwebkit2gtk-4.1-dev libxdo-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev
```

## Security

Never upload private keys, recovery phrases, wallet secrets, or unencrypted user content. Privileged operations must be permission-gated and auditable. Do not present demo balances or simulated resource rewards as real money.

## Languages

The interface and documentation should support Armenian and English. New architecture and security decisions should be documented in both languages where practical.

## License

License decision pending. Do not assume that the project is open-source licensed until a license file is added.
