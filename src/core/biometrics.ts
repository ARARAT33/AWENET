/**
 * Real WebAuthn Platform Biometric (Fingerprint / Touch ID / Face ID / Windows Hello)
 * & Security Key helper that works completely locally with zero server dependency.
 */

import type { LocalPasskeyRecord } from "./localAccountVault";

function base64UrlEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
  const binary = atob(padded);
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

export interface BiometricCapabilities {
  webauthnSupported: boolean;
  platformAuthenticatorAvailable: boolean;
}

export async function detectBiometricCapabilities(): Promise<BiometricCapabilities> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) {
    return { webauthnSupported: false, platformAuthenticatorAvailable: false };
  }
  let platformAuthenticatorAvailable = false;
  try {
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
      platformAuthenticatorAvailable =
        await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
  } catch {
    platformAuthenticatorAvailable = false;
  }
  return {
    webauthnSupported:
      typeof navigator.credentials?.create === "function" &&
      typeof navigator.credentials?.get === "function",
    platformAuthenticatorAvailable
  };
}

export async function enrollBiometricPasskey(params: {
  aweId: string;
  alias: string;
  label?: string;
  preferPlatform?: boolean;
}): Promise<LocalPasskeyRecord> {
  if (typeof window === "undefined" || !window.PublicKeyCredential || !navigator.credentials?.create) {
    throw new Error("Biometric / WebAuthn Passkeys are not supported in this browser or context.");
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = new TextEncoder().encode(params.aweId);
  const baseSelection: AuthenticatorSelectionCriteria = {
    residentKey: "preferred",
    userVerification: "required"
  };
  if (params.preferPlatform !== false) {
    baseSelection.authenticatorAttachment = "platform";
  }

  let cred: PublicKeyCredential | null = null;
  let attachment: LocalPasskeyRecord["authenticatorAttachment"] = "platform";

  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: toArrayBuffer(challenge),
        rp: { name: "AWENET" },
        user: {
          id: toArrayBuffer(userId),
          name: `${params.alias} (${params.aweId.slice(0, 12)})`,
          displayName: params.alias
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 }
        ],
        authenticatorSelection: baseSelection,
        timeout: 60_000
      }
    })) as PublicKeyCredential | null;
  } catch (err) {
    // Fallback without forcing platform attachment (allows roaming security keys / browser virtual authenticators)
    if (params.preferPlatform !== false && err instanceof DOMException && err.name !== "NotAllowedError") {
      attachment = "unknown";
      cred = (await navigator.credentials.create({
        publicKey: {
          challenge: toArrayBuffer(challenge),
          rp: { name: "AWENET" },
          user: {
            id: toArrayBuffer(userId),
            name: `${params.alias} (${params.aweId.slice(0, 12)})`,
            displayName: params.alias
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 }
          ],
          authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
          timeout: 60_000
        }
      })) as PublicKeyCredential | null;
    } else {
      throw err;
    }
  }

  if (!cred) {
    throw new Error("Fingerprint / Passkey registration was cancelled.");
  }

  const response = cred.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === "function" ? response.getTransports() : [];
  const rawAttachment = (cred as PublicKeyCredential & { authenticatorAttachment?: string | null })
    .authenticatorAttachment;
  const resolvedAttachment: LocalPasskeyRecord["authenticatorAttachment"] =
    rawAttachment === "platform"
      ? "platform"
      : rawAttachment === "cross-platform"
        ? "cross-platform"
        : attachment;

  return {
    id: `pk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    credentialId: base64UrlEncode(cred.rawId),
    label: params.label?.trim() || (resolvedAttachment === "platform" ? "Device Fingerprint / Biometric" : "Passkey"),
    transports,
    authenticatorAttachment: resolvedAttachment,
    createdAt: Date.now(),
    lastUsedAt: null
  };
}

export async function verifyBiometricPasskey(
  allowedCredentialIds: string[] = []
): Promise<{ credentialId: string; userHandleAweId: string | null }> {
  if (typeof window === "undefined" || !window.PublicKeyCredential || !navigator.credentials?.get) {
    throw new Error("Fingerprint / WebAuthn unlock is not supported in this browser or context.");
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const allowCredentials: PublicKeyCredentialDescriptor[] | undefined =
    allowedCredentialIds.length > 0
      ? allowedCredentialIds.map(id => ({
          type: "public-key",
          id: toArrayBuffer(base64UrlDecode(id))
        }))
      : undefined;

  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: toArrayBuffer(challenge),
      ...(allowCredentials ? { allowCredentials } : {}),
      userVerification: "preferred",
      timeout: 60_000
    }
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error("Fingerprint / Passkey verification was cancelled.");
  }

  const resp = assertion.response as AuthenticatorAssertionResponse;
  let userHandleAweId: string | null = null;
  if (resp.userHandle && resp.userHandle.byteLength > 0) {
    try {
      const decoded = new TextDecoder().decode(resp.userHandle).trim();
      if (decoded.startsWith("awe_")) userHandleAweId = decoded;
    } catch {
      userHandleAweId = null;
    }
  }

  return {
    credentialId: base64UrlEncode(assertion.rawId),
    userHandleAweId
  };
}
