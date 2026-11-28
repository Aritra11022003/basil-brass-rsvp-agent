import { DemoBadge } from "@/components/shared/badges";
import { EventSelector } from "./event-selector";
import { NewEventDialog } from "./new-event-dialog";

/** Second-level bar: event selector on the left, Demo Mode + New Event on the right. */
export function EventBar() {
  return (
    <div className="border-border border-b">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-muted-foreground text-sm font-medium">Event</span>
          <EventSelector />
        </div>
        <div className="flex items-center gap-3">
          <DemoBadge />
          <NewEventDialog />
        </div>
      </div>
    </div>
  );
}
