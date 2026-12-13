"use client";

/** Writes from the LifestyleOS core screens: JSON in, JSON out, errors as ApiQueryError like every read. */
import { ApiQueryError } from "@/lib/api-query";

export async function sendJson<T>(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown): Promise<T | null> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiQueryError("A network error stopped this change. Check your connection and try again.", 0, "NETWORK_ERROR");
  }
  if (response.status === 204) return null;
  let data: unknown = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
    const fields = record.fields && typeof record.fields === "object" ? record.fields as Record<string, string[]> : undefined;
    throw new ApiQueryError(typeof record.error === "string" ? record.error : "This change could not be saved.", response.status, typeof record.code === "string" ? record.code : undefined, fields);
  }
  return data as T;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
