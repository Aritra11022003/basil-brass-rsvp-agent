"use client";

import { ArrowRight, LayoutGrid } from "lucide-react";
import Link from "next/link";
import { useDemo } from "@/components/layout/demo-provider";
import { Surface } from "@/components/shared/surface";

/**
 * Stands in for the reference's "Files" card. M1 stores no documents or activity: the figure is
 * a count derived from the synthetic fixture and says so.
 */
export function ActivityCard() {
  const { summary } = useDemo();
  return (
    <Surface aria-labelledby="activity-title" className="p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="font-heading text-4xl font-bold tracking-tight">{summary.activityCount}</p>
          <h2 id="activity-title" className="text-muted-foreground text-lg font-medium">
            Activity entries
          </h2>
        </div>
        <LayoutGrid className="text-primary size-8" aria-hidden="true" />
      </div>
      <div className="border-border mt-4 flex items-center justify-between gap-2 border-t pt-3 text-sm">
        <span className="text-muted-foreground">Demo sample · no documents stored</span>
        <Link
          href="/dashboard/timeline"
          className="text-primary focus-visible:ring-ring/50 inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap outline-none focus-visible:ring-3"
        >
          View More
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </Surface>
  );
}
