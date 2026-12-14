/**
 * Who sent an admin request, as the audit log records it. The first
 * `x-forwarded-for` hop is the client on Vercel and behind any proxy that
 * appends; a missing header records null rather than a guess.
 */
export type RequestMeta = { ipAddress: string | null; userAgent: string | null };

export function requestMetaFrom(headers: Headers): RequestMeta {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || null;
  const userAgent = headers.get("user-agent")?.trim() || null;
  return { ipAddress: ip ? ip.slice(0, 64) : null, userAgent: userAgent ? userAgent.slice(0, 300) : null };
}
