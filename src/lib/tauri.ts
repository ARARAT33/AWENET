import { invoke, isTauri } from "@tauri-apps/api/core";

export type IdentityStatus = {
  initialized: boolean;
  public_key: string | null;
  secret_storage: string;
  error: string | null;
};

export type StorageStatus = {
  ready: boolean;
  engine: string;
  error: string | null;
};

export type CoreStatus = {
  name: string;
  version: string;
  runtime: string;
  modules: Record<string, string>;
  identity: IdentityStatus;
  storage: StorageStatus;
};

export type IdentityProof = {
  public_key: string;
  signature: string;
};

export function isDesktop(): boolean {
  return isTauri();
}

function requireDesktop(): void {
  if (!isTauri()) {
    throw new Error("This operation requires the AWENET desktop app");
  }
}

export async function getCoreStatus(): Promise<CoreStatus> {
  if (!isTauri()) {
    return {
      name: "AWENET",
      version: "0.1.0",
      runtime: "Browser preview",
      modules: {
        identity: "unavailable",
        network: "not connected",
        storage: "unavailable",
      },
      identity: {
        initialized: false,
        public_key: null,
        secret_storage: "unavailable",
        error: "Desktop identity storage is unavailable in browser preview",
      },
      storage: {
        ready: false,
        engine: "SQLite",
        error: "Desktop storage is unavailable in browser preview",
      },
    };
  }
  return invoke<CoreStatus>("get_core_status");
}

export async function initializeIdentity(): Promise<IdentityStatus> {
  requireDesktop();
  return invoke<IdentityStatus>("initialize_identity");
}

export async function signIdentityChallenge(message: string): Promise<IdentityProof> {
  requireDesktop();
  return invoke<IdentityProof>("sign_identity_challenge", { message });
}

export async function verifyIdentityProof(
  publicKey: string,
  message: string,
  signature: string,
): Promise<boolean> {
  requireDesktop();
  return invoke<boolean>("verify_identity_proof", {
    publicKey,
    message,
    signature,
  });
}

export async function getSetting(key: string): Promise<string | null> {
  requireDesktop();
  return invoke<string | null>("get_setting", { key });
}

export async function setSetting(key: string, value: string): Promise<void> {
  requireDesktop();
  return invoke<void>("set_setting", { key, value });
}

export async function removeSetting(key: string): Promise<void> {
  requireDesktop();
  return invoke<void>("remove_setting", { key });
}
