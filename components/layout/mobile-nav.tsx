"use client";

import { Menu } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { EventNav } from "./event-nav";
import { TopNav } from "./top-nav";

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={<Button variant="ghost" size="icon-lg" className="lg:hidden" />}
        aria-label="Open navigation menu"
      >
        <Menu aria-hidden="true" />
      </SheetTrigger>
      <SheetContent side="left" className="overflow-y-auto p-4">
        <SheetHeader className="p-0">
          <SheetTitle>Basil &amp; Brass</SheetTitle>
          <SheetDescription>Navigate the RSVP dashboard</SheetDescription>
        </SheetHeader>
        <TopNav orientation="vertical" onNavigate={close} />
        <hr className="border-border" />
        <EventNav onNavigate={close} />
      </SheetContent>
    </Sheet>
  );
}
