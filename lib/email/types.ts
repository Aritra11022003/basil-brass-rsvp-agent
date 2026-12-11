// Email delivery contracts. Pure data and interfaces: nothing here sends anything.

import type { MessageKind } from "@/lib/rsvp/types";

export interface EmailRequest {
  to: string;
  from: string;
  subject: string;
  /** Plain text, the source of truth. The Gmail provider also derives an escaped, branded HTML twin from it (lib/email/html.ts). */
  body: string;
  /** Stable per message. Sent to the provider so a retry or a crash cannot produce a second email. */
  idempotencyKey: string;
  kind: MessageKind;
  /** Where a human's reply should go, when it is not the sending address. Set only on guest-directed mail. */
  replyTo?: string;
  /** Extra message headers, for example Auto-Submitted. */
  headers?: Record<string, string>;
}

export type SendResult =
  | { ok: true; status: "sent" | "simulated"; providerMessageId: string }
  | { ok: false; retryable: boolean; code: string; message: string };

export interface EmailProvider {
  readonly name: "simulated" | "resend" | "gmail";
  /** True only when a send can reach a real mailbox. */
  readonly live: boolean;
  send(request: EmailRequest): Promise<SendResult>;
}

export type DeliveryState = "queued" | "sending" | "sent" | "simulated" | "failed" | "suppressed";

export interface DeliveryRecord {
  /** `${eventId}:${messageId}`: the idempotency key. One record per outbound message, ever. */
  key: string;
  eventId: string;
  messageId: number;
  guestId: string | null;
  kind: MessageKind;
  to: string;
  subject: string;
  body: string;
  state: DeliveryState;
  attempts: number;
  /** When the next attempt is due (queued) or when a claim expires (sending). */
  dueAt: number;
  lastError?: string;
  providerMessageId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DeliveryStore {
  /** Inserts only if the key is new. Returns true when inserted. */
  insertIfAbsent(record: DeliveryRecord): Promise<boolean>;
  /** Optional bulk form of insertIfAbsent (one round trip). Returns how many records were new. */
  insertManyIfAbsent?(records: DeliveryRecord[]): Promise<number>;
  get(key: string): Promise<DeliveryRecord | null>;
  /**
   * Writes a record. A durable store may apply the write conditionally (a stale claim or an already-finished record) and then returns false;
   * a store that always applies it returns nothing or true.
   */
  put(record: DeliveryRecord): Promise<boolean | void>;
  /** Records that are queued and due, or sending with an expired claim. Oldest first. */
  listDue(now: number, limit: number): Promise<DeliveryRecord[]>;
  list(eventId: string): Promise<DeliveryRecord[]>;
}
