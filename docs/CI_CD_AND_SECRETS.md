# AWENET Multiplatform CI/CD & Signing Secrets

All GitHub Actions workflows in `.github/workflows/` are configured for repositories using **SHA-256 Git object IDs**, downloading source archives via `curl` / `Invoke-WebRequest` instead of standard `actions/checkout`.

## Workflows

| Workflow | Trigger | Outputs |
|---|---|---|
| `ci-pr-validation.yml` | Pull Requests to `main` | TypeScript check, unit/integration tests, production build, `npm audit` |
| `frontend.yml` | Push / PR to `main` | `awenet-web-dist` + `SHA256SUMS.txt` |
| `android.yml` | Tags `v*` / manual | APK & AAB packages (unsigned fallback when secrets absent) + `SHA256SUMS.txt` |
| `desktop.yml` | Tags `v*` / manual | Windows (`x64`/`arm64` EXE/MSI), Linux (`x64`/`arm64` AppImage/DEB/RPM), macOS (`arm64`/`x64` DMG/PKG) + `SHA256SUMS.txt` |
| `native-rust.yml` | Push / manual | Native Rust workspace builds |
| `security-audit.yml` | Weekly / Push to `main` | `npm audit`, PQC/security/payment test suite, secret-pattern scan |
| `release.yml` | Tags `v*` / manual | Unified GitHub Release with consolidated `SHA256SUMS.txt` and generated release notes |

## Optional Signing Secrets (GitHub Settings > Secrets and variables > Actions)

### Android (APK / AAB)
- `ANDROID_KEYSTORE_BASE64`: Base64-encoded release `.jks`/`.keystore` file
- `ANDROID_KEYSTORE_PASSWORD`: Keystore password
- `ANDROID_KEY_ALIAS`: Signing key alias
- `ANDROID_KEY_PASSWORD`: Signing key password

### Windows (EXE / MSI)
- `WINDOWS_CERTIFICATE_BASE64`: Base64-encoded Authenticode `.pfx` certificate
- `WINDOWS_CERTIFICATE_PASSWORD`: Certificate password

### macOS (DMG / PKG & Notarization)
- `APPLE_CERTIFICATE`: Base64-encoded Developer ID Application `.p12`
- `APPLE_CERTIFICATE_PASSWORD`: Certificate password
- `APPLE_ID`: Apple Developer account email
- `APPLE_PASSWORD`: App-specific password for notarization
- `APPLE_TEAM_ID`: Apple Developer Team ID

## Honest Behavior When Secrets Are Missing
- Workflows emit **unsigned** build artifacts with explicit warnings and `SHA256SUMS.txt` checksums rather than faking signatures.
- Running full native Rust/Android/macOS binaries requires GitHub Actions runners (or local SDK toolchains); `rustc`, `cargo`, and Android SDK are not installed inside the cloud preview container.
