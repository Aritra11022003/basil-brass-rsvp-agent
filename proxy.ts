import { NextResponse } from "next/server";
import { securityHeaders } from "@/lib/security/csp";

// Adds the Content Security Policy and companion headers to every response. See lib/security/csp.ts for the policy and its trade-offs.
export function proxy() {
  const res = NextResponse.next();
  const headers = securityHeaders(process.env.NODE_ENV !== "production");
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
