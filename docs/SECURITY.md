# Security Baseline / Անվտանգության հիմք

- Use established cryptographic libraries only; never invent algorithms.
- Generate identity keys on-device; keep private keys out of logs, telemetry, cloud storage and admin interfaces.
- Encrypt private messages and files before transmission or remote storage.
- Require explicit per-app permissions and isolate untrusted application code.
- Verify signatures and hashes for installers, updates, app packages and network receipts.
- Protect local secrets with the operating-system credential store where possible.
- Store the Ed25519 private seed only through the OS keyring adapter; keep the SQLite settings database free of private keys, tokens and message content.
- Recovery must use user-controlled recovery material and trusted-device approval.
- Apply rate limits, abuse controls and replay protection to network and wallet actions.
- Treat peer-provided content and metadata as untrusted input.
- Keep logs free of message contents, private keys, recovery phrases and sensitive payloads.

A security claim is not valid solely because a dependency is included. Each feature needs threat modeling and tests.
