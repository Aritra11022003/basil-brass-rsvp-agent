"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GLOBAL_NAV } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export function TopNav({
  className,
  onNavigate,
  orientation = "horizontal",
}: {
  className?: string;
  onNavigate?: () => void;
  orientation?: "horizontal" | "vertical";
}) {
  const pathname = usePathname();
  return (
    <nav aria-label="Primary" className={className}>
      <ul className={cn("flex gap-1.5", orientation === "vertical" && "flex-col")}>
        {GLOBAL_NAV.map((item) => {
          const active = item.match.some((m) => pathname === m || pathname.startsWith(`${m}/`));
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-ring/50 inline-flex h-10 items-center rounded-full px-5 text-sm font-medium outline-none focus-visible:ring-3",
                  orientation === "vertical" && "w-full",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-surface",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
