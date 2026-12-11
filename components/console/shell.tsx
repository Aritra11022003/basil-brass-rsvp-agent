"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  CalendarDays,
  FileText,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  Radio,
  ListOrdered,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Callout, LinkBtn } from "./ui";
import { StoreProvider, useStore } from "./store";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  match: (p: string) => boolean;
  count?: "guests" | "inbox" | "activity" | "waitlist";
}
const GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Workspace",
    items: [
      { href: "/lab", label: "Overview", icon: LayoutDashboard, match: (p) => p === "/lab" },
      {
        href: "/lab/events",
        label: "Events",
        icon: CalendarDays,
        match: (p) => p.startsWith("/lab/event"),
      },
      {
        href: "/lab/guests",
        label: "Guests",
        icon: Users,
        match: (p) => p.startsWith("/lab/guests"),
        count: "guests",
      },
    ],
  },
  {
    label: "Operate",
    items: [
      {
        href: "/lab/inbox",
        label: "RSVP Inbox",
        icon: Inbox,
        match: (p) => p.startsWith("/lab/inbox"),
        count: "inbox",
      },
      {
        href: "/lab/activity",
        label: "Live Activity",
        icon: Activity,
        match: (p) => p.startsWith("/lab/activity"),
        count: "activity",
      },
      {
        href: "/lab/live",
        label: "Live Events",
        icon: Radio,
        match: (p) => p.startsWith("/lab/live"),
      },
      {
        href: "/lab/waitlist",
        label: "Waitlist",
        icon: ListOrdered,
        match: (p) => p.startsWith("/lab/waitlist"),
        count: "waitlist",
      },
    ],
  },
  {
    label: "Analyse",
    items: [
      {
        href: "/lab/reports",
        label: "Reports",
        icon: FileText,
        match: (p) => p.startsWith("/lab/reports"),
      },
      {
        href: "/lab/evaluations",
        label: "Evaluations",
        icon: FlaskConical,
        match: (p) => p.startsWith("/lab/evaluations"),
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        href: "/lab/settings",
        label: "Settings",
        icon: Settings,
        match: (p) => p.startsWith("/lab/settings"),
      },
    ],
  },
];

function BrandMark() {
  return (
    <span
      aria-hidden="true"
      className="bb-serif grid size-8 shrink-0 place-items-center rounded-[3px] text-[15px] font-semibold"
      style={{ background: "var(--bb-accent)", color: "var(--bb-accent-ink)" }}
    >
      B&amp;B
    </span>
  );
}

