// Sending and storage readiness: a report of what is configured and what is not, with NO secret in it and NO email sent. It exists so an operator can
// see, before switching live sending on, exactly what is still missing. DNS checks run only when asked (they query public DNS, never a mail server).

import { bareAddress, isReservedAddress } from "@/lib/email/recipients";

export type CheckStatus = "pass" | "fail" | "warn" | "unknown" | "not_built";
export interface Check {
  id: string;
  area: "resend" | "secrets" | "storage" | "dns" | "delivery";
  status: CheckStatus;
  detail: string;
}

/** Resolves TXT records for a name. Returns the joined text of each record, or throws with a DNS-style code (ENOTFOUND, ENODATA, ...). */
export type TxtResolver = (name: string) => Promise<string[]>;

export interface ReadinessEnv {
  EMAIL_SEND_MODE?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  EMAIL_FROM?: string;
  EMAIL_ALLOWLIST?: string;
  RESEND_WEBHOOK_SECRET?: string;
  REPLY_TO_EMAIL?: string;
  INBOUND_RSVP_SECRET?: string;
  LIVE_ADMIN_SECRET?: string;
  LIVE_VIEW_SECRET?: string;
  TICK_ONLY_SECRET?: string;
  EMAIL_PROVIDER?: string;
  EMAIL_INBOUND?: string;
  GMAIL_USER?: string;
  GMAIL_APP_PASSWORD?: string;
}

const secretOk = (v: string | undefined) => !!v && v.length >= 24;

export function senderDomain(env: ReadinessEnv): string | null {
  const addr = bareAddress((env.RESEND_FROM_EMAIL ?? env.EMAIL_FROM ?? "").trim());
  return addr ? addr.slice(addr.lastIndexOf("@") + 1) : null;
}

/** What is configured for the durable store (booleans only). Supplied by the server-only runtime module. */
export interface StoreStatus {
  selected: boolean;
  urlOk: boolean;
  keyPresent: boolean;
}

