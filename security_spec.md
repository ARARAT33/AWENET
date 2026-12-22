# AWENET Admin Anchor Security Spec

1. **Data Invariants**:
   - At most ONE `/admin_anchors/founder` document can ever exist. Once created, it cannot be updated or deleted by any identity, including the Admin itself.
   - Only `araratavetisyan777999@gmail.com` with `email_verified == true` may create `/admins/{uid}`, `/admin_anchors/founder`, `/admin_vault/founder`, or append `/admin_anchors/founder/mirrors/{mirrorId}`.
   - PII (`ownerEmail`) is strictly isolated inside `/admins/{adminUid}` and `/admin_vault/founder` and is never readable by non-admin users.
   - Public cryptographic anchor `/admin_anchors/founder` holds zero PII and enforces regex/type/size validation synchronized with `firebase-blueprint.json`.
   - Operational user/NETER data (`identities`, `channels`, `files`, `docs`, `tasks`, `sites`, `apps`, `ledger`, `nodes`) lives on AWENET network servers (SQLite + federation peers), never mixed into the immutable Admin anchor.

2. **Dirty Dozen Adversarial Payloads (all rejected)**:
   - Unauthenticated read of `/admin_vault/founder` -> `PERMISSION_DENIED`.
   - Unverified email claim spoofing `email == 'araratavetisyan777999@gmail.com'` with `email_verified == false` -> `PERMISSION_DENIED`.
   - Non-admin user attempting to write `/admin_anchors/founder` -> `PERMISSION_DENIED`.
   - Admin attempting to `update` `/admin_anchors/founder` after lock -> `PERMISSION_DENIED` (`allow update, delete: if false`).
   - Admin attempting to `delete` `/admin_anchors/founder` -> `PERMISSION_DENIED`.
   - Creating `/admin_anchors/other_id` instead of `'founder'` -> `PERMISSION_DENIED`.
   - Shadow extra field injection (`extraAdmin: true`) on `/admin_anchors/founder` -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
   - Forged client timestamp (`lockedAt != request.time`) -> `PERMISSION_DENIED`.
   - Oversized string (> 64 chars in `founderAlias` or > 128 chars ID) -> `PERMISSION_DENIED`.
   - Wrong `immutable: false` flag -> `PERMISSION_DENIED`.
   - Orphaned mirror creation under `/admin_anchors/founder/mirrors/m1` before `/admin_anchors/founder` exists -> `PERMISSION_DENIED`.
   - Blanket list query on `/admin_vault` or `/admins` by non-admin -> `PERMISSION_DENIED`.
