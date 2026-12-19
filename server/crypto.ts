import crypto from "node:crypto";

export type KeyAlgorithm = "Ed25519" | "ECDSA-P256";

export function sha256Hex(input: string | Buffer | Uint8Array): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function computeAweIdFromJwk(publicKeyJwk: JsonWebKey): { aweId: string; fingerprint: string } {
  const canonical = JSON.stringify(sortJwkKeys(publicKeyJwk));
  const fullHash = sha256Hex(canonical);
  return {
    aweId: `awe_${fullHash.slice(0, 24)}`,
    fingerprint: fullHash.slice(0, 16).match(/.{1,4}/g)?.join(":") ?? fullHash.slice(0, 16)
  };
}

function sortJwkKeys(jwk: JsonWebKey): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(jwk).sort()) {
    sorted[key] = (jwk as Record<string, unknown>)[key];
  }
  return sorted;
}

export function isValidPublicJwk(jwk: unknown, algorithm: KeyAlgorithm): jwk is JsonWebKey {
  if (!jwk || typeof jwk !== "object") return false;
  const obj = jwk as Record<string, unknown>;
  // Never accept private key material on the server
  if ("d" in obj && obj.d !== undefined) return false;
  if (algorithm === "Ed25519") {
    return obj.kty === "OKP" && obj.crv === "Ed25519" && typeof obj.x === "string" && obj.x.length > 20;
  }
  return (
    obj.kty === "EC" &&
    obj.crv === "P-256" &&
    typeof obj.x === "string" &&
    typeof obj.y === "string" &&
    obj.x.length > 20 &&
    obj.y.length > 20
  );
}

export function verifyDetachedSignature(
  message: string,
  signatureB64: string,
  publicKeyJwk: JsonWebKey,
  algorithm: KeyAlgorithm
): boolean {
  try {
    if (!message || !signatureB64) return false;
    const keyObj = crypto.createPublicKey({
      key: publicKeyJwk as crypto.JsonWebKey,
      format: "jwk"
    });
    const sigBuf = Buffer.from(signatureB64, "base64");
    const msgBuf = Buffer.from(message, "utf8");
    if (algorithm === "Ed25519") {
      return crypto.verify(null, msgBuf, keyObj, sigBuf);
    }
    // Web Crypto ECDSA produces raw IEEE P1363 (r || s) 64-byte signature
    return crypto.verify("sha256", msgBuf, { key: keyObj, dsaEncoding: "ieee-p1363" }, sigBuf);
  } catch {
    return false;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Deterministic bounded SHA-256 hash work verifier shared between client and server.
 * The server verifies the EXACT proof hash before issuing any ONECOIN reward.
 */
export function verifyComputeProof(
  seedInput: string,
  rounds: number,
  claimedProofHash: string
): boolean {
  if (rounds < 100 || rounds > 5000) return false;
  let digest = seedInput;
  for (let i = 0; i < rounds; i++) {
    digest = sha256Hex(`${digest}:${i}`);
  }
  return timingSafeEqualString(digest, claimedProofHash);
}
