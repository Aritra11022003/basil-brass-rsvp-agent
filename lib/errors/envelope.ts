import { randomBytes } from "node:crypto";

/** Consistent response envelope for /api/v1 (governing brief section 20). */
export interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface ApiFailure {
  success: false;
  error: { code: string; message: string; details: unknown; request_id: string };
}

export function newRequestId(): string {
  return `req_${randomBytes(8).toString("hex")}`;
}

export function ok<T>(data: T): ApiSuccess<T> {
  return { success: true, data };
}

export function fail(
  code: string,
  message: string,
  requestId: string,
  details: unknown = null,
): ApiFailure {
  return { success: false, error: { code, message, details, request_id: requestId } };
}
