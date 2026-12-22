# AWENET CLI & Android Build Guide

## AWENET Network CLI (`cli/awenet.ts`)
Zero-dependency TypeScript CLI communicating directly with any live AWENET node over HTTP/HTTPS.

```bash
# Quick health & federation checks
npm run cli -- health --url http://127.0.0.1:3000
npm run cli -- federation info --json
npm run cli -- ice --json

# Register a real Ed25519 identity & store session token in ~/.awenet/config.json (0600)
npm run cli -- identity register "Alice" "alicenet1"

# Multi-node federation sync
npm run cli -- federation add "EU-Relay-1" "https://node-eu.example.org" "eu-west"
npm run cli -- federation peers
npm run cli -- federation sync <peerId>

# Nodes, wallet, distributed vault, messenger, developer & PQC
npm run cli -- nodes list
npm run cli -- wallet balance
npm run cli -- files upload ./hello.txt
npm run cli -- files verify <fileId>
npm run cli -- chat discover
npm run cli -- chat bot-send <channelId> "Hello" --bot-token "$AWENET_BOT_TOKEN"
npm run cli -- dev workflows --json
npm run cli -- pqc self-test --json
```

Pass `--json` to any command for strict machine-readable output in CI/CD pipelines.

## Android Gradle Scaffold (`android/` + `capacitor.config.json`)
The repository includes a real Android Gradle project (`org.ararat33.awenet`, compileSdk/targetSdk 35, minSdk 24) using `WebViewAssetLoader` (secure HTTPS origin, no `file://` access, no cleartext traffic, no automatic cloud backup).

### Permissions
- `INTERNET`, `ACCESS_NETWORK_STATE`
- `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `CAMERA` (for WebRTC voice/video calls)

### Local / CI Assembly
```bash
npm run build
mkdir -p android/app/src/main/assets/www
cp -r dist/* android/app/src/main/assets/www/
cd android && gradle assembleDebug bundleRelease
```

In GitHub Actions, both `android.yml` and `netmultydepoly.yml` automatically install Gradle 8.10.2 with caching, embed `dist/`, and produce signed (when signing secrets are set) or unsigned APK/AAB artifacts plus `SHA256SUMS.txt`.
