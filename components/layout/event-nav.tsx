"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { EVENT_NAV, isPathActive } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** Left vertical event navigation (shared by the desktop sidebar and the mobile drawer). */
export function EventNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Event">
      <ul className="flex flex-col gap-1">
        {EVENT_NAV.map(({ label, href, icon: Icon }) => {
          const active = isPathActive(pathname, href);
          return (
            <li key={href} className="relative">
              {active && (
                <span
                  className="bg-primary absolute top-1 bottom-1 left-0 w-1 rounded-full"
                  aria-hidden="true"
                />
              )}
              <Link
                href={href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-ring/50 flex h-11 items-center gap-3 rounded-xl pr-3 pl-4 text-[15px] font-medium outline-none focus-visible:ring-3",
                  active ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-surface",
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
