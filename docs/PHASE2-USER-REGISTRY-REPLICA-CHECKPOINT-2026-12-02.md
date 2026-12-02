# Phase 2: durable User Registry follower checkpoints

Date: 2026-12-02

## Problem

A Founder signature proves that a User Registry snapshot was authorized. It does
not stop a follower from being shown an older, still-valid signed snapshot after
the follower has already accepted a newer registry sequence.

## Change

The new `user_registry_replica` module adds a follower-side durable store:

- Verifies the existing Founder-signed envelope with the pinned Founder public key.
- Binds the accepted registry sequence and BLAKE3 digest of the exact envelope bytes
  to the local Node identity.
- Stores two independent local-Node-signed anchors: a checkpoint and a one-time
  bootstrap marker, each with domain-separated signing bytes.
- Requires explicit one-time bootstrap when both anchors are absent.
- Rejects a stale signed snapshot and rejects different signed snapshots that
  reuse the same registry sequence.
- Detects rollback of either one anchor by using the higher valid anchor and
  repairing the lagging copy only after the snapshot matches that high-water mark.
- Advances the marker before snapshot publication and the checkpoint after it.
  If publication is interrupted, startup fails closed or repairs from the
  higher signed anchor; the in-memory registry is changed only after all writes
  succeed.
- Reuses the existing atomic manifest writer; no dependency or lockfile change.

## Validation added

Five tests cover explicit bootstrap, durable newer-snapshot application and
restart rollback rejection, same-sequence equivocation, independent single-anchor
rollback repair, and local-Node binding / consumed bootstrap-marker rejection.

## Scope boundary

This is a durable local follower-store primitive. It is **not yet wired** into
the Node runtime's live User Registry mutex, login/session lifecycle, HTTP APIs,
or a network transport stream. No cross-node User Registry replication is
claimed. Full filesystem rollback of both local anchors and the snapshot cannot
be prevented by software-only files; production deployments need protected
backup/host integrity or an external monotonic trust anchor.
