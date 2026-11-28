"use client";

import { ChevronLeft, ChevronRight, Search, Star } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDemo } from "@/components/layout/demo-provider";
import { StatusBadge } from "@/components/shared/badges";
import { Surface } from "@/components/shared/surface";
import { ISSUE_LABEL } from "@/lib/demo/metrics";
import type { DemoGuest } from "@/lib/demo/types";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;

const FILTERS = [
  { key: "all", label: "All", test: () => true },
  { key: "attention", label: "Needs attention", test: (g: DemoGuest) => g.issue !== null },
  { key: "confirmed", label: "Confirmed", test: (g: DemoGuest) => g.status === "CONFIRMED" },
  { key: "pending", label: "Pending", test: (g: DemoGuest) => g.status === "PENDING" },
  { key: "declined", label: "Declined", test: (g: DemoGuest) => g.status === "DECLINED" },
  { key: "waitlisted", label: "Waitlisted", test: (g: DemoGuest) => g.status === "WAITLISTED" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

function parseFilter(v: string | null): FilterKey {
  return FILTERS.some((f) => f.key === v) ? (v as FilterKey) : "all";
}

export function GuestTable() {
  const { event } = useDemo();
  const initial = parseFilter(useSearchParams().get("filter"));
  const [filter, setFilter] = useState<FilterKey>(initial);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const rows = useMemo(() => {
    const test = FILTERS.find((f) => f.key === filter)!.test;
    const q = query.trim().toLowerCase();
    return event.guests.filter(
      (g) =>
        test(g) &&
        (q === "" ||
          g.name.toLowerCase().includes(q) ||
          g.id.toLowerCase().includes(q) ||
          g.email.includes(q)),
    );
  }, [event.guests, filter, query]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const visible = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  return (
    <div>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Guests</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        {event.name} · {event.guests.length} invited · synthetic demo data
      </p>

      <Surface aria-label="Guest list" className="mt-5 p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div role="group" aria-label="Filter guests" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => {
                  setFilter(f.key);
                  setPage(0);
                }}
                className={cn(
                  "focus-visible:ring-ring/50 rounded-full px-3.5 py-1.5 text-sm font-medium outline-none focus-visible:ring-3",
                  filter === f.key
                    ? "bg-primary text-primary-foreground"
                    : "bg-surface text-foreground hover:bg-accent",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative w-full lg:w-72">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <Input
              aria-label="Search guests by name, ID or email"
              placeholder="Search name, ID or email"
              className="pl-9"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Guests for {event.name}</caption>
            <thead className="text-muted-foreground border-border border-b text-xs uppercase">
              <tr>
                {["ID", "Name", "Email", "RSVP", "Party", "Dietary", "Attention"].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {visible.map((g) => (
                <tr key={g.id}>
                  <td className="text-muted-foreground px-3 py-2.5 tabular-nums">{g.id}</td>
                  <td className="px-3 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      {g.name}
                      {g.vip && (
                        <>
                          <Star
                            className="text-warning-ink size-3.5 fill-current"
                            aria-hidden="true"
                          />
                          <span className="sr-only">VIP</span>
                        </>
                      )}
                    </span>
                  </td>
                  <td className="text-muted-foreground px-3 py-2.5">{g.email}</td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={g.status} />
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{1 + g.plusOnes}</td>
                  <td className="text-muted-foreground px-3 py-2.5">{g.dietary ?? "—"}</td>
                  <td className="px-3 py-2.5">{g.issue ? ISSUE_LABEL[g.issue] : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length === 0 && (
            <p className="text-muted-foreground py-10 text-center text-sm">
              No guests match this filter.
            </p>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="text-muted-foreground" aria-live="polite">
            {rows.length === 0
              ? "0 guests"
              : `${current * PAGE_SIZE + 1}–${current * PAGE_SIZE + visible.length} of ${rows.length}`}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft aria-hidden="true" />
              Previous
            </Button>
            <span className="text-muted-foreground tabular-nums">
              Page {current + 1} of {pageCount}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={current >= pageCount - 1}
              onClick={() => setPage(current + 1)}
            >
              Next
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Surface>
    </div>
  );
}
