import type { AweIdentity, KeyAlgorithm } from "../types/awenet";

const enc = new TextEncoder();
const dec = new TextDecoder();

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function sortJwkKeys(jwk: JsonWebKey): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(jwk).sort()) {
    sorted[key] = (jwk as Record<string, unknown>)[key];
  }
  return sorted;
}

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
  const data: ArrayBuffer =
    typeof input === "string"
      ? toArrayBuffer(enc.encode(input))
      : input instanceof Uint8Array
        ? toArrayBuffer(input)
        : input;
  const hash = await crypto.subtle.digest("SHA-256", data);
  return toHex(hash);
}

export async function computeCid(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const hex = await sha256Hex(buf);
  return `cid:sha256:${hex.slice(0, 32)}`;
}

export function shortId(id: string, head = 10, tail = 6): string {
  if (!id) return "";
  if (id.length <= head + tail + 3) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

export async function generateIdentity(alias = "Operator"): Promise<AweIdentity> {
  let algorithm: KeyAlgorithm = "Ed25519";
  let keyPair: CryptoKeyPair;

  try {
    keyPair = (await crypto.subtle.generateKey(
      { name: "Ed25519" } as AlgorithmIdentifier,
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
  } catch {
    algorithm = "ECDSA-P256";
    keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    );
  }

  const publicKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  const canonical = JSON.stringify(sortJwkKeys(publicKeyJwk));
  const fullHash = await sha256Hex(canonical);
  const aweId = `awe_${fullHash.slice(0, 24)}`;
  const fingerprint = fullHash.slice(0, 16).match(/.{1,4}/g)?.join(":") ?? fullHash.slice(0, 16);

  return {
    aweId,
    algorithm,
    publicKeyJwk,
    privateKeyJwk,
    fingerprint,
    alias,
    bio: "",
    createdAt: Date.now(),
    isFounderProfile: false,
    devices: []
  };
}

async function importPrivateKey(jwk: JsonWebKey, algorithm: KeyAlgorithm): Promise<CryptoKey> {
  if (algorithm === "Ed25519") {
    return crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" } as AlgorithmIdentifier, false, ["sign"]);
  }
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function importPublicKey(jwk: JsonWebKey, algorithm: KeyAlgorithm): Promise<CryptoKey> {
  if (algorithm === "Ed25519") {
    return crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" } as AlgorithmIdentifier, false, ["verify"]);
  }
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

export async function signText(message: string, identity: Pick<AweIdentity, "privateKeyJwk" | "algorithm">): Promise<string> {
  const key = await importPrivateKey(identity.privateKeyJwk, identity.algorithm);
  const data = toArrayBuffer(enc.encode(message));
  const params: AlgorithmIdentifier | EcdsaParams =
    identity.algorithm === "Ed25519"
      ? ({ name: "Ed25519" } as AlgorithmIdentifier)
      : { name: "ECDSA", hash: "SHA-256" };
  const sig = await crypto.subtle.sign(params, key, data);
  return toBase64(new Uint8Array(sig));
}

export async function verifyText(
  message: string,
  signatureB64: string,
  publicKeyJwk: JsonWebKey,
  algorithm: KeyAlgorithm
): Promise<boolean> {
  try {
    const key = await importPublicKey(publicKeyJwk, algorithm);
    const data = toArrayBuffer(enc.encode(message));
    const sig = toArrayBuffer(fromBase64(signatureB64));
    const params: AlgorithmIdentifier | EcdsaParams =
      algorithm === "Ed25519"
        ? ({ name: "Ed25519" } as AlgorithmIdentifier)
        : { name: "ECDSA", hash: "SHA-256" };
    return await crypto.subtle.verify(params, key, sig, data);
  } catch {
    return false;
  }
}

export async function encryptVault(identity: AweIdentity, passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(enc.encode(passphrase)), "PBKDF2", false, [
    "deriveKey"
  ]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toArrayBuffer(salt), iterations: 120000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(enc.encode(JSON.stringify(identity)))
  );
  return JSON.stringify(
    {
      format: "awenet-encrypted-identity-v1",
      algorithm: "PBKDF2-AES-256-GCM",
      aweId: identity.aweId,
      salt: toBase64(salt),
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(ciphertext)),
      exportedAt: Date.now()
    },
    null,
    2
  );
}

export async function decryptVault(jsonText: string, passphrase: string): Promise<AweIdentity> {
  const parsed = JSON.parse(jsonText) as {
    format?: string;
    salt?: string;
    iv?: string;
    ciphertext?: string;
    aweId?: string;
    publicKeyJwk?: JsonWebKey;
    privateKeyJwk?: JsonWebKey;
  };
  if (parsed.format === "awenet-encrypted-identity-v1" && parsed.salt && parsed.iv && parsed.ciphertext) {
    const salt = fromBase64(parsed.salt);
    const iv = fromBase64(parsed.iv);
    const ciphertext = fromBase64(parsed.ciphertext);
    const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(enc.encode(passphrase)), "PBKDF2", false, [
      "deriveKey"
    ]);
    const aesKey = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: toArrayBuffer(salt), iterations: 120000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext)
    );
    return JSON.parse(dec.decode(plain)) as AweIdentity;
  }
  if (parsed.aweId && parsed.publicKeyJwk && parsed.privateKeyJwk) {
    return parsed as unknown as AweIdentity;
  }
  throw new Error("Invalid AWENET identity backup file.");
}

