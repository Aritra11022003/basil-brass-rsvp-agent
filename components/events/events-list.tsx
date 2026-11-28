"use client";

import { CalendarDays, MapPin, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/components/layout/demo-provider";
import { Surface } from "@/components/shared/surface";
import { formatEventDate } from "@/lib/demo/countdown";
import { summarizeEvent } from "@/lib/demo/metrics";

export function EventsList() {
  const { events, event: selected, selectEvent } = useDemo();
  const router = useRouter();
  return (
    <div>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Events</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Synthetic demo events. Creating real events from an Excel workbook arrives in milestone M3.
      </p>
      <ul className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {events.map((e) => {
          const s = summarizeEvent(e);
          const isSelected = e.id === selected.id;
          return (
            <li key={e.id}>
              <Surface aria-labelledby={`ev-${e.id}`} className="flex h-full flex-col">
                <div className="flex items-start justify-between gap-2">
                  <h2 id={`ev-${e.id}`} className="font-heading text-lg font-semibold">
                    {e.name}
                  </h2>
                  <span className="bg-violet-soft text-violet-ink shrink-0 rounded-full px-3 py-1 text-xs font-medium">
                    {e.category}
                  </span>
                </div>
                <p className="text-muted-foreground mt-1 text-xs">{e.id}</p>
                <ul className="text-muted-foreground mt-3 grid gap-1.5 text-sm">
                  <li className="flex items-center gap-2">
                    <CalendarDays className="size-4" aria-hidden="true" />
                    {formatEventDate(e.startsAt) ?? "Date not set"}
                  </li>
                  <li className="flex items-center gap-2">
                    <MapPin className="size-4" aria-hidden="true" />
                    {e.venue}
                  </li>
                  <li className="flex items-center gap-2">
                    <Users className="size-4" aria-hidden="true" />
                    {s.confirmed} confirmed of {s.invited} invited · capacity {e.capacity}
                  </li>
                </ul>
                <Button
                  className="mt-4 self-start"
                  variant={isSelected ? "secondary" : "default"}
                  onClick={() => {
                    selectEvent(e.id);
                    router.push("/dashboard");
                  }}
                >
                  {isSelected ? "Selected · open dashboard" : "Open dashboard"}
                </Button>
              </Surface>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
