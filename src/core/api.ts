export class ApiError extends Error {
  public status: number;
  public code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SESSION_STORAGE_KEY = "awenet.session.token";

let inMemoryToken: string | null = null;
try {
  inMemoryToken = typeof window !== "undefined" ? window.localStorage.getItem(SESSION_STORAGE_KEY) : null;
} catch {
  inMemoryToken = null;
}

export function setSessionToken(token: string | null) {
  inMemoryToken = token;
  try {
    if (typeof window !== "undefined") {
      if (token) window.localStorage.setItem(SESSION_STORAGE_KEY, token);
      else window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getSessionToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T = unknown>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (inMemoryToken) headers.Authorization = `Bearer ${inMemoryToken}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error || "request_failed"),
      String(data.message || `Request failed (${res.status})`)
    );
  }
  return data as T;
}

export async function downloadProtectedFile(fileId: string, fileName: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) headers.Authorization = `Bearer ${inMemoryToken}`;
  const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/download`, { headers });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
