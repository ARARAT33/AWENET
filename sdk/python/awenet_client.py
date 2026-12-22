"""
AWENET Universal Client SDK (Python 3 stdlib — zero external dependencies).
Connects any Python application directly to the AWENET Protocol v1.0 Gateway.
"""
from __future__ import annotations

import hashlib
import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple


def canonical_jwk_json(jwk: Dict[str, Any]) -> str:
    """Sort top-level JWK keys lexicographically and emit compact JSON."""
    return json.dumps({k: jwk[k] for k in sorted(jwk.keys())}, separators=(",", ":"))


def derive_awe_id(public_key_jwk: Dict[str, Any]) -> Tuple[str, str]:
    """Derive permanent AWE-ID and 4x4 colon-separated fingerprint matching AWENET v1.0 spec."""
    digest = hashlib.sha256(canonical_jwk_json(public_key_jwk).encode("utf-8")).hexdigest()
    awe_id = f"awe_{digest[:24]}"
    fp_raw = digest[:16]
    fingerprint = ":".join(fp_raw[i : i + 4] for i in range(0, 16, 4))
    return awe_id, fingerprint


def build_packet_transcript(
    version: str,
    packet_type: str,
    sender_awe_id: str,
    timestamp_ms: int,
    nonce: str,
    payload: Any,
) -> Tuple[str, str]:
    payload_json = json.dumps(payload, separators=(",", ":"))
    payload_sha256 = hashlib.sha256(payload_json.encode("utf-8")).hexdigest()
    transcript = (
        f"AWENET/PKT/V1|{version}|{packet_type}|{sender_awe_id}|"
        f"{timestamp_ms}|{nonce}|{payload_sha256}"
    )
    return transcript, payload_sha256


class AwenetClient:
    def __init__(self, base_url: str, token: Optional[str] = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def _request(
        self, method: str, route: str, body: Optional[Any] = None
    ) -> Tuple[int, Dict[str, Any]]:
        url = f"{self.base_url}{route}"
        headers: Dict[str, str] = {}
        data: Optional[bytes] = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"

        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8")
            try:
                parsed = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                parsed = {"error": raw}
            return err.code, parsed

    def get_manifest(self) -> Tuple[int, Dict[str, Any]]:
        return self._request("GET", "/api/protocol/v1/manifest")

    def get_features(self, status: Optional[str] = None) -> Tuple[int, Dict[str, Any]]:
        qs = f"?status={urllib.parse.quote(status)}" if status else ""
        return self._request("GET", f"/api/protocol/v1/features{qs}")

    def get_test_vectors(self) -> Tuple[int, Dict[str, Any]]:
        return self._request("GET", "/api/protocol/v1/test-vectors")

    def negotiate(
        self,
        client_name: str = "awenet-python-sdk",
        versions: Optional[List[str]] = None,
        algorithms: Optional[List[str]] = None,
        capabilities: Optional[List[str]] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        return self._request(
            "POST",
            "/api/protocol/v1/negotiate",
            {
                "clientName": client_name,
                "clientLanguage": "python3",
                "versions": versions or ["1.0.0"],
                "algorithms": algorithms or ["Ed25519"],
                "capabilities": capabilities or ["identity", "search", "knowledge", "sites"],
            },
        )

    def search(self, query: str, scope: str = "all") -> Tuple[int, Dict[str, Any]]:
        qs = urllib.parse.urlencode({"q": query, "scope": scope})
        return self._request("GET", f"/api/search?{qs}")

    def list_knowledge(self, category: Optional[str] = None) -> Tuple[int, Dict[str, Any]]:
        qs = f"?category={urllib.parse.quote(category)}" if category else ""
        return self._request("GET", f"/api/knowledge{qs}")

    def list_social_posts(self, feed: str = "all") -> Tuple[int, Dict[str, Any]]:
        return self._request("GET", f"/api/social/posts?feed={urllib.parse.quote(feed)}")

    def list_compute_jobs(self, status: Optional[str] = None) -> Tuple[int, Dict[str, Any]]:
        qs = f"?status={urllib.parse.quote(status)}" if status else ""
        return self._request("GET", f"/api/compute/jobs{qs}")

    def resolve_domain(self, domain: str) -> Tuple[int, Dict[str, Any]]:
        return self._request("GET", f"/api/dns/resolve/{urllib.parse.quote(domain)}")

    def verify_conformance(self) -> Dict[str, Any]:
        """Run live cross-language protocol verification against deterministic server vectors."""
        m_status, manifest = self.get_manifest()
        v_status, vectors = self.get_test_vectors()
        n_status, neg = self.negotiate()
        jwk_vec = vectors.get("jwkCanonicalization", {})
        derived_id, derived_fp = derive_awe_id(jwk_vec.get("inputJwk", {}))
        return {
            "manifestStatus": m_status,
            "protocolVersion": manifest.get("version"),
            "vectorsStatus": v_status,
            "negotiationStatus": n_status,
            "compatible": bool(neg.get("compatible")),
            "aweIdMatchesVector": derived_id == jwk_vec.get("expectedAweId"),
            "fingerprintMatchesVector": derived_fp == jwk_vec.get("expectedFingerprint"),
            "derivedAweId": derived_id,
            "derivedFingerprint": derived_fp,
        }
