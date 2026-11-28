"use client";

import { useDemo } from "@/components/layout/demo-provider";
import { Surface, SurfaceTitle } from "@/components/shared/surface";

export function RsvpSummaryCard() {
  const { summary } = useDemo();
  const pct = summary.confirmationPercent;
  return (
    <Surface aria-labelledby="rsvp-summary-title">
      <SurfaceTitle id="rsvp-summary-title" className="text-2xl">
        RSVP Summary
      </SurfaceTitle>
      <p className="font-heading mt-4 text-4xl font-bold tracking-tight sm:text-5xl">
        {summary.confirmed}
        <span className="text-muted-foreground text-xl font-medium sm:text-2xl">
          {" "}
          / {summary.invited}
        </span>
      </p>
      <p className="text-muted-foreground mt-1 text-sm">
        confirmed of {summary.invited} invited guests
      </p>
      <div className="mt-5 flex items-center justify-between text-base font-medium">
        <span>Confirmed</span>
        <span>{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Confirmation rate"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="bg-surface mt-2 h-3.5 w-full overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full rounded-full transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </Surface>
  );
}
