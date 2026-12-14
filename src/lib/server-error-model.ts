/**
 * What the console keeps of a server error: the error's name and where it
 * happened. The message is never kept — it can quote what a user typed or a
 * value a query was given — and neither is the URL. Pure.
 */
const FRAME = /^\s*at (?:(?:async )?([\w$.<>[\] ]{1,80}) \()?(?:file:\/\/|webpack-internal:\/\/\/|turbopack:\/\/\/)?([^()\s]{1,400}):(\d{1,7}):\d{1,7}\)?$/;

/** Up to `limit` frames as "function file:line", the path shortened to the part inside the project. */
export function safeFrames(stack: string | undefined, limit = 6) {
  if (!stack) return [];
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    const match = FRAME.exec(line);
    if (!match) continue;
    const path = match[2]!.split("?")[0]!;
    const short = /(?:^|\/)(src\/.*|node_modules\/.*|\.next\/.*)$/.exec(path)?.[1] ?? path.split("/").slice(-2).join("/");
    frames.push(`${match[1]?.trim() ? `${match[1].trim()} ` : ""}${short.slice(-160)}:${match[3]}`);
    if (frames.length >= limit) break;
  }
  return frames;
}

/** Next.js signals redirects, not-found and prerender bail-outs by throwing; those are not failures. */
export function isExpectedDigest(digest: string | null) {
  return Boolean(digest && /^(NEXT_|DYNAMIC_SERVER_USAGE|HANGING_PROMISE|BAILOUT_)/.test(digest));
}

export function serverErrorRecord(error: unknown, request: { method?: string }, context: { routePath?: string; routeType?: string }) {
  const digest = error && typeof error === "object" && "digest" in error && typeof error.digest === "string" ? error.digest.slice(0, 64) : null;
  if (isExpectedDigest(digest)) return null;
  const name = error instanceof Error && /^[\w$.]{1,80}$/.test(error.name) ? error.name : "Error";
  return {
    route: (context.routePath ?? "unknown").slice(0, 200),
    method: (request.method ?? "GET").slice(0, 10),
    kind: (context.routeType ?? "render").slice(0, 20),
    errorName: name, digest,
    frames: safeFrames(error instanceof Error ? error.stack : undefined),
  };
}
