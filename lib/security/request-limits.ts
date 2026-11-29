// Bounded request-body reading. The limit is enforced on the bytes actually received, not on trust in a header: a declared
// Content-Length above the limit is refused without reading anything, and a body with no (or a lying) Content-Length, for example
// one sent with chunked transfer encoding, is read through a counting reader that stops and cancels the stream the moment the limit
// is exceeded. Requests without Content-Length are therefore accepted when they are small, which keeps streaming clients working.

export type LimitCode = "INVALID_LENGTH" | "PAYLOAD_TOO_LARGE";

export interface LimitFailure {
  status: 400 | 413;
  code: LimitCode;
  message: string;
}

const TOO_LARGE: LimitFailure = {
  status: 413,
  code: "PAYLOAD_TOO_LARGE",
  message: "The request body is too large.",
};

/** Checks a declared Content-Length only. A missing header is allowed (the stream is bounded by readBoundedBody). */
export function checkBodyLength(
  headers: { get(name: string): string | null },
  maxBytes: number,
): LimitFailure | null {
  const raw = headers.get("content-length");
  if (raw === null) return null;
  if (!/^\d{1,15}$/.test(raw.trim()))
    return {
      status: 400,
      code: "INVALID_LENGTH",
      message: "The Content-Length header is not valid.",
    };
  return Number(raw) > maxBytes ? TOO_LARGE : null;
}

export type BoundedBody = { ok: true; bytes: Uint8Array } | ({ ok: false } & LimitFailure);

/** Reads at most maxBytes of the request body. Never buffers more than maxBytes plus one chunk. */
export async function readBoundedBody(
  request: {
    headers: { get(name: string): string | null };
    body: ReadableStream<Uint8Array> | null;
  },
  maxBytes: number,
): Promise<BoundedBody> {
  const declared = checkBodyLength(request.headers, maxBytes);
  if (declared) return { ok: false, ...declared };
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, ...TOO_LARGE };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_LENGTH",
      message: "The request body could not be read.",
    };
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return { ok: true, bytes };
}

/** Parses a bounded multipart body that was already read into memory. */
export function formDataFromBytes(contentType: string, bytes: Uint8Array): Promise<FormData> {
  return new Response(bytes as unknown as BodyInit, {
    headers: { "content-type": contentType },
  }).formData();
}
