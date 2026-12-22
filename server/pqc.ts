import crypto from "node:crypto";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { sha256Hex, timingSafeEqualString } from "./crypto.ts";

/**
 * Standardized Post-Quantum & Hybrid Cryptography Module
 * Backed by audited pure-JS @noble/post-quantum v0.8.0 implementations of:
 *   - NIST FIPS 203: ML-KEM-768 (Key Encapsulation Mechanism)
 *   - NIST FIPS 204: ML-DSA-65 (Lattice-based Digital Signatures)
 *   - NIST FIPS 205: SLH-DSA-SHA2-128s (Stateless Hash-Based Signatures)
 *   - Hybrid Ed25519 + ML-DSA-65 (Classical + PQC Dual Signature)
 *
 * No custom cryptographic primitives are defined here.
 */

export type PqcAlgorithmId = "ML-KEM-768" | "ML-DSA-65" | "SLH-DSA-SHA2-128s" | "Hybrid-Ed25519+ML-DSA-65";

export interface PqcAlgorithmDescriptor {
  id: PqcAlgorithmId;
  standard: string;
  purpose: "kem" | "signature" | "hybrid_signature";
  library: string;
  securityLevel: string;
  publicKeyBytes: number;
  signatureOrCiphertextBytes: number;
  status: "active";
}

export const PQC_ALGORITHM_REGISTRY: PqcAlgorithmDescriptor[] = [
  {
    id: "ML-KEM-768",
    standard: "NIST FIPS 203",
    purpose: "kem",
    library: "@noble/post-quantum/ml-kem.js",
    securityLevel: "Category 3 (≈ AES-192)",
    publicKeyBytes: 1184,
    signatureOrCiphertextBytes: 1088,
    status: "active"
  },
  {
    id: "ML-DSA-65",
    standard: "NIST FIPS 204",
    purpose: "signature",
    library: "@noble/post-quantum/ml-dsa.js",
    securityLevel: "Category 3 (≈ AES-192)",
    publicKeyBytes: 1952,
    signatureOrCiphertextBytes: 3309,
    status: "active"
  },
  {
    id: "SLH-DSA-SHA2-128s",
    standard: "NIST FIPS 205",
    purpose: "signature",
    library: "@noble/post-quantum/slh-dsa.js",
    securityLevel: "Category 1 (Hash-based)",
    publicKeyBytes: 32,
    signatureOrCiphertextBytes: 7856,
    status: "active"
  },
  {
    id: "Hybrid-Ed25519+ML-DSA-65",
    standard: "RFC 8032 + NIST FIPS 204",
    purpose: "hybrid_signature",
    library: "node:crypto + @noble/post-quantum/ml-dsa.js",
    securityLevel: "Dual-assumption (Classical AND Post-Quantum)",
    publicKeyBytes: 1984,
    signatureOrCiphertextBytes: 3373,
    status: "active"
  }
];

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function fromBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

// ---------- ML-KEM-768 (Key Encapsulation) ----------

export function mlKem768Keygen() {
  const { publicKey, secretKey } = ml_kem768.keygen();
  return {
    algorithm: "ML-KEM-768" as const,
    publicKeyB64: toBase64(publicKey),
    secretKeyB64: toBase64(secretKey),
    fingerprint: sha256Hex(publicKey).slice(0, 16)
  };
}

export function mlKem768Encapsulate(publicKeyB64: string) {
  const pk = fromBase64(publicKeyB64);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(pk);
  return {
    cipherTextB64: toBase64(cipherText),
    sharedSecretB64: toBase64(sharedSecret),
    sharedSecretHash: sha256Hex(sharedSecret)
  };
}

export function mlKem768Decapsulate(cipherTextB64: string, secretKeyB64: string) {
  const ct = fromBase64(cipherTextB64);
  const sk = fromBase64(secretKeyB64);
  const sharedSecret = ml_kem768.decapsulate(ct, sk);
  return {
    sharedSecretB64: toBase64(sharedSecret),
    sharedSecretHash: sha256Hex(sharedSecret)
  };
}

// ---------- ML-DSA-65 (Digital Signatures) ----------

