"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PriorityBadge, StatusBadge } from "@/components/shared/badges";
import { ISSUE_LABEL } from "@/lib/demo/metrics";
import { relativeTime } from "@/lib/demo/format";
import type { AttentionItem, DemoGuest } from "@/lib/demo/types";

export function AttentionReviewDialog({
  item,
  guest,
  onClose,
}: {
  item: AttentionItem | null;
  guest: DemoGuest | undefined;
  onClose: () => void;
}) {
  return (
    <Dialog open={item !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {item && (
          <>
            <DialogHeader>
              <DialogTitle>{ISSUE_LABEL[item.issue]}</DialogTitle>
              <DialogDescription>
                Synthetic demo case · updated {relativeTime(item.updatedMinutesAgo)}
              </DialogDescription>
            </DialogHeader>
            <dl className="bg-surface grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl p-4 text-sm">
              <dt className="text-muted-foreground">Guest</dt>
              <dd className="font-medium">
                {item.guestName} ({item.guestId})
              </dd>
              {guest && (
                <>
                  <dt className="text-muted-foreground">Email</dt>
                  <dd className="break-all">{guest.email}</dd>
                  <dt className="text-muted-foreground">RSVP status</dt>
                  <dd>
                    <StatusBadge status={guest.status} />
                  </dd>
                  <dt className="text-muted-foreground">Party size</dt>
                  <dd>{1 + guest.plusOnes}</dd>
                  <dt className="text-muted-foreground">VIP</dt>
                  <dd>{guest.vip ? "Yes" : "No"}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Priority</dt>
              <dd>
                <PriorityBadge priority={item.priority} />
              </dd>
            </dl>
            <p className="text-muted-foreground text-sm">
              Resolving cases (clarification emails, host decisions) is handled by the rules engine
              in a later milestone. In this shell nothing is sent and nothing changes.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Link href="/guests?filter=attention" onClick={onClose} className={buttonVariants()}>
                Open guest list
              </Link>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