export function configChecks(env: ReadinessEnv, store: StoreStatus): Check[] {
  const c: Check[] = [];
  const add = (id: string, area: Check["area"], status: CheckStatus, detail: string) =>
    c.push({ id, area, status, detail });

  const gmail = env.EMAIL_PROVIDER?.trim().toLowerCase() === "gmail";
  if (gmail) {
    const user = (env.GMAIL_USER ?? "").trim();
    const userAddr = user ? bareAddress(user) : null;
    add(
      "gmail.user",
      "resend",
      !user ? "fail" : !userAddr || isReservedAddress(userAddr) ? "fail" : "pass",
      !user
        ? "GMAIL_USER is not set"
        : !userAddr || isReservedAddress(userAddr)
          ? "GMAIL_USER is not a valid, real address"
          : `mail is sent from, and replies are read in, ${userAddr.slice(userAddr.lastIndexOf("@"))} (the address is never shown)`,
    );
    const pass = (env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
    add(
      "gmail.app_password",
      "resend",
      /^[a-z]{16}$/i.test(pass) ? "pass" : "fail",
      !pass
        ? "GMAIL_APP_PASSWORD is not set"
        : /^[a-z]{16}$/i.test(pass)
          ? "set, and shaped like a Google App Password (the value is never shown)"
          : "set, but a Google App Password is 16 letters (create one under Google Account > Security > App passwords)",
    );
    add(
      "gmail.inbound",
      "delivery",
      env.EMAIL_INBOUND?.trim().toLowerCase() === "gmail" ? "pass" : "warn",
      env.EMAIL_INBOUND?.trim().toLowerCase() === "gmail"
        ? "each scheduler beat reads unread replies from the mailbox (IMAP must be enabled in Gmail settings)"
        : "EMAIL_INBOUND is not 'gmail': replies are not read from the mailbox (the automation must post them to inbound-rsvp)",
    );
  } else {
    const key = env.RESEND_API_KEY?.trim() ?? "";
    add(
      "resend.api_key",
      "resend",
      !key ? "fail" : /^re_[A-Za-z0-9_\-]{8,}$/.test(key) ? "pass" : "fail",
      !key
        ? "RESEND_API_KEY is not set"
        : /^re_[A-Za-z0-9_\-]{8,}$/.test(key)
          ? "set, and shaped like a Resend key (the value is never shown)"
          : "set, but it does not look like a Resend key (it should start with re_)",
    );

    const from = (env.RESEND_FROM_EMAIL ?? env.EMAIL_FROM ?? "").trim();
    const addr = from ? bareAddress(from) : null;
    add(
      "resend.sender",
      "resend",
      !from ? "fail" : !addr ? "fail" : isReservedAddress(addr) ? "fail" : "pass",
      !from
        ? "RESEND_FROM_EMAIL is not set"
        : !addr
          ? "RESEND_FROM_EMAIL is not a valid address"
          : isReservedAddress(addr)
            ? "the sender is a placeholder or reserved address"
            : `sender domain ${addr.slice(addr.lastIndexOf("@") + 1)}`,
    );
  }

  const allow = (env.EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  add(
    "resend.allowlist",
    "resend",
    allow.length === 0 ? "fail" : allow.includes("*") ? "warn" : "pass",
    allow.length === 0
      ? "EMAIL_ALLOWLIST is empty, so live sending stays off"
      : allow.includes("*")
        ? "every non-placeholder recipient is allowed (correct for production, wrong for a first test)"
        : `${allow.length} allow-listed recipient(s): real email can reach only them`,
  );

  add(
    "resend.mode",
    "resend",
    env.EMAIL_SEND_MODE === "live" ? "pass" : "warn",
    env.EMAIL_SEND_MODE === "live"
      ? "EMAIL_SEND_MODE=live: sending is switched on"
      : "EMAIL_SEND_MODE is not 'live': everything is simulated (the safe default)",
  );

  add(
    "resend.idempotency",
    "delivery",
    "pass",
    "every message carries the stable key `<event>:<message id>`; retries reuse it, so a message cannot be sent twice (covered by tests)",
  );

  const wh = env.RESEND_WEBHOOK_SECRET ?? "";
  const whOk = wh.startsWith("whsec_") && wh.length >= 12;
  add(
    "delivery.bounce_complaint",
    "delivery",
    whOk ? "pass" : gmail ? "warn" : "fail",
    whOk
      ? "RESEND_WEBHOOK_SECRET is set: bounces, complaints and provider suppressions are applied at /api/v1/integrations/resend-webhook (confirm the endpoint and its events are registered in the Resend dashboard)"
      : gmail
        ? "no Resend webhook (not needed for Gmail): bounce notices arrive as mail in the mailbox and are ignored by the reply filter, so a bad address is not automatically suppressed"
        : "RESEND_WEBHOOK_SECRET is missing or malformed (it should start with whsec_): bounces and complaints would not suppress anything, so live sending must stay off",
  );
  const reply = (env.REPLY_TO_EMAIL ?? "").trim();
  const replyAddr = reply ? bareAddress(reply) : null;
  add(
    "delivery.reply_to",
    "delivery",
    !reply ? "warn" : !replyAddr || isReservedAddress(replyAddr) ? "fail" : "pass",
    !reply
      ? "REPLY_TO_EMAIL is not set: guests' replies go to the sending address, which must then be monitored by the automation"
      : !replyAddr || isReservedAddress(replyAddr)
        ? "REPLY_TO_EMAIL is not a valid, real address (it is ignored until fixed)"
        : `guest replies are directed to ${replyAddr.slice(replyAddr.lastIndexOf("@"))}: confirm the automation receives mail there`,
  );
  add(
    "delivery.auto_reply_filter",
    "delivery",
    "pass",
    "automatic replies, delivery notices and no-reply senders are filtered before RSVP processing, and every message we send carries Auto-Submitted and X-Auto-Response-Suppress headers (covered by tests)",
  );

  const secrets = [
    env.INBOUND_RSVP_SECRET,
    env.LIVE_ADMIN_SECRET,
    env.LIVE_VIEW_SECRET,
    env.TICK_ONLY_SECRET,
  ];
  for (const [id, label, v] of [
    ["secrets.inbound", "INBOUND_RSVP_SECRET", env.INBOUND_RSVP_SECRET],
    ["secrets.admin", "LIVE_ADMIN_SECRET", env.LIVE_ADMIN_SECRET],
    ["secrets.view", "LIVE_VIEW_SECRET", env.LIVE_VIEW_SECRET],
    ["secrets.tick", "TICK_ONLY_SECRET", env.TICK_ONLY_SECRET],
  ] as const)
    add(
      id,
      "secrets",
      secretOk(v) ? "pass" : "fail",
      secretOk(v)
        ? `${label} is set (24+ characters)`
        : `${label} is ${v ? "shorter than 24 characters" : "not set"}`,
    );
  const set = secrets.filter(secretOk) as string[];
  add(
    "secrets.distinct",
    "secrets",
    new Set(set).size === set.length ? "pass" : "fail",
    new Set(set).size === set.length
      ? "the four secrets are different from one another"
      : "two of the secrets are the same value: they must differ so a read-only code cannot act as the operator",
  );

  add(
    "storage.selected",
    "storage",
    store.selected ? "pass" : "fail",
    store.selected
      ? "LIVE_STORE=supabase"
      : "LIVE_STORE is not 'supabase': events would live in memory, which is not durable on Vercel",
  );
  add(
    "storage.url",
    "storage",
    store.urlOk ? "pass" : "fail",
    store.urlOk
      ? "the Supabase project URL has the expected shape"
      : "the Supabase project URL is missing or is not https://<20-character project ref>.supabase.co",
  );
  add(
    "storage.service_key",
    "storage",
    store.keyPresent ? "pass" : "fail",
    store.keyPresent
      ? "the server-side storage credential is set (the value is never shown)"
      : "the server-side storage credential is missing",
  );
  return c;
}

/**
 * Looks up the three DNS records a sending domain needs. Resend shows the exact records for each domain in its dashboard; these checks look for the
 * shape those records have (an SPF policy, a DKIM public key at the `resend` selector, a DMARC policy), so confirm against what Resend shows you.
 */
export async function dnsChecks(domain: string | null, resolve: TxtResolver): Promise<Check[]> {
  const out: Check[] = [];
  const add = (id: string, status: CheckStatus, detail: string) =>
    out.push({ id, area: "dns", status, detail });
  if (!domain) {
    add("dns.domain", "fail", "no valid sender domain to check");
    return out;
  }
  const look = async (name: string) => {
    try {
      return { records: await resolve(name), error: null as string | null };
    } catch (e) {
      const code = (e as { code?: string })?.code ?? "ERROR";
      return { records: [] as string[], error: code };
    }
  };
  const spf = [await look(domain), await look(`send.${domain}`)];
  const spfRecord = spf.flatMap((r) => r.records).find((t) => /^v=spf1\b/i.test(t));
  add(
    "dns.spf",
    spfRecord
      ? "pass"
      : spf.every((r) => r.error && !/^(ENOTFOUND|ENODATA)$/.test(r.error))
        ? "unknown"
        : "fail",
    spfRecord
      ? `an SPF policy is published for ${domain} (or send.${domain})`
      : `no SPF record found at ${domain} or send.${domain}`,
  );
  const dkim = await look(`resend._domainkey.${domain}`);
  const dkimRecord = dkim.records.find((t) => /\bp=[A-Za-z0-9+/=]{20,}/.test(t));
  add(
    "dns.dkim",
    dkimRecord
      ? "pass"
      : dkim.error && !/^(ENOTFOUND|ENODATA)$/.test(dkim.error)
        ? "unknown"
        : "fail",
    dkimRecord
      ? `a DKIM public key is published at resend._domainkey.${domain}`
      : `no DKIM key found at resend._domainkey.${domain} (check the selector Resend shows for your domain)`,
  );
  const dmarc = await look(`_dmarc.${domain}`);
  const dmarcRecord = dmarc.records.find((t) => /^v=DMARC1\b/i.test(t));
  add(
    "dns.dmarc",
    dmarcRecord
      ? "pass"
      : dmarc.error && !/^(ENOTFOUND|ENODATA)$/.test(dmarc.error)
        ? "unknown"
        : "fail",
    dmarcRecord
      ? `a DMARC policy is published (${(/p=(\w+)/i.exec(dmarcRecord)?.[1] ?? "none").toLowerCase()})`
      : `no DMARC record found at _dmarc.${domain}`,
  );
  return out;
}

export interface ReadinessReport {
  checks: Check[];
  ready_for_live: boolean;
  blockers: string[];
  not_checked: string[];
}

export async function assessReadiness(
  env: ReadinessEnv,
  options: { dns?: TxtResolver; store: StoreStatus },
): Promise<ReadinessReport> {
  const checks = configChecks(env, options.store);
  if (options.dns) checks.push(...(await dnsChecks(senderDomain(env), options.dns)));
  // The allowlist warning and the "mode" warning are not blockers on their own; failures are. DNS counts only when it was checked.
  const blockers = checks.filter((c) => c.status === "fail").map((c) => c.id);
  const not_checked = [
    ...(options.dns ? [] : ["dns.spf", "dns.dkim", "dns.dmarc (ask for them with ?dns=1)"]),
    "resend.domain_verified (confirm the domain shows Verified in the Resend dashboard)",
    "resend.webhook_registered (confirm the webhook URL and its bounce, complaint and suppression events exist in the Resend dashboard)",
    "scheduler.tick (nothing here can see the external scheduler: look at the Live Events screen's scheduler line)",
    "automation.mailbox (confirm Mihir's automation receives mail at the reply address and posts to inbound-rsvp)",
    "delivery.real_send (nothing has been sent; the first real send is a separate, explicit step)",
  ];
  return {
    checks,
    ready_for_live:
      blockers.length === 0 && checks.some((c) => c.id === "resend.mode" && c.status === "pass"),
    blockers,
    not_checked,
  };
}