export function mlDsa65Keygen() {
  const { publicKey, secretKey } = ml_dsa65.keygen();
  return {
    algorithm: "ML-DSA-65" as const,
    publicKeyB64: toBase64(publicKey),
    secretKeyB64: toBase64(secretKey),
    fingerprint: sha256Hex(publicKey).slice(0, 16)
  };
}

export function mlDsa65Sign(message: string, secretKeyB64: string): string {
  const msg = new TextEncoder().encode(message);
  const sk = fromBase64(secretKeyB64);
  return toBase64(ml_dsa65.sign(msg, sk));
}

export function mlDsa65Verify(message: string, signatureB64: string, publicKeyB64: string): boolean {
  try {
    const msg = new TextEncoder().encode(message);
    const sig = fromBase64(signatureB64);
    const pk = fromBase64(publicKeyB64);
    return ml_dsa65.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

// ---------- SLH-DSA-SHA2-128s (Stateless Hash-Based Signatures) ----------

export function slhDsaKeygen() {
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen();
  return {
    algorithm: "SLH-DSA-SHA2-128s" as const,
    publicKeyB64: toBase64(publicKey),
    secretKeyB64: toBase64(secretKey),
    fingerprint: sha256Hex(publicKey).slice(0, 16)
  };
}

export function slhDsaSign(message: string, secretKeyB64: string): string {
  const msg = new TextEncoder().encode(message);
  const sk = fromBase64(secretKeyB64);
  return toBase64(slh_dsa_sha2_128s.sign(msg, sk));
}

export function slhDsaVerify(message: string, signatureB64: string, publicKeyB64: string): boolean {
  try {
    const msg = new TextEncoder().encode(message);
    const sig = fromBase64(signatureB64);
    const pk = fromBase64(publicKeyB64);
    return slh_dsa_sha2_128s.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

// ---------- Hybrid Ed25519 + ML-DSA-65 Dual Signatures ----------

export interface HybridKeyPair {
  algorithm: "Hybrid-Ed25519+ML-DSA-65";
  ed25519PublicJwk: JsonWebKey;
  ed25519PrivateJwk: JsonWebKey;
  mlDsa65PublicKeyB64: string;
  mlDsa65SecretKeyB64: string;
  combinedFingerprint: string;
}

export function generateHybridKeyPair(): HybridKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const ed25519PublicJwk = publicKey.export({ format: "jwk" }) as JsonWebKey;
  const ed25519PrivateJwk = privateKey.export({ format: "jwk" }) as JsonWebKey;
  const pq = mlDsa65Keygen();
  const combinedFingerprint = sha256Hex(`${JSON.stringify(ed25519PublicJwk)}|${pq.publicKeyB64}`).slice(0, 24);
  return {
    algorithm: "Hybrid-Ed25519+ML-DSA-65",
    ed25519PublicJwk,
    ed25519PrivateJwk,
    mlDsa65PublicKeyB64: pq.publicKeyB64,
    mlDsa65SecretKeyB64: pq.secretKeyB64,
    combinedFingerprint
  };
}

export interface HybridSignatureEnvelope {
  algorithm: "Hybrid-Ed25519+ML-DSA-65";
  messageHash: string;
  ed25519SignatureB64: string;
  mlDsa65SignatureB64: string;
  signedAt: number;
}

export function hybridSign(
  message: string,
  ed25519PrivateJwk: JsonWebKey,
  mlDsa65SecretKeyB64: string
): HybridSignatureEnvelope {
  const messageHash = sha256Hex(message);
  const transcript = `AWENET/HYBRID/V1|${messageHash}`;
  const privKey = crypto.createPrivateKey({ key: ed25519PrivateJwk as crypto.JsonWebKey, format: "jwk" });
  const edSig = crypto.sign(null, Buffer.from(transcript, "utf8"), privKey).toString("base64");
  const pqSig = mlDsa65Sign(transcript, mlDsa65SecretKeyB64);
  return {
    algorithm: "Hybrid-Ed25519+ML-DSA-65",
    messageHash,
    ed25519SignatureB64: edSig,
    mlDsa65SignatureB64: pqSig,
    signedAt: Date.now()
  };
}

export function hybridVerify(
  message: string,
  envelope: HybridSignatureEnvelope,
  ed25519PublicJwk: JsonWebKey,
  mlDsa65PublicKeyB64: string
): { valid: boolean; ed25519Valid: boolean; mlDsa65Valid: boolean; hashMatch: boolean } {
  const expectedHash = sha256Hex(message);
  const hashMatch = timingSafeEqualString(expectedHash, envelope.messageHash || "");
  if (!hashMatch) {
    return { valid: false, ed25519Valid: false, mlDsa65Valid: false, hashMatch: false };
  }
  const transcript = `AWENET/HYBRID/V1|${expectedHash}`;
  let ed25519Valid = false;
  try {
    const pubKey = crypto.createPublicKey({ key: ed25519PublicJwk as crypto.JsonWebKey, format: "jwk" });
    ed25519Valid = crypto.verify(
      null,
      Buffer.from(transcript, "utf8"),
      pubKey,
      Buffer.from(envelope.ed25519SignatureB64, "base64")
    );
  } catch {
    ed25519Valid = false;
  }
  const mlDsa65Valid = mlDsa65Verify(transcript, envelope.mlDsa65SignatureB64, mlDsa65PublicKeyB64);
  return {
    valid: ed25519Valid && mlDsa65Valid,
    ed25519Valid,
    mlDsa65Valid,
    hashMatch
  };
}

/**
 * Real end-to-end self-test verifying ML-KEM-768, ML-DSA-65, SLH-DSA-SHA2-128s,
 * and Hybrid Ed25519+ML-DSA-65 (including tamper rejection).
 */
export function runPqcSelfTest() {
  const start = performance.now();
  const sample = `AWENET/SELFTEST/${Date.now()}`;

  // ML-KEM-768
  const kemKeys = mlKem768Keygen();
  const enc = mlKem768Encapsulate(kemKeys.publicKeyB64);
  const dec = mlKem768Decapsulate(enc.cipherTextB64, kemKeys.secretKeyB64);
  const kemOk = timingSafeEqualString(enc.sharedSecretHash, dec.sharedSecretHash);

  // ML-DSA-65
  const dsaKeys = mlDsa65Keygen();
  const dsaSig = mlDsa65Sign(sample, dsaKeys.secretKeyB64);
  const dsaOk = mlDsa65Verify(sample, dsaSig, dsaKeys.publicKeyB64);
  const dsaTamperRejected = !mlDsa65Verify(`${sample}:tampered`, dsaSig, dsaKeys.publicKeyB64);

  // SLH-DSA-SHA2-128s
  const slhKeys = slhDsaKeygen();
  const slhSig = slhDsaSign(sample, slhKeys.secretKeyB64);
  const slhOk = slhDsaVerify(sample, slhSig, slhKeys.publicKeyB64);
  const slhTamperRejected = !slhDsaVerify(`${sample}:tampered`, slhSig, slhKeys.publicKeyB64);

  // Hybrid Ed25519 + ML-DSA-65
  const hybKeys = generateHybridKeyPair();
  const hybEnv = hybridSign(sample, hybKeys.ed25519PrivateJwk, hybKeys.mlDsa65SecretKeyB64);
  const hybOk = hybridVerify(sample, hybEnv, hybKeys.ed25519PublicJwk, hybKeys.mlDsa65PublicKeyB64).valid;
  const hybTamperRejected = !hybridVerify(
    `${sample}:tampered`,
    hybEnv,
    hybKeys.ed25519PublicJwk,
    hybKeys.mlDsa65PublicKeyB64
  ).valid;

  const durationMs = Number((performance.now() - start).toFixed(2));
  return {
    allPassed: kemOk && dsaOk && dsaTamperRejected && slhOk && slhTamperRejected && hybOk && hybTamperRejected,
    durationMs,
    results: {
      "ML-KEM-768": { roundTripOk: kemOk, sharedSecretBytes: 32 },
      "ML-DSA-65": { verifyOk: dsaOk, tamperRejected: dsaTamperRejected },
      "SLH-DSA-SHA2-128s": { verifyOk: slhOk, tamperRejected: slhTamperRejected },
      "Hybrid-Ed25519+ML-DSA-65": { verifyOk: hybOk, tamperRejected: hybTamperRejected }
    },
    caveat:
      "Algorithms execute via audited @noble/post-quantum v0.8.0 and Node.js crypto. This does not certify hardware keystore isolation or an independent third-party audit of the full application envelope."
  };
}
