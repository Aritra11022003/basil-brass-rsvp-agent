"use client";

import { ArrowRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useDemo } from "@/components/layout/demo-provider";
import { PriorityBadge } from "@/components/shared/badges";
import { Surface, SurfaceTitle } from "@/components/shared/surface";
import { ISSUE_LABEL } from "@/lib/demo/metrics";
import { relativeTime } from "@/lib/demo/format";
import type { AttentionItem } from "@/lib/demo/types";
import { AttentionReviewDialog } from "./attention-review-dialog";

const VISIBLE_ROWS = 6;

function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
}

export function AttentionQueueCard() {
  const { event, summary } = useDemo();
  const [selected, setSelected] = useState<AttentionItem | null>(null);
  const items = summary.attention;
  const shown = items.slice(0, VISIBLE_ROWS);

  return (
    <Surface aria-labelledby="attention-title" className="flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <SurfaceTitle id="attention-title" className="text-2xl">
            Decisions Awaiting Attention
          </SurfaceTitle>
          <p className="text-muted-foreground mt-1 text-[15px]">
            {items.length === 0
              ? "Nothing needs a decision right now"
              : `You have ${items.length} ${items.length === 1 ? "item" : "items"} requiring action`}
          </p>
        </div>
        <span className="bg-surface text-muted-foreground rounded-full px-2.5 py-1 text-xs font-medium">
          Synthetic demo cases
        </span>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
          <ClipboardCheck className="text-primary/60 size-14" aria-hidden="true" />
          <p className="text-lg font-semibold">No decisions awaiting attention</p>
          <p className="text-muted-foreground max-w-sm text-sm">
            Guest replies that need a human decision will appear here for this event.
          </p>
        </div>
      ) : (
        <ul className="divide-border mt-4 divide-y">
          {shown.map((item) => (
            <li
              key={item.guestId}
              className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3 sm:grid-cols-[2.5rem_minmax(0,1fr)_5.5rem_6.5rem_auto] sm:gap-x-4 sm:gap-y-0"
            >
              <span
                className="bg-accent text-accent-foreground row-span-2 grid size-10 place-items-center self-start rounded-full text-sm font-semibold sm:row-span-1 sm:self-center"
                aria-hidden="true"
              >
                {initials(item.guestName)}
              </span>
              <div className="col-span-2 min-w-0 sm:col-span-1">
                <p className="font-medium break-words">{item.guestName}</p>
                <p className="text-muted-foreground text-sm break-words">
                  {item.guestId} · {ISSUE_LABEL[item.issue]}
                </p>
              </div>
              {/* Stacked under the issue on mobile; two fixed columns on desktop. */}
              <div className="col-start-2 row-start-2 flex flex-wrap items-center gap-x-4 gap-y-1 sm:contents">
                <span data-col="time" className="text-muted-foreground text-sm whitespace-nowrap">
                  {relativeTime(item.updatedMinutesAgo)}
                </span>
                <div data-col="priority" className="sm:justify-self-start">
                  <PriorityBadge priority={item.priority} />
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                data-col="review"
                className="col-start-3 row-start-2 h-11 justify-self-end px-4 text-sm sm:col-start-auto sm:row-start-auto sm:h-7 sm:px-2.5 sm:text-[0.8rem]"
                onClick={() => setSelected(item)}
              >
                Review
                <span className="sr-only">
                  {" "}
                  {ISSUE_LABEL[item.issue]} for {item.guestName}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 && (
        <div className="mt-auto flex items-center justify-between pt-4">
          <span className="text-muted-foreground text-sm">
            Showing {shown.length} of {items.length}
          </span>
          <Link
            href="/guests?filter=attention"
            className={buttonVariants({ variant: "ghost", className: "text-primary" })}
          >
            View All
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      )}

      <AttentionReviewDialog
        item={selected}
        guest={selected ? event.guests.find((g) => g.id === selected.guestId) : undefined}
        onClose={() => setSelected(null)}
      />
    </Surface>
  );
}
