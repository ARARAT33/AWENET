# AWENET CI/CD Pipelines, Federation & Signing Secrets

All workflows avoid `actions/checkout` because `ARARAT33/AWENET` uses **SHA-256 Git object IDs**. Every job downloads the source tarball directly via `curl` / `Invoke-WebRequest` / Python REST API.

## Speed Optimizations Applied
- **`concurrency:`** cancels superseded runs on the same branch/tag immediately.
- **`timeout-minutes:`** caps runaway jobs across Linux, Windows, macOS, and Android.
- **Caching**: `actions/cache@v4` for npm, `Swatinem/rust-cache@v2` for Cargo/Tauri, and `gradle/actions/setup-gradle@v4` for Android.
- **Shared preflight build**: `netmultydepoly.yml` runs `tsc --noEmit`, the full test suite (`--test-force-exit`), and `npm run build` **once**, then fans out `dist/` to parallel platform jobs.

## Workflows Inventory (`.github/workflows/`)
| File | Name | Purpose |
| --- | --- | --- |
| `netmultydepoly.yml` | `netmultydepoly` | Full multi-platform release pipeline with separate parallel jobs for Web/PWA, CLI, Android, Windows x64/ARM64, Linux x64/ARM64, macOS ARM64/x64, Native Rust, Security Scan, Unified Release, and Job Summary |
| `ci-pr-validation.yml` | `AWENET PR Validation` | Fast PR typecheck, tests, build, and npm audit |
| `frontend.yml` | `AWENET Frontend CI` | Web build + `SHA256SUMS.txt` artifact |
| `android.yml` | `AWENET Android Build (APK & AAB)` | Gradle APK/AAB build embedding `dist/` |
| `desktop.yml` | `AWENET Desktop Builds` | Tauri EXE/MSI, AppImage/DEB/RPM, DMG/PKG matrix |
| `native-rust.yml` | `AWENET native Rust core` | `cargo check` & `cargo test` across Linux/Windows/macOS |
| `security-audit.yml` | `AWENET Security & Dependency Audit` | Weekly + push audit, tests, and secret pattern scan |
| `release.yml` | `AWENET Unified Release` | Tag-triggered web archive + `SHA256SUMS.txt` GitHub Release |

## Optional Signing Secrets (GitHub Repository Secrets)
Without these secrets, `netmultydepoly.yml`, `android.yml`, and `desktop.yml` emit **unsigned** artifacts cleanly with warnings and checksums.

- **Android**: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
- **Windows**: `WINDOWS_CERTIFICATE_BASE64`, `WINDOWS_CERTIFICATE_PASSWORD`
- **macOS**: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`

## Server Runtime Environment Variables (Federation & WebRTC TURN)
- `AWENET_NODE_ID` / `AWENET_NODE_NAME` / `AWENET_REGION` — Custom identity metadata in `GET /api/federation/info`.
- `AWENET_ALLOW_LOCAL_PEERS=1` — Opt-in flag to allow syncing against private/loopback peers during local lab testing (blocked by SSRF policy by default).
- `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` — Optional external TURN relay returned dynamically by `GET /api/webrtc/ice-servers` for strict corporate/mobile NAT traversal.
