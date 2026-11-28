"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ISSUE_LABEL } from "@/lib/demo/metrics";
import { relativeTime } from "@/lib/demo/format";
import { useDemo } from "./demo-provider";

export function NotificationsMenu() {
  const { summary } = useDemo();
  const count = summary.attention.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Notifications: ${count} ${count === 1 ? "item" : "items"} awaiting attention`}
        className="hover:bg-surface focus-visible:ring-ring/50 relative grid size-10 place-items-center rounded-full outline-none focus-visible:ring-3"
      >
        <Bell className="size-5" aria-hidden="true" />
        {count > 0 && (
          <span className="bg-destructive absolute top-1 right-1 grid min-w-4 place-items-center rounded-full px-1 text-[10px] leading-4 font-semibold text-white dark:text-black">
            {count}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Awaiting attention (demo data)</DropdownMenuLabel>
        </DropdownMenuGroup>
        {count === 0 ? (
          <p className="text-muted-foreground px-2 py-3 text-sm">Nothing needs attention.</p>
        ) : (
          summary.attention.slice(0, 4).map((a) => (
            <DropdownMenuItem
              key={a.guestId}
              render={<Link href="/guests?filter=attention" />}
              className="flex-col items-start gap-0 py-2"
            >
              <span className="font-medium">{ISSUE_LABEL[a.issue]}</span>
              <span className="text-muted-foreground text-xs">
                {a.guestName} · {relativeTime(a.updatedMinutesAgo)}
              </span>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          render={<Link href="/guests?filter=attention" />}
          className="text-primary font-medium"
        >
          View all in guest list
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
