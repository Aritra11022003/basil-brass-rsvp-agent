// Request-size enforcement that does not depend on trusting a missing header. A body sent with chunked transfer encoding (no
// Content-Length) could otherwise be read to the end with no limit, so such requests are refused.

export interface LimitFailure {
  status: 411 | 413;
  code: "LENGTH_REQUIRED" | "PAYLOAD_TOO_LARGE";
  message: string;
}

export function checkBodyLength(
  headers: { get(name: string): string | null },
  maxBytes: number,
): LimitFailure | null {
  const raw = headers.get("content-length");
  if (raw === null || !/^\d+$/.test(raw.trim()))
    return {
      status: 411,
      code: "LENGTH_REQUIRED",
      message: "The request must declare its size (Content-Length).",
    };
  if (Number(raw) > maxBytes)
    return { status: 413, code: "PAYLOAD_TOO_LARGE", message: "The request body is too large." };
  return null;
}
