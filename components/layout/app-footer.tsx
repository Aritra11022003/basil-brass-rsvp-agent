"use client";

import { useDemo } from "./demo-provider";

export function AppFooter() {
  const { events, eventIndex } = useDemo();
  return (
    <footer className="border-border text-muted-foreground border-t px-4 py-4 text-sm sm:px-6">
      <div className="flex flex-col items-center justify-between gap-2 sm:flex-row">
        <span>
          Event {eventIndex + 1} of {events.length}
        </span>
        <span className="text-center">
          <strong className="text-foreground font-semibold">Basil &amp; Brass</strong> · RSVP &amp;
          Headcount Agent
        </span>
        <span>Demo Mode · synthetic data</span>
      </div>
    </footer>
  );
}
