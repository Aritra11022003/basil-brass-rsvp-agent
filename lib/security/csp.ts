// Content Security Policy and companion security headers, applied to every page and API response by proxy.ts.
//
// Why 'unsafe-inline' for scripts and styles: Next.js emits small inline bootstrap scripts, and a nonce-based policy requires every page to be
// rendered dynamically per request. This application uses cacheComponents and static pages (including frozen M1 pages), so a per-request nonce
// would change how every route is rendered. The policy below still blocks the larger classes of attack: other origins for scripts, frames,
// objects, forms and network connections, base-tag injection, and framing by other sites. 'unsafe-inline' means a successful HTML injection could
// still run an inline script, so output escaping (React) remains the primary XSS control. A nonce policy is a documented follow-up.

export function buildCsp(isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ];
  return directives.join("; ");
}

export function securityHeaders(isDev: boolean): Record<string, string> {
  return {
    "Content-Security-Policy": buildCsp(isDev),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  };
}
