interface HeaderReader {
  get(name: string): string | null;
}

/**
 * Same-origin check for state-changing Route Handlers. Server Actions get a built-in Origin check;
 * Route Handlers do not. A request passes only if the browser says it is same-origin
 * (Sec-Fetch-Site) or its Origin host equals the request host. Requests carrying neither header
 * (non-browser clients) are rejected: this endpoint is not a public API.
 */
export function isSameOriginRequest(headers: HeaderReader): boolean {
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite !== null) return fetchSite === "same-origin";
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
