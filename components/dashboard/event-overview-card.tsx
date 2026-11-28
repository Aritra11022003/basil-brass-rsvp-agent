"use client";

import { CalendarDays, Clock, ImageIcon } from "lucide-react";
import { useDemo } from "@/components/layout/demo-provider";
import { Surface } from "@/components/shared/surface";
import { formatEventDate, formatEventTime } from "@/lib/demo/countdown";
import { Countdown } from "./countdown";
import { EditEventDialog } from "./edit-event-dialog";

export function EventOverviewCard() {
  const { event } = useDemo();
  const date = formatEventDate(event.startsAt);
  const time = formatEventTime(event.startsAt);
  return (
    <Surface aria-label="Event overview" className="lg:col-span-2">
      <div className="flex flex-col gap-5 sm:flex-row">
        <div
          className="bg-surface text-muted-foreground grid h-36 w-full shrink-0 place-items-center rounded-xl sm:h-44 sm:w-44"
          role="img"
          aria-label="Event image placeholder"
        >
          <ImageIcon className="size-14 opacity-60" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-[1.65rem]">
              {event.name}
            </h1>
            <span className="bg-violet-soft text-violet-ink rounded-full px-3.5 py-1.5 text-sm font-medium">
              {event.category}
            </span>
          </div>
          <div className="text-muted-foreground mt-3 mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px]">
            <span className="flex items-center gap-2">
              <CalendarDays className="size-5" aria-hidden="true" />
              {date ?? "Date not set"}
            </span>
            <span className="flex items-center gap-2">
              <Clock className="size-5" aria-hidden="true" />
              {time ?? "Time not set"}
            </span>
            <EditEventDialog />
          </div>
          <Countdown startsAt={event.startsAt} />
        </div>
      </div>
    </Surface>
  );
}