function Sidebar({
  collapsed,
  onToggle,
  onNavigate,
  mobile,
}: {
  collapsed: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const path = usePathname();
  const { state, allocation, attention, activity } = useStore();
  const counts = {
    guests: state?.guests.length,
    inbox: attention.length || undefined,
    activity: activity.length || undefined,
    waitlist: allocation?.rows.filter((r) => r.outcome === "WAITLISTED").length || undefined,
  };
  const narrow = collapsed && !mobile;
  return (
    <nav aria-label="Main" className="bb-rail-scope flex h-full flex-col">
      <div className={`flex h-14 items-center gap-2.5 px-3 ${narrow ? "justify-center" : ""}`}>
        <BrandMark />
        {!narrow && (
          <div className="min-w-0 leading-tight">
            <p className="bb-serif truncate text-[15px] font-semibold">Basil &amp; Brass</p>
            <p className="bb-faint truncate text-[11.5px]">RSVP console</p>
          </div>
        )}
      </div>
      <div className="bb-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {GROUPS.map((g) => (
          <div key={g.label}>
            {narrow ? (
              <div className="my-3 border-t" />
            ) : (
              <p className="bb-group-label">{g.label}</p>
            )}
            <ul className="space-y-0.5">
              {g.items.map((it) => {
                const active = it.match(path);
                const count = it.count ? counts[it.count] : undefined;
                return (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      className="bb-nav-item"
                      aria-current={active ? "page" : undefined}
                      title={narrow ? it.label : undefined}
                      onClick={onNavigate}
                      style={narrow ? { justifyContent: "center", padding: 0 } : undefined}
                    >
                      <it.icon size={16} aria-hidden="true" />
                      {narrow ? (
                        <span className="bb-sr-only">{it.label}</span>
                      ) : (
                        <span>{it.label}</span>
                      )}
                      {!narrow && count !== undefined && <span className="bb-count">{count}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {!mobile && onToggle && (
        <div className="border-t p-2">
          <button
            type="button"
            className="bb-nav-item w-full"
            style={{
              background: "none",
              border: 0,
              cursor: "pointer",
              justifyContent: narrow ? "center" : undefined,
              padding: narrow ? 0 : undefined,
            }}
            onClick={onToggle}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            aria-pressed={collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen size={16} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={16} aria-hidden="true" />
            )}
            {!narrow && <span>Collapse</span>}
          </button>
        </div>
      )}
    </nav>
  );
}

function Notifications() {
  const { attention, state } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const n = attention.length;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="bb-btn relative"
        data-variant="ghost"
        data-size="icon"
        aria-label={`Notifications, ${n} need attention`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell size={16} aria-hidden="true" />
        {n > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-semibold"
            style={{ background: "var(--bb-accent)", color: "var(--bb-accent-ink)" }}
          >
            {n > 99 ? "99+" : n}
          </span>
        )}
      </button>
      {open && (
        <div
          className="bb-panel absolute right-0 z-30 mt-2 w-[min(340px,calc(100vw-32px))]"
          style={{ boxShadow: "var(--bb-shadow-pop)" }}
        >
          <div className="bb-panel-h">
            <h2>Needs attention</h2>
            <Badge tone={n ? "pending" : "neutral"}>{n} open</Badge>
          </div>
          {!state ? (
            <p className="bb-muted p-4 text-[13px]">No event is loaded yet.</p>
          ) : n === 0 ? (
            <p className="bb-muted p-4 text-[13px]">Nothing needs attention right now.</p>
          ) : (
            <ul className="max-h-72 divide-y overflow-auto">
              {attention.slice(0, 6).map((a, i) => (
                <li key={i} className="px-4 py-2.5 text-[13px]">
                  <p className="font-medium">{a.guest.guest.name}</p>
                  <p className="bb-muted">{a.reason}</p>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t p-2">
            <LinkBtn href="/lab/inbox" variant="ghost" size="sm" className="w-full">
              Open the RSVP inbox
            </LinkBtn>
          </div>
        </div>
      )}
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { state, windowOpen, reader } = useStore();
  // True only when the owner has switched on live uploads (the server reports it on /api/v1/health): then the banner must not claim nothing is sent.
  const [liveEmail, setLiveEmail] = useState(false);
  // While live email is on and the console is open, give the scheduler a beat every minute (replies, reminders, closing). Idempotent and rate limited.
  useEffect(() => {
    if (!liveEmail) return;
    const beat = () =>
      void fetch("/api/v1/live/heartbeat", { method: "POST" }).catch(() => undefined);
    beat();
    const id = window.setInterval(beat, 60_000);
    return () => window.clearInterval(id);
  }, [liveEmail]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/health")
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled) setLiveEmail(j?.live_uploads === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <header
      className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b px-3 sm:px-5"
      style={{ background: "var(--bb-topbar)", backdropFilter: "blur(8px)" }}
    >
      <button
        type="button"
        className="bb-btn lg:hidden"
        data-variant="ghost"
        data-size="icon"
        aria-label="Open navigation"
        onClick={onMenu}
      >
        <Menu size={18} aria-hidden="true" />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {state ? (
          <>
            <span className="truncate font-medium" data-testid="context-event">
              {state.config.eventName}
            </span>
            <span className="bb-faint bb-mono hidden sm:inline">{state.config.eventId}</span>
            {state.closed ? (
              <Badge tone="neutral" dot>
                Closed
              </Badge>
            ) : (
              <Badge tone={windowOpen ? "ok" : "pending"} dot>
                {windowOpen ? "RSVP window open" : "Window closed"}
              </Badge>
            )}
          </>
        ) : (
          <span className="bb-muted">No event loaded</span>
        )}
      </div>
      <div className="hidden items-center gap-2 md:flex">
        {liveEmail ? (
          <Badge
            tone="warn"
            title="Live email is on: activating an event emails the real guests in the uploaded file, and their replies are read from the mailbox."
          >
            Live email · real invitations are sent
          </Badge>
        ) : (
          <Badge
            tone="accent"
            title="Every email, reply and result in this console is simulated. Nothing is sent to anyone."
          >
            Simulation · nothing is sent
          </Badge>
        )}
        <Badge
          tone={reader?.provider === "gemini" ? "ok" : "neutral"}
          title="Which reader interprets guest replies"
        >
          Reader:{" "}
          {reader ? (reader.provider === "gemini" ? "Gemini" : "deterministic") : "checking…"}
        </Badge>
      </div>
      <Notifications />
    </header>
  );
}

function Banners() {
  const { outcome, dismissOutcome, storageWarning } = useStore();
  const path = usePathname();
  const lastPath = useRef(path);
  useEffect(() => {
    // A message belongs to the page where the action happened: clear it when the person moves to another page.
    if (lastPath.current !== path) {
      lastPath.current = path;
      queueMicrotask(dismissOutcome);
    }
  }, [path, dismissOutcome]);
  useEffect(() => {
    if (!outcome?.ok) return;
    const t = setTimeout(dismissOutcome, 9000);
    return () => clearTimeout(t);
  }, [outcome, dismissOutcome]);
  if (!outcome && !storageWarning) return null;
  return (
    <div className="space-y-2 px-3 pt-3 sm:px-5">
      {storageWarning && (
        <Callout tone="warn" role="alert">
          This browser would not save the event (storage is full or blocked). It still works, but a
          reload will lose it.
        </Callout>
      )}
      {outcome && (
        <div className="relative">
          <Callout tone={outcome.ok ? "ok" : "fail"} role={outcome.ok ? "status" : "alert"}>
            <span className="pr-8">{outcome.message}</span>
          </Callout>
          <button
            type="button"
            className="bb-btn absolute top-1.5 right-1.5"
            data-variant="ghost"
            data-size="sm"
            aria-label="Dismiss message"
            onClick={dismissOutcome}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        setCollapsed(window.localStorage.getItem("bb-nav-collapsed") === "1");
      } catch {
        /* storage unavailable */
      }
    });
  }, []);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    drawerRef.current?.querySelector<HTMLElement>("a")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);
  const toggle = () =>
    setCollapsed((c) => {
      try {
        window.localStorage.setItem("bb-nav-collapsed", c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  return (
    <div className="bb flex min-h-dvh">
      <a
        href="#main"
        className="bb-btn bb-sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
        data-variant="primary"
      >
        Skip to content
      </a>
      <aside
        className="sticky top-0 hidden h-dvh shrink-0 border-r lg:block"
        style={{
          width: collapsed ? 64 : 236,
          background: "var(--bb-rail)",
          transition: "width .2s",
        }}
      >
        <Sidebar collapsed={collapsed} onToggle={toggle} />
      </aside>
      {drawer && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <button
            type="button"
            className="absolute inset-0"
            style={{ background: "var(--bb-overlay)", border: 0 }}
            aria-label="Close navigation"
            onClick={() => setDrawer(false)}
          />
          <div
            ref={drawerRef}
            className="absolute inset-y-0 left-0 w-[260px] border-r"
            style={{ background: "var(--bb-rail)" }}
          >
            <button
              type="button"
              className="bb-btn absolute top-2.5 right-2"
              data-variant="ghost"
              data-size="icon"
              aria-label="Close navigation"
              onClick={() => setDrawer(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
            <Sidebar collapsed={false} mobile onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setDrawer(true)} />
        <Banners />
        <main id="main" className="min-w-0 flex-1 px-3 py-5 sm:px-5 sm:py-6">
          <div className="mx-auto w-full max-w-[1320px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function ConsoleShell({ children }: { children: ReactNode }) {
  return (
    <StoreProvider>
      <Frame>{children}</Frame>
    </StoreProvider>
  );
}
