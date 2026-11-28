import {
  Armchair,
  CalendarCheck,
  Calculator,
  Clock,
  House,
  Settings,
  SquareCheckBig,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface GlobalNavItem {
  label: string;
  href: string;
  /** Path prefixes that mark this item active. */
  match: string[];
}

export const GLOBAL_NAV: GlobalNavItem[] = [
  { label: "Dashboards", href: "/dashboard", match: ["/dashboard"] },
  { label: "Events", href: "/events", match: ["/events"] },
  { label: "Guests", href: "/guests", match: ["/guests"] },
];

export interface EventNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const EVENT_NAV: EventNavItem[] = [
  { label: "Overview", href: "/dashboard", icon: House },
  { label: "Checklist", href: "/dashboard/checklist", icon: SquareCheckBig },
  { label: "Budget", href: "/dashboard/budget", icon: Calculator },
  { label: "Guests", href: "/guests", icon: Users },
  { label: "Guest Seating", href: "/dashboard/guest-seating", icon: Armchair },
  { label: "Timeline", href: "/dashboard/timeline", icon: Clock },
  { label: "Bookings", href: "/dashboard/bookings", icon: CalendarCheck },
  { label: "Settings", href: "/dashboard/settings", icon: Settings },
];

export function isPathActive(pathname: string, href: string): boolean {
  return href === "/dashboard"
    ? pathname === "/dashboard"
    : pathname === href || pathname.startsWith(`${href}/`);
}

export interface PlaceholderSection {
  title: string;
  summary: string;
  /** What this page will hold, stated honestly: nothing here is implemented in M1. */
  planned: string[];
  availability: string;
}

export const PLACEHOLDER_SECTIONS: Record<string, PlaceholderSection> = {
  checklist: {
    title: "Checklist",
    summary: "Task tracking for event preparation.",
    planned: ["Pre-event preparation tasks", "Host reminders"],
    availability: "Not part of the RSVP agent scope. Reserved for a later release.",
  },
  budget: {
    title: "Budget",
    summary: "Cost tracking for the event.",
    planned: ["Catering cost estimates", "Headcount-based cost view"],
    availability: "Not part of the RSVP agent scope. Reserved for a later release.",
  },
  "guest-seating": {
    title: "Guest Seating",
    summary: "Seat allocation, capacity and the waitlist.",
    planned: [
      "Deterministic allocation: VIPs first, then reply order",
      "Indivisible parties and waitlist",
      "Allocation reasons per guest",
    ],
    availability: "Planned for milestone M9 (Capacity + Closure).",
  },
  timeline: {
    title: "Timeline",
    summary: "Invitations, reminders, the RSVP window and activity history.",
    planned: [
      "Scheduled invitations and reminders",
      "RSVP window countdown",
      "Audit trail of every decision",
    ],
    availability: "Planned for milestones M4 and M8 (lifecycle, scheduler).",
  },
  bookings: {
    title: "Bookings",
    summary: "Venue and vendor bookings.",
    planned: ["Venue and vendor bookings"],
    availability: "Not part of the RSVP agent scope. The system never contacts the caterer.",
  },
  settings: {
    title: "Settings",
    summary: "Event and provider configuration.",
    planned: ["Provider status (email, AI, database)", "Demo Mode controls"],
    availability: "Planned for a later milestone. No settings can be changed yet.",
  },
};