export async function runComputeProof(seedInput: string, rounds = 600): Promise<{ proofHash: string; durationMs: number }> {
  const start = performance.now();
  let digest = seedInput;
  for (let i = 0; i < rounds; i++) {
    digest = await sha256Hex(`${digest}:${i}`);
  }
  return { proofHash: digest, durationMs: Math.max(1, Math.round(performance.now() - start)) };
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  return toBase64(new Uint8Array(buf));
}

export async function generateNetsklSecret(): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function buildNetsklKeyfile(identity: AweIdentity, secretPassphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(enc.encode(secretPassphrase)), "PBKDF2", false, [
    "deriveKey"
  ]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toArrayBuffer(salt), iterations: 150000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(enc.encode(JSON.stringify(identity)))
  );
  return JSON.stringify(
    {
      format: "AWENET-NETSKL-V1",
      cipher: "PBKDF2-SHA256-150k/AES-256-GCM",
      aweId: identity.aweId,
      algorithm: identity.algorithm,
      salt: toBase64(salt),
      iv: toBase64(iv),
      payload: toBase64(new Uint8Array(ciphertext)),
      issuedAt: Date.now()
    },
    null,
    2
  );
}

export function normalizeKeyfileContent(fileContent: string): { rawJson: string; parsed: Record<string, unknown> } | null {
  if (!fileContent || typeof fileContent !== "string") return null;
  const clean = fileContent.replace(/^\uFEFF/, "").trim();
  if (!clean) return null;

  try {
    const obj = JSON.parse(clean) as Record<string, unknown>;
    if (obj && typeof obj === "object") {
      return { rawJson: clean, parsed: obj };
    }
  } catch {
    // not direct json
  }

  // Try base64 decoding
  try {
    const decoded = atob(clean);
    if (decoded && (decoded.trim().startsWith("{") || decoded.trim().startsWith("["))) {
      const obj = JSON.parse(decoded.trim()) as Record<string, unknown>;
      if (obj && typeof obj === "object") {
        return { rawJson: decoded.trim(), parsed: obj };
      }
    }
  } catch {
    // not base64
  }

  return null;
}

export function inspectKeyfile(fileContent: string): {
  kind: "netskl" | "vault" | "plain" | "netpack" | "invalid";
  aweId?: string;
  algorithm?: string;
  encrypted: boolean;
  unwrappedJson?: string;
} {
  if (!fileContent || typeof fileContent !== "string") {
    return { kind: "invalid", encrypted: false };
  }
  const clean = fileContent.replace(/^\uFEFF/, "").trim();
  if (clean.startsWith("NETER1:")) {
    return { kind: "netpack", encrypted: true };
  }

  const normalized = normalizeKeyfileContent(clean);
  if (!normalized) {
    return { kind: "invalid", encrypted: false };
  }

  let parsed = normalized.parsed;
  let rawJson = normalized.rawJson;

  // Unwrap wrapper object if wrapped in { identity }, { keypair }, { account }, { vault }, or { data }
  if (parsed.identity && typeof parsed.identity === "object" && !Array.isArray(parsed.identity)) {
    parsed = parsed.identity as Record<string, unknown>;
    rawJson = JSON.stringify(parsed);
  } else if (parsed.keypair && typeof parsed.keypair === "object" && !Array.isArray(parsed.keypair)) {
    parsed = parsed.keypair as Record<string, unknown>;
    rawJson = JSON.stringify(parsed);
  } else if (parsed.account && typeof parsed.account === "object" && !Array.isArray(parsed.account)) {
    parsed = parsed.account as Record<string, unknown>;
    rawJson = JSON.stringify(parsed);
  } else if (parsed.vault && typeof parsed.vault === "object" && !Array.isArray(parsed.vault)) {
    parsed = parsed.vault as Record<string, unknown>;
    rawJson = JSON.stringify(parsed);
  }

  if (
    parsed.format === "awenet-net-portable-v1" ||
    parsed.neterBundle === true ||
    (parsed.bundleVersion && parsed.account)
  ) {
    return {
      kind: "netpack",
      aweId: typeof parsed.aweId === "string" ? parsed.aweId : undefined,
      encrypted: true,
      unwrappedJson: rawJson
    };
  }

  if (
    (parsed.format === "AWENET-NETSKL-V1" || parsed.cipher?.toString().includes("PBKDF2")) &&
    parsed.salt &&
    parsed.iv &&
    (parsed.payload || parsed.ciphertext)
  ) {
    return {
      kind: "netskl",
      aweId: typeof parsed.aweId === "string" ? parsed.aweId : undefined,
      algorithm: typeof parsed.algorithm === "string" ? parsed.algorithm : undefined,
      encrypted: true,
      unwrappedJson: rawJson
    };
  }

  if (parsed.format === "awenet-encrypted-identity-v1" && parsed.salt && parsed.iv && parsed.ciphertext) {
    return {
      kind: "vault",
      aweId: typeof parsed.aweId === "string" ? parsed.aweId : undefined,
      encrypted: true,
      unwrappedJson: rawJson
    };
  }

  if (parsed.salt && parsed.iv && (parsed.ciphertext || parsed.payload)) {
    return {
      kind: parsed.payload ? "netskl" : "vault",
      aweId: typeof parsed.aweId === "string" ? parsed.aweId : undefined,
      encrypted: true,
      unwrappedJson: rawJson
    };
  }

  const pubJwk = (parsed.publicKeyJwk || parsed.public_key_jwk || parsed.publicKey) as JsonWebKey | undefined;
  const privJwk = (parsed.privateKeyJwk || parsed.private_key_jwk || parsed.privateKey || parsed.secretKeyJwk) as JsonWebKey | undefined;
  if (pubJwk && privJwk) {
    return {
      kind: "plain",
      aweId: typeof parsed.aweId === "string" ? parsed.aweId : undefined,
      algorithm: typeof parsed.algorithm === "string" ? parsed.algorithm : (pubJwk.crv === "Ed25519" ? "Ed25519" : "ECDSA-P256"),
      encrypted: false,
      unwrappedJson: rawJson
    };
  }

  if (parsed.aweId && (parsed.publicKeyJwk || parsed.privateKeyJwk)) {
    return {
      kind: "plain",
      aweId: typeof parsed.aweId === "string" ? parsed.aweId : undefined,
      algorithm: typeof parsed.algorithm === "string" ? parsed.algorithm : undefined,
      encrypted: false,
      unwrappedJson: rawJson
    };
  }

  return { kind: "invalid", encrypted: false };
}

