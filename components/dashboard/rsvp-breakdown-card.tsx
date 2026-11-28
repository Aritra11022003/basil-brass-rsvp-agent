"use client";

import { CircleCheck, CircleX, Hourglass, ListOrdered, UserRoundPlus } from "lucide-react";
import { useDemo } from "@/components/layout/demo-provider";
import { Surface, SurfaceTitle, Tile } from "@/components/shared/surface";

export function RsvpBreakdownCard() {
  const { summary } = useDemo();
  const tiles = [
    { icon: CircleCheck, value: summary.confirmed, label: "Confirmed" },
    { icon: Hourglass, value: summary.pending, label: "Pending" },
    { icon: CircleX, value: summary.declined, label: "Declined" },
    { icon: ListOrdered, value: summary.waitlisted, label: "Waitlisted" },
    { icon: UserRoundPlus, value: summary.plusOnes, label: "Plus-ones" },
  ];
  return (
    <Surface aria-labelledby="breakdown-title" className="lg:col-span-3">
      <SurfaceTitle id="breakdown-title" className="text-2xl">
        RSVP Breakdown
      </SurfaceTitle>
      <p className="text-muted-foreground mt-1 text-sm">Total invited guests: {summary.invited}</p>
      <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(({ icon: Icon, value, label }) => (
          <li key={label} className="last:col-span-2 sm:last:col-span-1">
            <Tile className="flex h-full items-center gap-4 px-4 py-4 sm:px-5">
              <Icon className="text-primary size-8 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-2xl leading-none font-bold">{value}</p>
                <p className="text-muted-foreground mt-1 text-sm">{label}</p>
              </div>
            </Tile>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-3 text-xs">
        Invited = Confirmed + Pending + Declined + Waitlisted. Plus-ones travel with confirmed
        guests, take seats, and are counted separately — they are not part of the invited total.
      </p>
    </Surface>
  );
}
