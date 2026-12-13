function privateHeaders(init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Vary", "Cookie, Authorization");
  return headers;
}

export function privateJson(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, { ...init, headers: privateHeaders(init) });
}

/** A private response with no body (a 204, or a replayed write whose body was not stored), with the same headers. */
export function privateEmpty(init?: ResponseInit): Response {
  return new Response(null, { ...init, headers: privateHeaders(init) });
}
