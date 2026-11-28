"use client";

import { Armchair, BellRing, Timer, UserRoundPlus, Users, UsersRound } from "lucide-react";
import { useDemo } from "@/components/layout/demo-provider";
import { Surface, SurfaceTitle } from "@/components/shared/surface";
import { formatMinutes } from "@/lib/demo/format";

export function EventDetailsCard() {
  const { event, summary } = useDemo();
  const rows = [
    { icon: Users, value: String(summary.invited), label: "Invited guests" },
    {
      icon: Armchair,
      value: `${summary.seatsUsed} / ${event.capacity}`,
      label: "Seats used / venue capacity",
    },
    { icon: UsersRound, value: String(summary.groups), label: "Groups with plus-ones" },
    { icon: Timer, value: formatMinutes(event.rsvpWindowMinutes), label: "RSVP window" },
    { icon: BellRing, value: formatMinutes(event.reminderGapMinutes), label: "Reminder gap" },
    { icon: UserRoundPlus, value: String(summary.seatsRemaining), label: "Seats remaining" },
  ];
  return (
    <Surface aria-labelledby="details-title" className="flex-1 p-5">
      <SurfaceTitle id="details-title" className="text-2xl">
        Event details
      </SurfaceTitle>
      <ul className="mt-3 grid gap-3">
        {rows.map(({ icon: Icon, value, label }) => (
          <li key={label} className="flex items-center gap-3 text-[15px]">
            <Icon className="text-foreground size-5 shrink-0" aria-hidden="true" />
            <span className="font-semibold">{value}</span>
            <span className="text-muted-foreground">— {label}</span>
          </li>
        ))}
      </ul>
    </Surface>
  );
}
