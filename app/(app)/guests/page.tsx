import type { Metadata } from "next";
import { Suspense } from "react";
import { GuestTable } from "@/components/guests/guest-table";

export const metadata: Metadata = { title: "Guests — Basil & Brass" };

export default function GuestsPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground text-sm">Loading guests…</p>}>
      <GuestTable />
    </Suspense>
  );
}
