"use client";

import { FileSpreadsheet, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/**
 * M1 placeholder: event creation is workbook-driven (Excel upload + validation, milestone M3).
 * The dialog says so explicitly instead of pretending to create anything.
 */
export function NewEventDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="lg" className="h-11 rounded-full px-5 text-sm" />}>
        <Plus aria-hidden="true" />
        New Event
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a new event</DialogTitle>
          <DialogDescription>
            Events are created by uploading the Basil &amp; Brass Excel workbook (a Guests sheet and
            an Event sheet).
          </DialogDescription>
        </DialogHeader>
        <div className="bg-surface flex items-start gap-3 rounded-xl p-4 text-sm">
          <FileSpreadsheet className="text-primary mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <p>
            <strong>Not available yet.</strong> Workbook upload, validation and preview arrive in
            milestone M3. Nothing is created or sent from this dialog.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
          <Link href="/events" onClick={() => setOpen(false)} className={buttonVariants()}>
            Browse demo events
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
