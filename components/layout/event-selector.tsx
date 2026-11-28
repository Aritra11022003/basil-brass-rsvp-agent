"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuGroup,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDemo } from "./demo-provider";

export function EventSelector() {
  const { events, event, selectEvent } = useDemo();
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label={`Select event. Current event: ${event.name}`}
        className="bg-card border-border hover:bg-surface focus-visible:ring-ring/50 flex h-11 max-w-[min(18rem,60vw)] items-center gap-3 rounded-full border px-4 text-sm font-medium outline-none focus-visible:ring-3"
      >
        <span className="truncate">{event.name}</span>
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Demo events (synthetic)</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={event.id}
            onValueChange={(v) => {
              selectEvent(String(v));
              setOpen(false);
            }}
          >
            {events.map((e) => (
              <DropdownMenuRadioItem key={e.id} value={e.id} className="py-2">
                <span className="flex flex-col">
                  <span className="font-medium">{e.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {e.id} · {e.category} · {e.guests.length} guests
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
