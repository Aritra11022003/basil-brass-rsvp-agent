"use client";

// Client store for the console: owns the EventService, the loaded event and its activity, and exposes actions to every page.
// The event lives in this browser (browser-storage adapter behind a resilient wrapper). Nothing here talks to a database.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { currentAllocation } from "@/lib/rsvp/engine";
import { fallbackResult } from "@/lib/rsvp/fallback";
import type {
  ActionOutcome,
  AllocationResult,
  EventConfig,
  EventState,
  GuestRecord,
  InterpretationResult,
} from "@/lib/rsvp/types";
import { attentionItems, type AttentionItem } from "@/lib/service/attention";
import { BrowserEventRepository } from "@/lib/service/browser-repository";
import { EventService, type ServiceResult } from "@/lib/service/event-service";
import { ResilientEventRepository } from "@/lib/service/resilient-repository";
import type { ActivityRecord, EventSnapshot } from "@/lib/service/types";

export interface ReaderInfo {
  provider: string;
  note: string;
}

async function interpretViaApi(message: string): Promise<InterpretationResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch("/api/v1/interpret", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
      signal: controller.signal,
    });
    const json = await res.json();
    if (json?.success && json.data?.interpretation) return json.data as InterpretationResult;
    throw new Error(json?.error?.message ?? "unexpected response");
  } catch {
    return fallbackResult(
      message,
      "The interpretation service was unreachable, so the in-browser rule reader was used.",
    );
  } finally {
    clearTimeout(timer);
  }
}

interface Store {
  ready: boolean;
  busy: boolean;
  snapshot: EventSnapshot | null;
  state: EventState | null;
  activity: ActivityRecord[];
  allocation: AllocationResult | null;
  attention: AttentionItem[];
  outcome: ActionOutcome | null;
  dismissOutcome: () => void;
  storageWarning: boolean;
  reader: ReaderInfo | null;
  /** Simulated "now" in ms, refreshed every second while an event is loaded. */
  nowMs: number;
  windowOpen: boolean;
  composeGuest: string;
  setComposeGuest: (id: string) => void;
  activate: (config: EventConfig, guests: GuestRecord[], source: string) => Promise<void>;
  reply: (input: { from: string; body: string; guestId?: string }) => Promise<ServiceResult>;
  reminders: () => Promise<void>;
  advanceClock: (minutes: number) => Promise<void>;
  jumpToWindowEnd: () => Promise<void>;
  close: () => Promise<void>;
  reset: () => Promise<void>;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore must be used inside <StoreProvider>");
  return s;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<EventSnapshot | null>(null);
  const [activity, setActivity] = useState<ActivityRecord[]>([]);
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [reader, setReader] = useState<ReaderInfo | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [composeGuest, setComposeGuest] = useState("");
  const serviceRef = useRef<EventService | null>(null);

  const apply = useCallback((r: ServiceResult) => {
    if (r.snapshot !== undefined) setSnapshot(r.snapshot);
    if (r.activity) setActivity((a) => [...a, r.activity as ActivityRecord].slice(-300));
    setOutcome(r.outcome);
  }, []);

  // Create the service and load the saved event (client only).
  useEffect(() => {
    let alive = true;
    const repo = new ResilientEventRepository(
      new BrowserEventRepository(window.localStorage),
      (failed) => setStorageWarning(failed),
    );
    const svc = new EventService({ repository: repo, interpret: interpretViaApi });
    serviceRef.current = svc;
    void (async () => {
      const [snap, act] = await Promise.all([svc.getSnapshot(), svc.listActivity()]);
      if (!alive) return;
      setSnapshot(snap);
      setActivity(act);
      setNowMs(Date.now() + (snap?.clockOffsetMs ?? 0));
      if (snap?.state.guests[0]) setComposeGuest(snap.state.guests[0].guest.guestId);
      setReady(true);
    })();
    fetch("/api/v1/interpret")
      .then((r) => r.json())
      .then((j) => alive && j?.success && setReader(j.data as ReaderInfo))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(async <T,>(fn: (svc: EventService) => Promise<T>): Promise<T | null> => {
    const svc = serviceRef.current;
    if (!svc) return null;
    setBusy(true);
    try {
      return await fn(svc);
    } catch {
      setOutcome({
        ok: false,
        code: "internal",
        message: "That action failed and nothing was changed. Try again.",
      });
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  const state = snapshot?.state ?? null;
  const offset = snapshot?.clockOffsetMs ?? 0;

  // Tick the simulated clock, and close the event by itself when the simulated RSVP window passes (the brief's automatic closure).
  useEffect(() => {
    if (!state) return;
    const tick = () => {
      const now = Date.now() + offset;
      setNowMs(now);
      if (!state.closed && now >= state.windowEndsAt && serviceRef.current) {
        void serviceRef.current.closeIfDue().then((r) => {
          if (r) {
            apply(r);
            setOutcome({
              ok: true,
              code: "auto_closed",
              message: `The RSVP window closed, so the event was closed automatically and the Final headcount email was prepared for the host (simulated, not sent). ${r.outcome.message}`,
            });
          }
        });
      }
    };
    queueMicrotask(tick);
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [state, offset, apply]);

  const allocation = useMemo(() => (state ? currentAllocation(state) : null), [state]);
  const attention = useMemo(() => (state ? attentionItems(state) : []), [state]);

  const value: Store = {
    ready,
    busy,
    snapshot,
    state,
    activity,
    allocation,
    attention,
    outcome,
    dismissOutcome: () => setOutcome(null),
    storageWarning,
    reader,
    nowMs,
    windowOpen: state ? nowMs <= state.windowEndsAt : false,
    composeGuest,
    setComposeGuest,
    activate: async (config, guests, source) => {
      const r = await run((s) => s.activate(config, guests, source));
      if (r) {
        setActivity(r.activity ? [r.activity] : []);
        setSnapshot(r.snapshot);
        setOutcome(r.outcome);
        setComposeGuest(r.snapshot?.state.guests[0]?.guest.guestId ?? "");
      }
    },
    reply: async (input) => {
      const r = await run((s) => s.reply(input));
      if (r) apply(r);
      return (
        r ?? {
          snapshot,
          outcome: { ok: false, code: "internal", message: "The reply could not be processed." },
          activity: null,
        }
      );
    },
    reminders: async () => {
      const r = await run((s) => s.reminders());
      if (r) apply(r);
    },
    advanceClock: async (m) => {
      const r = await run((s) => s.advanceClock(m));
      if (r) apply(r);
    },
    jumpToWindowEnd: async () => {
      const r = await run((s) => s.jumpToWindowEnd());
      if (r) apply(r);
    },
    close: async () => {
      const r = await run((s) => s.close(false));
      if (r) apply(r);
    },
    reset: async () => {
      await run((s) => s.reset());
      setSnapshot(null);
      setActivity([]);
      setOutcome(null);
      setComposeGuest("");
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
