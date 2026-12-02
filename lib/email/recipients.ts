// Recipient safety for live sending. Pure functions, no I/O.

import type { EmailProvider, EmailRequest, SendResult } from "./types";

/** Domains reserved for documentation and testing (RFC 2606 / 6761), plus obvious placeholders. A live send to one of them is always a mistake. */
const RESERVED_DOMAINS = new Set([
  "example.com",
  "example.net",
  "example.org",
  "example.edu",
  "localhost",
  "invalid",
  "test",
  "local",
  "localdomain",
  "domain.com",
  "email.com",
  "test.com",
  "mailinator.com",
]);
const RESERVED_SUFFIXES = [
  ".example",
  ".invalid",
  ".test",
  ".localhost",
  ".local",
  ".example.com",
  ".example.net",
  ".example.org",
];
const SIMPLE_ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

/** Extracts the bare address from `Name <a@b.c>` or `a@b.c`. Returns null when it is not a plausible address. */
export function bareAddress(value: string): string | null {
  const v = value.trim();
  const m = /<([^<>]+)>\s*$/.exec(v);
  const addr = (m ? m[1] : v).trim();
  return SIMPLE_ADDRESS.test(addr) && addr.length <= 254 ? addr.toLowerCase() : null;
}

export function isReservedAddress(address: string): boolean {
  const bare = bareAddress(address);
  if (!bare) return true;
  const domain = bare.slice(bare.lastIndexOf("@") + 1);
  return RESERVED_DOMAINS.has(domain) || RESERVED_SUFFIXES.some((s) => domain.endsWith(s));
}

/** Refuses fabricated or placeholder recipients before any request is made. */
export class ReservedRecipientGuard implements EmailProvider {
  readonly name: EmailProvider["name"];
  readonly live: boolean;
  constructor(private readonly inner: EmailProvider) {
    this.name = inner.name;
    this.live = inner.live;
  }
  async send(request: EmailRequest): Promise<SendResult> {
    if (isReservedAddress(request.to))
      return {
        ok: false,
        retryable: false,
        code: "RESERVED_RECIPIENT",
        message: "The recipient is a placeholder or reserved address and was not contacted.",
      };
    return this.inner.send(request);
  }
}
