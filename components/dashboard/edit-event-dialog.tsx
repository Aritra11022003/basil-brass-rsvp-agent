"use client";

import { Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDemo } from "@/components/layout/demo-provider";
import { fromIstParts, toIstParts } from "@/lib/demo/countdown";

/** Edits the event name/date for this browser session only. Nothing is stored or sent. */
export function EditEventDialog() {
  const { event, updateEvent } = useDemo();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(event.name);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    if (next) {
      const parts = toIstParts(event.startsAt);
      setName(event.name);
      setDate(parts.date);
      setTime(parts.time);
      setError(null);
    }
    setOpen(next);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Event name is required.");
    if (trimmed.length > 80) return setError("Event name must be 80 characters or fewer.");
    if (!date && time) return setError("Choose a date as well as a time.");
    let startsAt: string | null = null;
    if (date) {
      startsAt = fromIstParts(date, time);
      if (!startsAt) return setError("That date is not valid.");
    }
    updateEvent(event.id, { name: trimmed, startsAt });
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" className="text-primary h-8 gap-1.5 px-2 text-sm" />
        }
      >
        <Pencil aria-hidden="true" />
        Edit
        <span className="sr-only"> event details</span>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Edit event</DialogTitle>
            <DialogDescription>
              Demo only: changes last for this browser session and are never saved or sent. Times
              are in IST.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="edit-name">Event name</Label>
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="edit-date">Date</Label>
              <Input
                id="edit-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-time">Time</Label>
              <Input
                id="edit-time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDate("");
                setTime("");
              }}
            >
              Clear date
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
