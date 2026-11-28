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
    <Surface aria-labelledby="attention-title" className="flex flex-col lg:col-span-2">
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
              className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[auto_minmax(0,1.4fr)_auto_auto_auto] sm:gap-x-4"
            >
              <span
                className="bg-accent text-accent-foreground grid size-10 place-items-center rounded-full text-sm font-semibold"
                aria-hidden="true"
              >
                {initials(item.guestName)}
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium">{item.guestName}</p>
                <p className="text-muted-foreground truncate text-sm">
                  {item.guestId} · {ISSUE_LABEL[item.issue]}
                </p>
              </div>
              <span className="text-muted-foreground order-last col-start-2 text-xs whitespace-nowrap sm:order-none sm:col-start-auto sm:text-sm">
                {relativeTime(item.updatedMinutesAgo)}
              </span>
              <div className="justify-self-end">
                <PriorityBadge priority={item.priority} />
              </div>
              <Button
                variant="outline"
                size="sm"
                className="order-last col-start-3 justify-self-end sm:order-none sm:col-start-auto"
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
