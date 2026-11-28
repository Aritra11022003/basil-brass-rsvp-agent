import { ActivityCard } from "./activity-card";
import { AttentionQueueCard } from "./attention-queue-card";
import { EventDetailsCard } from "./event-details-card";
import { EventOverviewCard } from "./event-overview-card";
import { RsvpBreakdownCard } from "./rsvp-breakdown-card";
import { RsvpSummaryCard } from "./rsvp-summary-card";

/** Layout from the approved reference: ~61:39 columns, full-width summary below. */
export function DashboardGrid() {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,61fr)_minmax(0,39fr)] lg:gap-5">
      <EventOverviewCard />
      <RsvpSummaryCard />
      <AttentionQueueCard />
      <div className="flex flex-col gap-4 lg:gap-5">
        <ActivityCard />
        <EventDetailsCard />
      </div>
      <RsvpBreakdownCard />
    </div>
  );
}
