/** The browser's JSON request: the server's own error message and code, or a connection message. Client-safe. */
type ApiError = { error?: string; code?: string };
export type JsonResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string; code?: string };

export async function requestJson<T>(path: string, init?: RequestInit): Promise<JsonResult<T>> {
  try {
    const response = await fetch(path, { cache: "no-store", ...init, headers: { accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
    const body = await response.json().catch(() => null) as (T & ApiError) | null;
    if (!response.ok) return { ok: false, status: response.status, error: body?.error ?? "Something went wrong. Please try again.", code: body?.code };
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, status: 0, error: "We couldn’t reach MichaelOS. Check your connection and try again." };
  }
}
