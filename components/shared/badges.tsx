import { cn } from "@/lib/utils";
import type { Priority, RsvpStatus } from "@/lib/demo/types";

const PRIORITY_STYLE: Record<Priority, { cls: string; dot: string; label: string }> = {
  HIGH: { cls: "bg-danger-soft text-danger-ink", dot: "bg-danger-ink", label: "High" },
  MEDIUM: { cls: "bg-warning-soft text-warning-ink", dot: "bg-warning-ink", label: "Medium" },
  LOW: { cls: "bg-info-soft text-info-ink", dot: "bg-info-ink", label: "Low" },
};

export function PriorityBadge({ priority }: { priority: Priority }) {
  const s = PRIORITY_STYLE[priority];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        s.cls,
      )}
    >
      <span className={cn("size-1.5 rounded-full", s.dot)} aria-hidden="true" />
      {s.label}
      <span className="sr-only"> priority</span>
    </span>
  );
}

const STATUS_STYLE: Record<RsvpStatus, { cls: string; label: string }> = {
  CONFIRMED: { cls: "bg-success-soft text-success-ink", label: "Confirmed" },
  PENDING: { cls: "bg-warning-soft text-warning-ink", label: "Pending" },
  DECLINED: { cls: "bg-muted text-muted-foreground", label: "Declined" },
  WAITLISTED: { cls: "bg-violet-soft text-violet-ink", label: "Waitlisted" },
};

export function StatusBadge({ status }: { status: RsvpStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-1 text-xs font-medium", s.cls)}>
      {s.label}
    </span>
  );
}

export function DemoBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "bg-warning-soft text-warning-ink inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold tracking-wide uppercase",
        className,
      )}
    >
      <span className="bg-warning-ink size-1.5 rounded-full" aria-hidden="true" />
      Demo Mode
    </span>
  );
}
