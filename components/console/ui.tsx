"use client";

// Console design-system primitives. Plain elements with the .bb-* classes from app/lab/console.css; no frozen component is used.

import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Info,
  Loader2,
  Search,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

export type Tone = "ok" | "pending" | "warn" | "fail" | "info" | "violet" | "accent" | "neutral";

export function Badge({
  tone = "neutral",
  dot,
  children,
  title,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className="bb-badge" data-tone={tone} title={title}>
      {dot && <span className="bb-dot" data-tone={tone} aria-hidden="true" />}
      {children}
    </span>
  );
}

export const GUEST_STATUS: Record<string, { label: string; tone: Tone }> = {
  NOT_INVITED: { label: "Not invited", tone: "neutral" },
  INVITED: { label: "No reply", tone: "info" },
  CONFIRMED: { label: "Confirmed", tone: "ok" },
  DECLINED: { label: "Declined", tone: "neutral" },
  MAYBE: { label: "Maybe", tone: "pending" },
  CONDITIONAL: { label: "Conditional", tone: "pending" },
  UNCLEAR: { label: "Unclear", tone: "pending" },
  OPTED_OUT: { label: "Opted out", tone: "fail" },
};
export const SEAT_OUTCOME: Record<string, { label: string; tone: Tone }> = {
  ALLOCATED: { label: "Seated", tone: "ok" },
  WAITLISTED: { label: "Waitlisted", tone: "violet" },
  DECLINED: { label: "Declined", tone: "neutral" },
  OPTED_OUT: { label: "Opted out", tone: "fail" },
  UNRESOLVED: { label: "Unresolved", tone: "pending" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = GUEST_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}
export function SeatBadge({ outcome }: { outcome: string }) {
  const s = SEAT_OUTCOME[outcome] ?? { label: outcome, tone: "neutral" as Tone };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export function Panel({
  title,
  actions,
  children,
  id,
  className = "",
  bodyClassName = "bb-panel-b",
  description,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
  bodyClassName?: string;
  description?: ReactNode;
}) {
  const hid = id ? `${id}-h` : undefined;
  return (
    <section id={id} aria-labelledby={title ? hid : undefined} className={`bb-panel ${className}`}>
      {title && (
        <div className="bb-panel-h">
          <div className="min-w-0">
            <h2 id={hid}>{title}</h2>
            {description && <p className="bb-faint mt-0.5 text-xs">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Kpi({
  icon: Icon,
  label,
  value,
  sub,
  tone,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  testId?: string;
}) {
  return (
    <div className="bb-panel bb-kpi">
      <div className="bb-kpi-label">
        <Icon size={15} aria-hidden="true" />
        <span>{label}</span>
        {tone && <span className="bb-dot ml-auto" data-tone={tone} aria-hidden="true" />}
      </div>
      <div className="bb-kpi-value" data-testid={testId}>
        {value}
      </div>
      {sub && <div className="bb-kpi-sub">{sub}</div>}
    </div>
  );
}

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm" | "icon";
  loading?: boolean;
}
export function Btn({
  variant = "secondary",
  size = "md",
  loading,
  children,
  className,
  ...rest
}: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      className={`bb-btn ${className ?? ""}`}
      data-variant={variant}
      data-size={size}
      disabled={rest.disabled || loading}
    >
      {loading && <Loader2 size={14} className="bb-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
export function LinkBtn({
  href,
  variant = "secondary",
  size = "md",
  children,
  className,
}: {
  href: string;
  variant?: BtnProps["variant"];
  size?: BtnProps["size"];
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={`bb-btn ${className ?? ""}`}
      data-variant={variant}
      data-size={size}
    >
      {children}
    </Link>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="bb-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="bb-faint mt-1 text-xs">{hint}</p>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span
        className="grid size-10 place-items-center rounded-[3px]"
        style={{ background: "var(--bb-surface-3)", color: "var(--bb-muted)" }}
      >
        <Icon size={18} aria-hidden="true" />
      </span>
      <div>
        <p className="font-medium">{title}</p>
        {children && <p className="bb-muted mx-auto mt-1 max-w-md text-[13px]">{children}</p>}
      </div>
      {action}
    </div>
  );
}

export function Callout({
  tone = "info",
  children,
  role,
}: {
  tone?: "ok" | "fail" | "warn" | "info";
  children: ReactNode;
  role?: "status" | "alert";
}) {
  const Icon =
    tone === "ok"
      ? CircleCheck
      : tone === "fail"
        ? CircleAlert
        : tone === "warn"
          ? TriangleAlert
          : Info;
  const color =
    tone === "ok"
      ? "var(--bb-ok)"
      : tone === "fail"
        ? "var(--bb-fail)"
        : tone === "warn"
          ? "var(--bb-pending)"
          : "var(--bb-info)";
  return (
    <div className="bb-callout" data-tone={tone} role={role}>
      <Icon size={16} style={{ color, marginTop: 2, flex: "none" }} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`bb-skeleton ${className}`} aria-hidden="true" />;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-[22px]">{title}</h1>
        {description && <p className="bb-muted mt-1 max-w-2xl text-[13px]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder: string;
}) {
  return (
    <div className="relative min-w-0 flex-1 sm:max-w-xs">
      <label className="bb-sr-only" htmlFor={`search-${label}`}>
        Search {label}
      </label>
      <Search
        size={14}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
        style={{ color: "var(--bb-faint)" }}
      />
      <input
        id={`search-${label}`}
        className="bb-input"
        style={{ paddingLeft: 32 }}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
    </div>
  );
}

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  className?: string;
  /** Minimum width in pixels, so columns stay readable inside the horizontal scroller. */
  min?: number;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  pageSize = 15,
  selectedKey,
  onSelect,
  empty,
  caption,
  defaultSort,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  pageSize?: number;
  selectedKey?: string | null;
  onSelect?: (row: T) => void;
  empty: ReactNode;
  caption: string;
  defaultSort?: { key: string; dir: "asc" | "desc" };
}) {
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(
    defaultSort ?? null,
  );
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const f = col.sortValue;
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      return (
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y))) * sign
      );
    });
  }, [rows, sort, columns]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const slice = sorted.slice(cur * pageSize, cur * pageSize + pageSize);
  return (
    <div>
      <div className="bb-scroll overflow-x-auto">
        <table className="bb-table">
          <caption className="bb-sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    style={{ minWidth: c.min }}
                    aria-sort={
                      active ? (sort?.dir === "asc" ? "ascending" : "descending") : undefined
                    }
                  >
                    {c.sortValue ? (
                      <button
                        type="button"
                        className="bb-sort"
                        onClick={() =>
                          setSort(
                            active && sort?.dir === "asc"
                              ? { key: c.key, dir: "desc" }
                              : { key: c.key, dir: "asc" },
                          )
                        }
                      >
                        {c.header}
                        {active ? (
                          sort?.dir === "asc" ? (
                            <ArrowUp size={12} aria-hidden="true" />
                          ) : (
                            <ArrowDown size={12} aria-hidden="true" />
                          )
                        ) : (
                          <ArrowUpDown size={12} aria-hidden="true" style={{ opacity: 0.5 }} />
                        )}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slice.map((row) => {
              const k = rowKey(row);
              return (
                <tr
                  key={k}
                  data-selected={selectedKey === k}
                  onClick={onSelect ? () => onSelect(row) : undefined}
                  style={onSelect ? { cursor: "pointer" } : undefined}
                >
                  {columns.map((c, i) => (
                    <td key={c.key} className={c.className}>
                      {i === 0 && onSelect ? (
                        <button
                          type="button"
                          className="bb-sort text-left"
                          style={{ color: "inherit", fontWeight: 500 }}
                          aria-pressed={selectedKey === k}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect(row);
                          }}
                        >
                          {c.render(row)}
                        </button>
                      ) : (
                        c.render(row)
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sorted.length === 0 && empty}
      {sorted.length > pageSize && (
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <span className="bb-faint text-xs">
            {cur * pageSize + 1}–{Math.min(sorted.length, (cur + 1) * pageSize)} of {sorted.length}
          </span>
          <div className="flex items-center gap-1">
            <Btn
              size="sm"
              variant="ghost"
              disabled={cur === 0}
              onClick={() => setPage(cur - 1)}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </Btn>
            <span className="bb-muted px-1 text-xs">
              Page {cur + 1} of {pages}
            </span>
            <Btn
              size="sm"
              variant="ghost"
              disabled={cur >= pages - 1}
              onClick={() => setPage(cur + 1)}
              aria-label="Next page"
            >
              <ChevronRight size={14} aria-hidden="true" />
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="bb-chip"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.count !== undefined && (
            <span className="bb-num ml-1.5" style={{ opacity: 0.85 }}>
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function fmtTime(ms: number) {
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
export function fmtDateTime(ms: number) {
  return new Date(ms).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function fmtRemaining(ms: number) {
  if (ms <= 0) return "closed";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m left` : m > 0 ? `${m}m ${s % 60}s left` : `${s}s left`;
}
