# UX: page map, navigation and visual language

Decision 23. This is the design the web UI follows: what the pages are, how
you move between them, and what they look like. Screens built for #36–#40,
#125–#127 and later follow it, and a change to it is a change to decision 23.

**References** (the maintainer's design input on #124): Mainsail/Fluidd
(rearrangeable cards, slim sidebar), UniFi (dashboard first, drill down, icon
sidebar, status badges), Home Assistant (operate vs configure), Victron
(phone-readable live state, online/offline), Grafana and Netdata (dense live
data that stays calm), Uptime Kuma (heartbeat bar), Flightradar24 (detail
sheet), Linear (command palette), Tailscale admin (few top-level sections).

## Principles

1. **Operate first, configure second.** The dashboard is the root and answers
   "is my hotspot working, and who is talking?" in one glance. Settings are one
   section, out of the way.
2. **Few top-level sections.** Five in the main navigation. Everything else
   is a drill-down, a sub-page or a sheet.
3. **What always matters is always visible.** A persistent status bar shows
   connection, mode, TX/RX and links on every page.
4. **Live, but calm.** Values update in place without layout shift. Motion
   only means "something is happening now" (an active call). Numbers use
   tabular figures so they don't jitter.
5. **Never colour alone.** Every status has an icon and text (as today).
   Modes have a label as well as a hue.
6. **Phone-first.** Every page works one-handed on a phone. Details open in
   a sheet that slides up, not on a new page.

## Page map

| Section | Path | Purpose | Built by |
|---|---|---|---|
| **Dashboard** | `/` | Live overview: rearrangeable cards (below). | #36, #38 |
| **Activity** | `/activity` | Full last-heard history: filters, callsign search, time range, a detail sheet per call. | #39 |
| **Networks** | `/networks` | DMR networks (login state, talkgroups), the YSF reflector (link and unlink, reflector picker), later P25/NXDN/M17 and a station map. | new |
| **System** | `/system` | Services, logs, versions, host files, resources, modem. | #126, #28 |
| **Settings** | `/settings/<page>` | Station, Radio, Modes, Networks (credentials), MQTT, Host files, Profiles, Advanced (TOML). | #40, #125, #43 |
| Kiosk | `/simple` | Full screen, no navigation: the live caller, big. For a 7" display. | #36 |
| First-run setup | `/setup` | Guided setup, opened automatically when no valid config exists. | #127 |

`/links` redirects to `/networks`, `/config` to `/settings`, and `/profiles`
to `/settings/profiles`. Profiles are configuration, so they live under
Settings instead of taking a top-level slot.

## Navigation

| Width | Pattern |
|---|---|
| ≥ 1024 px | **Left sidebar**, 220 px, icon and label for each section. Collapses to a 64 px icon rail (choice saved per device). Settings sits at the bottom, apart from the operating sections, with the theme toggle. |
| 600–1023 px | **Icon rail** (64 px), labels as tooltips. |
| < 600 px | **Bottom tab bar** with the five sections, icon above a short label, 48 px or more per target. The sidebar is not shown. |

Bottom tabs switch sections; on the dashboard, a horizontal swipe switches
dashboard pages only (see [Small screens](#small-screens-curate-then-page)).

- **Command palette** (Ctrl/Cmd+K, plus a search button in the status bar):
  jump to any section or settings page, find a callsign in the activity, and
  run actions (link a reflector, restart a service; actions confirm first).
- Settings has its own second-level list (a left column on desktop, a list
  page on phones), the same split Home Assistant uses.
- On phones, pages with several sections use **segmented tabs** between them
  (System: Services | Logs | Versions | Host files | Resources | Modem)
  instead of one long scroll. Settings stays a list that drills down.
- Keyboard: every target is reachable by Tab; `aria-current` marks the
  section; after navigation, focus moves to the page heading (as now).

## Status bar

Always at the top of every page except the kiosk view, 48 px:

| Slot | Shows |
|---|---|
| Station | Callsign (and hotspot name if set). |
| Now | Idle, or the active call: **RX** (green) or **TX** (red, the ham convention), mode, caller, target and a running timer. A subtle pulse while active; nothing moves when idle. |
| Modem | Open / closed / problem pill. |
| Links | Pills per network: DMR logged in or not, YSF linked to *reflector* or unlinked. |
| Connection | Live, or reconnecting to the hotspot (the existing feed state). |
| Applying | The service-activity slot that already exists (#33). |

On phones the bar shows Now and one combined health pill; tapping it opens a
sheet with all the slots.

## Dashboard

A grid of **cards** the user can rearrange, hide and restore: "Edit layout"
toggles drag handles and keyboard Move up/down, and "Reset" restores the
default. The layout is saved per device in `localStorage`, separately per
device class (the phone pages and the desktop grid never overwrite each
other); saving it to the hotspot can come later. On desktop the grid has 3 or
4 columns; phones and tablets get curated pages instead of the grid squeezed
into one column (below).

Default order:
1. **Now:** the live caller, large (callsign, name if known, mode, target,
   RSSI/BER live), or the last caller and how long ago.
2. **Activity:** the most recent calls with mode and RF/network filters, plus
   a **heartbeat bar**: the last 60 minutes as thin slots, coloured by mode,
   empty when quiet (the Uptime Kuma idea). Tapping a call opens its detail
   sheet. "Show all" goes to Activity.
3. **Radio:** modem, mode, frequency, and a BER/RSSI sparkline.
4. **Networks:** each network's login or link state, with a reflector quick switch.
5. **Services:** a compact list with status pills; drill down to System.
6. **System health:** one "All OK" line when healthy, expanded when not (as now).

Each card declares where it appears and in which variant: `phone`
(`compact` or left out), `tablet` and `desktop` (`full`). Left-out cards stay
reachable from their section page; nothing is lost on desktop.

| Card | Phone | Tablet | Desktop |
|---|---|---|---|
| Now | compact (with the combined health line) | full | full |
| Activity | compact (about 6 calls and the heartbeat bar) | compact | full |
| Radio | compact (no sparklines) | compact | full |
| Networks | compact (no reflector switch) | compact | full |
| Services | left out (System) | compact | full |
| System health | left out (the status bar's health pill) | full | full |

Card anatomy (the tile kit from #34): a header row with the title and a
status pill; a body; a drill-down link in the footer (hiding is in "Edit
layout", so cards carry no menu); and loading, empty and error
states for every card. A failing card shows its own error and never takes
the page down (tile error boundaries).

## Small screens: curate, then page

Phones and tablets never get the desktop dashboard squeezed into one long
vertical scroll.

1. **Curate per screen size.** Each card declares its variant per device
   class (table above). Cards that don't make sense on a phone (full charts,
   the Services list, System health detail) are left out there and stay
   reachable from their own section page.
2. **Phone (< 600 px): swipeable pages.** The dashboard is a row of pages,
   each fitting the viewport between the status bar and the bottom tab bar
   with no vertical scrolling. Default pages: (1) Now: the live caller and a
   combined health line; (2) Activity: the last ~6 calls and the heartbeat
   bar, "Show all" goes to Activity; (3) Radio & Networks: modem, mode, link
   state and reflector. CSS `scroll-snap-type: x mandatory`, no carousel
   library.
   - Pagination dots below the pages are a tab list (`role="tablist"`/`tab`,
     `aria-selected`, labelled "Page 2 of 3: Activity"), with previous/next
     buttons so it works without swiping, and ArrowLeft/ArrowRight.
   - The last page shown is remembered per device. With
     `prefers-reduced-motion` the snap is instant.
   - The pages keep a margin from the screen edges so they don't fight the
     browser's back-swipe gesture. Bottom tabs switch sections; swipe
     switches dashboard pages only.
3. **Tablet (600–1023 px):** the same paged model with two cards side by side
   per page, each page fitting the viewport. Desktop keeps the full
   rearrangeable grid.
4. **Layouts per device class.** Phone pages, tablet pages and the desktop
   grid are saved separately. "Edit layout" on a phone or tablet moves cards
   between pages and reorders them within a page; a page that overflows
   pushes its last cards on to the next page.
5. **Long lists are paginated** (pages of about 20 with page controls) or end
   in a bounded "Show more". No endless infinite scroll: the Activity page,
   logs and prototype lists all follow this.

## Visual language

- **Theme:** follows the system, with the manual toggle kept. Dark mode is
  tuned first for shack and kiosk use: deep neutral surfaces, not pure black.
- **Surfaces:** page < card < raised (sheets, palette), separated by tone and
  a 1 px border, with little shadow.
- **Type:** system UI font. Big numbers in Stat tiles; tabular figures
  everywhere numbers update; monospace for callsigns, IDs and talkgroups.
- **Colour:** neutral UI with one accent. Status tones stay as defined in
  `tokens.css` (4.5:1). Mode hues (DMR, YSF, D-Star, P25, NXDN, M17), always
  with the mode label. RX green, TX red.
- **Icons:** one consistent line icon set, bundled as SVG with no web font or
  CDN (the CSP allows only `self`).
- **Density:** comfortable on desktop, compact on phones; the kiosk view
  scales type up.
- **Motion:** at most 200 ms, only for sheets, the palette and an active call.
  Respect `prefers-reduced-motion`.

## Prototypes and requirements discovery

Screens not built yet get **clickable prototypes in the public demo**
(decision 21): Settings, System and first-run setup, on mock data, each with a
visible "Prototype" marker. They exist only in `vite build --mode demo`; the
image keeps its placeholders until the real screen lands. Each interaction a
prototype exposes that isn't in [requirements](requirements.md) becomes a
requirement line or an issue, listed on #124.
