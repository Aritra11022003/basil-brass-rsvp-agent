"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_EVENT_ID, DEMO_EVENTS } from "@/lib/demo/data";
import { summarizeEvent } from "@/lib/demo/metrics";
import type { DemoEvent, EventSummary } from "@/lib/demo/types";

export interface EventPatch {
  name?: string;
  startsAt?: string | null;
}

interface DemoContextValue {
  events: DemoEvent[];
  event: DemoEvent;
  eventIndex: number;
  summary: EventSummary;
  /** True when the visitor has edited any event in this session. */
  edited: boolean;
  selectEvent: (id: string) => void;
  updateEvent: (id: string, patch: EventPatch) => void;
  resetDemo: () => void;
}

const DemoContext = createContext<DemoContextValue | null>(null);

/**
 * Holds the selected demo event and session-only edits. Nothing is persisted or sent anywhere:
 * a page reload returns to the fixture.
 */
export function DemoProvider({ children }: { children: ReactNode }) {
  const [selectedId, setSelectedId] = useState(DEFAULT_EVENT_ID);
  const [patches, setPatches] = useState<Record<string, EventPatch>>({});

  const events = useMemo(() => DEMO_EVENTS.map((e) => ({ ...e, ...patches[e.id] })), [patches]);
  const eventIndex = Math.max(
    0,
    events.findIndex((e) => e.id === selectedId),
  );
  const event = events[eventIndex];
  const summary = useMemo(() => summarizeEvent(event), [event]);

  const selectEvent = useCallback((id: string) => {
    if (DEMO_EVENTS.some((e) => e.id === id)) setSelectedId(id);
  }, []);
  const updateEvent = useCallback((id: string, patch: EventPatch) => {
    setPatches((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }, []);
  const resetDemo = useCallback(() => {
    setPatches({});
    setSelectedId(DEFAULT_EVENT_ID);
  }, []);

  const value = useMemo<DemoContextValue>(
    () => ({
      events,
      event,
      eventIndex,
      summary,
      edited: Object.keys(patches).length > 0,
      selectEvent,
      updateEvent,
      resetDemo,
    }),
    [events, event, eventIndex, summary, patches, selectEvent, updateEvent, resetDemo],
  );

  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
}

export function useDemo(): DemoContextValue {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error("useDemo must be used inside <DemoProvider>");
  return ctx;
}
