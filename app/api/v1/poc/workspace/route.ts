import { NextResponse, type NextRequest } from "next/server";
import {
  DatabaseUnavailableError,
  ProvisioningBusyError,
  getSql,
  provisionWorkspace,
  resolveWorkspace,
  summarizeWorkspace,
} from "@/lib/database";
import { fail, newRequestId, ok } from "@/lib/errors/envelope";
import { isSameOriginRequest } from "@/lib/security/origin-check";
import { isPocEnabled } from "@/lib/security/poc-flag";
import {
  WORKSPACE_COOKIE,
  generateToken,
  hasWorkspaceCookie,
  hashToken,
  readTokenFromCookieHeader,
  workspaceCookieOptions,
  workspaceRef,
} from "@/lib/security/workspace-token";

/**
 * PROOF-OF-CONCEPT ONLY. Disabled unless POC_ROUTES_ENABLED=true. No CRUD, no listing, no auth.
 * POST provisions (or resumes) a capability-token workspace. GET returns PII-free counts.
 */

function json(body: unknown, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

function disabled(requestId: string) {
  return json(fail("NOT_FOUND", "Not found.", requestId), 404);
}

function errorResponse(error: unknown, requestId: string) {
  if (error instanceof ProvisioningBusyError) {
    return json(fail("PROVISIONING_BUSY", "Provisioning is busy, retry shortly.", requestId), 503, {
      "retry-after": "2",
    });
  }
  if (error instanceof DatabaseUnavailableError) {
    return json(fail("DB_UNAVAILABLE", "The database is currently unavailable.", requestId), 503);
  }
  return json(fail("INTERNAL_ERROR", "Unexpected error.", requestId), 500);
}

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!isPocEnabled()) return disabled(requestId);
  if (!isSameOriginRequest(request.headers)) {
    return json(fail("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.", requestId), 403);
  }
  try {
    const sql = getSql();
    const existing = readTokenFromCookieHeader(request.headers.get("cookie"));
    if (existing) {
      const ctx = await resolveWorkspace(sql, hashToken(existing));
      if (ctx) {
        return json(
          ok({
            status: "EXISTING",
            mode: "workspace",
            workspace_ref: workspaceRef(ctx.workspaceId),
          }),
          200,
        );
      }
    }
    const token = generateToken();
    const result = await provisionWorkspace(sql, hashToken(token));
    if (result.status === "RATE_LIMITED") {
      return json(
        fail("RATE_LIMITED", "Too many workspaces were created recently.", requestId),
        429,
        { "retry-after": "60" },
      );
    }
    if (result.status === "AT_CAPACITY" || result.status === "NO_TEMPLATE" || !result.context) {
      return json(ok({ status: result.status, mode: "template-read-only" }), 200);
    }
    const response = json(
      ok({
        status: result.status,
        mode: "workspace",
        workspace_ref: workspaceRef(result.context.workspaceId),
      }),
      201,
    );
    response.cookies.set(
      WORKSPACE_COOKIE,
      token,
      workspaceCookieOptions(process.env.NODE_ENV === "production"),
    );
    return response;
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function GET(request: NextRequest) {
  const requestId = newRequestId();
  if (!isPocEnabled()) return disabled(requestId);
  try {
    const token = readTokenFromCookieHeader(request.headers.get("cookie"));
    const noWorkspace = () => {
      const response = json(
        fail("NO_WORKSPACE", "No valid workspace for this browser.", requestId),
        401,
      );
      if (hasWorkspaceCookie(request.headers.get("cookie")))
        response.cookies.delete(WORKSPACE_COOKIE);
      return response;
    };
    if (!token) return noWorkspace();
    const sql = getSql();
    const ctx = await resolveWorkspace(sql, hashToken(token));
    if (!ctx) return noWorkspace();
    const counts = await summarizeWorkspace(sql, ctx);
    return json(
      ok({ mode: "workspace", workspace_ref: workspaceRef(ctx.workspaceId), ...counts }),
      200,
    );
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
