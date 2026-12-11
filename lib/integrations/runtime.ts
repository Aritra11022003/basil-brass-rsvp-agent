import "server-only";
import { Resend } from "resend";
import nodemailer from "nodemailer";
import { createClient } from "@supabase/supabase-js";
import { DatabaseUnavailableError } from "@/lib/database/errors";
import { InMemoryDeliveryStore } from "@/lib/email/outbox";
import { bareAddress, isReservedAddress } from "@/lib/email/recipients";
import { createEmailService } from "@/lib/email/service";
import type { DeliveryStore } from "@/lib/email/types";
import { interpretMessage } from "@/lib/rsvp/gemini";
import { InMemoryLiveEventStore, type LiveEventStore } from "./event-store";
import { InMemoryLiveOpsStore, type LiveOpsStore } from "./ops-store";
import {
  SupabaseDeliveryStore,
  SupabaseLiveEventStore,
  SupabaseLiveOpsStore,
  type SupabaseRpc,
} from "./supabase-store";
import type { LiveDeps } from "./live-service";

// Wires the live service to the environment. This is the ONLY place that reads process.env for the integration, and the only place that
// constructs the Resend client. Nothing is sent unless EMAIL_SEND_MODE=live and every other live condition holds (see lib/email/service.ts).

interface Stores {
  events: LiveEventStore;
  deliveries: DeliveryStore;
  ops: LiveOpsStore;
}

const SUPABASE_URL = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/;

/** The names of the two variables that select and reach the durable store. Other code refers to them through this, so this module stays the only one that names the key. */
export const LIVE_STORE_ENV = { url: "SUPABASE_URL", key: "SUPABASE_SERVICE_ROLE_KEY" } as const;

type ClientFactory = (url: string, key: string) => SupabaseRpc;
const defaultClientFactory: ClientFactory = (url, key) =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) as unknown as SupabaseRpc;
let clientFactory: ClientFactory = defaultClientFactory;
/** Test seam: replaces how the store's client is built (so a test never constructs the real one). Pass null to restore. */
export function setLiveClientFactory(factory: ClientFactory | null) {
  clientFactory = factory ?? defaultClientFactory;
}

/** What is configured for the durable store, as booleans. Never returns the key. */
export function describeLiveStore(env: NodeJS.ProcessEnv = process.env) {
  return {
    selected: env.LIVE_STORE === "supabase",
    urlOk: SUPABASE_URL.test((env[LIVE_STORE_ENV.url] ?? "").trim()),
    keyPresent: (env[LIVE_STORE_ENV.key]?.trim().length ?? 0) >= 20,
  };
}

/**
 * Which stores hold live events.
 *  - LIVE_STORE=supabase: Supabase PostgreSQL through the functions in db/live/*.sql, using SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (server
 *    only). If either is missing or malformed the calls FAIL with 503; they never fall back to memory, because a silent fallback would lose events.
 *  - anything else: in-memory. NOT DURABLE: it lives only inside one server instance, so it is for tests and local runs.
 * `makeClient` is injectable so tests never construct the real client.
 */
export function liveStores(
  env: NodeJS.ProcessEnv = process.env,
  makeClient: ClientFactory = (url, key) => clientFactory(url, key),
): Stores {
  if (env.LIVE_STORE === "supabase") {
    const url = env.SUPABASE_URL?.trim() ?? "";
    const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
    if (!SUPABASE_URL.test(url) || key.length < 20)
      throw new DatabaseUnavailableError("live store not configured");
    const db = makeClient(url, key);
    return {
      events: new SupabaseLiveEventStore(db),
      deliveries: new SupabaseDeliveryStore(db),
      ops: new SupabaseLiveOpsStore(db),
    };
  }
  const g = globalThis as { __bbLiveStores?: Stores };
  g.__bbLiveStores ??= {
    events: new InMemoryLiveEventStore(),
    deliveries: new InMemoryDeliveryStore(),
    ops: new InMemoryLiveOpsStore(),
  };
  return g.__bbLiveStores;
}

/** The dedicated monitored reply address, if one is configured and is a real-looking address. A placeholder or malformed value is ignored (the readiness report flags it). */
export function validReplyTo(value: string | undefined): string | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  const addr = bareAddress(v);
  return addr && !isReservedAddress(addr) ? v : undefined;
}

export function buildLiveDeps(env: NodeJS.ProcessEnv = process.env): LiveDeps {
  const stores = liveStores(env);
  return {
    ...stores,
    email: createEmailService(
      {
        EMAIL_SEND_MODE: env.EMAIL_SEND_MODE,
        RESEND_API_KEY: env.RESEND_API_KEY,
        RESEND_FROM_EMAIL: env.RESEND_FROM_EMAIL,
        EMAIL_FROM: env.EMAIL_FROM,
        EMAIL_ALLOWLIST: env.EMAIL_ALLOWLIST,
        EMAIL_PROVIDER: env.EMAIL_PROVIDER,
        GMAIL_USER: env.GMAIL_USER,
        GMAIL_APP_PASSWORD: env.GMAIL_APP_PASSWORD,
        INBOUND_RSVP_SECRET: env.INBOUND_RSVP_SECRET,
        PUBLIC_BASE_URL: env.PUBLIC_BASE_URL,
        VERCEL_PROJECT_PRODUCTION_URL: env.VERCEL_PROJECT_PRODUCTION_URL,
      },
      (key) => new Resend(key),
      (user, pass) =>
        nodemailer.createTransport({
          host: "smtp.gmail.com",
          port: 465,
          secure: true,
          auth: { user, pass },
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        }),
    ),
    interpret: (m) =>
      interpretMessage(m, {
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL ?? "gemini-2.5-flash",
      }),
    now: () => Date.now(),
    replyTo: validReplyTo(env.REPLY_TO_EMAIL),
    acknowledge: env.SEND_ACKNOWLEDGEMENTS !== "false",
    acceptAutoGenerated: env.INBOUND_ACCEPT_AUTO_GENERATED === "true",
  };
}