export async function parseNetsklKeyfile(fileContent: string, secretPassphrase: string): Promise<AweIdentity> {
  const info = inspectKeyfile(fileContent);
  if (info.kind === "invalid") {
    throw new Error("This file is not a valid AWENET .netskl, .netpack, or JSON keyfile.");
  }
  const contentToUse = info.unwrappedJson || fileContent.replace(/^\uFEFF/, "").trim();

  if (info.kind === "plain") {
    const raw = JSON.parse(contentToUse) as Record<string, unknown>;
    const pub = (raw.publicKeyJwk || raw.public_key_jwk || raw.publicKey) as JsonWebKey;
    const priv = (raw.privateKeyJwk || raw.private_key_jwk || raw.privateKey || raw.secretKeyJwk) as JsonWebKey;
    const canonical = JSON.stringify(sortJwkKeys(pub));
    const fullHash = await sha256Hex(canonical);
    const computedAweId = `awe_${fullHash.slice(0, 24)}`;
    const computedFingerprint = fullHash.slice(0, 16).match(/.{1,4}/g)?.join(":") ?? fullHash.slice(0, 16);

    return {
      aweId: typeof raw.aweId === "string" && raw.aweId ? raw.aweId : computedAweId,
      algorithm: (raw.algorithm as KeyAlgorithm) || (pub.crv === "Ed25519" ? "Ed25519" : "ECDSA-P256"),
      publicKeyJwk: pub,
      privateKeyJwk: priv,
      fingerprint: typeof raw.fingerprint === "string" && raw.fingerprint ? raw.fingerprint : computedFingerprint,
      alias: typeof raw.alias === "string" && raw.alias ? raw.alias : "NETER",
      bio: typeof raw.bio === "string" ? raw.bio : "",
      createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
      isFounderProfile: Boolean(raw.isFounderProfile),
      devices: []
    };
  }

  if (!secretPassphrase.trim()) {
    throw new Error("Enter the secret passphrase used to encrypt this keyfile.");
  }

  const parsed = JSON.parse(contentToUse) as {
    format?: string;
    salt?: string;
    iv?: string;
    payload?: string;
    ciphertext?: string;
  };

  try {
    const cipherPayload = parsed.payload || parsed.ciphertext;
    if (parsed.salt && parsed.iv && cipherPayload) {
      const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(enc.encode(secretPassphrase)), "PBKDF2", false, [
        "deriveKey"
      ]);
      const aesKey = await crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: toArrayBuffer(fromBase64(parsed.salt)), iterations: 150000, hash: "SHA-256" },
        baseKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"]
      );
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: toArrayBuffer(fromBase64(parsed.iv)) },
        aesKey,
        toArrayBuffer(fromBase64(cipherPayload))
      );
      return JSON.parse(dec.decode(plain)) as AweIdentity;
    }
    return await decryptVault(contentToUse, secretPassphrase);
  } catch {
    throw new Error("Wrong decryption secret for this keyfile. Double-check the passphrase and try again.");
  }
}

export function triggerFileDownload(content: string, filename: string, mime = "application/octet-stream") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

