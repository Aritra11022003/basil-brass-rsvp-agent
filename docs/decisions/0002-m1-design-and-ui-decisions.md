# ADR 0002 — M1 design and UI decisions

Status: proposed (awaiting M1 review)

## Visual direction (overrides brief §17)

The approved reference mockup (white/light blue-grey surfaces, blue primary, rounded cards, sans-serif)
is authoritative. The earlier brief's ivory / forest-green / brass direction is **not used**. Tokens live in
`app/globals.css`; a Playwright test asserts the page background is white and the active nav pill is the
blue primary. Dark theme is a blue-navy variant of the same palette.

## Deviations from the reference

- **Typography (corrected in review).** The reference pairs restrained serif headings with sans-serif UI text.
  Source Serif 4 is used for card titles, page headings, dialog titles and the two hero figures (RSVP
  Summary, Activity count) via the `font-heading` token; Geist (sans) is used for navigation, buttons, labels,
  tables and body text. The event title is set at 1.65rem so the category badge stays beside it. A Playwright
  test asserts the serif/sans split.
- **Brand mark** is a blue rounded square with a leaf (Lucide) plus the "Basil & Brass" wordmark, in place of
  the reference's "V".
- **Content swaps** (as instructed): Budget → RSVP Summary, My Tasks → Decisions Awaiting Attention,
  Files → Activity entries, General info → Event details, Type of menu → RSVP Breakdown, Upgrade/subscription
  removed, Demo Mode badge added.
- **Top navigation** is Dashboards / Events / Guests (not the earlier Overview/Events/… proposal).

## Metric definition — needs reviewer confirmation

The brief gave `Invited = Confirmed + Pending + Declined` "for example", but also requires Waitlisted as a
separate metric that must not inflate the invited total. A waitlisted guest did reply yes, so they cannot be
folded into Pending or Declined without being misleading. The dashboard therefore treats four **mutually
exclusive** guest states: `Invited = Confirmed + Pending + Declined + Waitlisted`. Plus-ones are party
members, not invitees, are counted only for confirmed guests, and are shown separately. The rule is tested
in `tests/unit/demo-metrics.test.ts` and stated on the dashboard.

## Demo data and session state

- One typed source, `lib/demo` (3 synthetic events; EV-01 has 60 guests, capacity 48; EV-03 has no date to
  show the empty countdown). Names are invented; emails use `example.com`.
- Statuses and capacity outcomes are fixed fixture values for display. Seat allocation is **not**
  implemented in the frontend (arrives in M9 as backend logic).
- Selected event and "Edit" changes are React state only: never persisted or sent; a reload resets them.
- Event times are interpreted as IST (Pune).

## Placeholders

Checklist, Budget, Guest Seating, Timeline, Bookings and Settings render an explicit "Not available in this
release" page naming the milestone that will deliver them (or stating they are outside the RSVP agent
scope). "New Event" opens a dialog stating that creation is workbook-driven (M3). "Review" opens a read-only
case view and states that nothing is sent. No control pretends to do something it does not.

## Technical notes

- Next 16 has **Cache Components** enabled (scaffold default): `dynamicParams` is unsupported, so unknown
  sections 404 via `notFound()`. `/` redirects through `next.config.ts`, not a page.
- `typecheck` now runs `next typegen` first. In M0 it passed only because `.next` already existed locally; a
  clean CI checkout would have failed on `LayoutProps`/`PageProps`.
- `turbopack.root` is pinned: a stray lockfile in the user's home directory confused root detection.
- shadcn's registry re-introduced the third-party `cn` package; imports were repointed to `@/lib/utils`
  (`clsx` + `tailwind-merge`) again. Re-check after every `shadcn add`.
- Links styled as buttons use `buttonVariants` on `<Link>`. The Base UI `Button` primitive forces
  `role="button"` onto a non-button element, which would hide real navigation links from assistive tech.
- No new runtime dependencies were added; shadcn components use the already-installed `@base-ui/react`.
- E2E now runs against `next build && next start` so tests cover what ships and avoid dev-overlay noise.

## Visual-polish pass (post-review)

- Desktop grid is `minmax(0,61fr) / minmax(0,39fr)` (measured 0.610 at 1536px) to match the reference's ~61:39.
- Event details is content-height; the right column no longer stretches, so the blank area below it on desktop
  is page background, not an empty card.
- Attention rows: issue text wraps (no truncation); time and priority sit in fixed columns on desktop and under
  the issue on mobile; the Review button is 44px high on mobile and 28px on desktop.
- Demo Mode badge uses the blue "info" tokens (no amber).
- Side effect fixed: the narrower left column pushed the category badge under the event title, so the title is
  24px at `lg` and up. Covered by a Playwright test.
