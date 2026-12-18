# UX: page map, navigation and visual language

How the FerroSpot web UI is organised and how it looks: the pages and what each is for, how people move between them, the elements every page shares, the layout per screen size, and the visual and component conventions. It is the reference for every UI issue (#36–#40, #125–#127, #28) and for reviews against NFR-11. The reasons for the main choices are recorded as [decision 25](decisions.md).

> **Status:** design. The shell restyle and clickable prototypes of the pages not built yet follow in the PR after this one (#124); the prototypes live only in the [public demo](decisions.md) (decision 21). Each section says what exists today and what is *(planned)*.

## Who uses it, and where

FerroSpot runs on a headless Pi (NFR-1): nobody sits at the hotspot. People reach the UI from another device on their network, so the UI is designed for these, in order of importance:

| Device | Typical use | Constraints |
| --- | --- | --- |
| **Phone**, 360 px wide and up, often one-handed | Glance at who is on air and whether the hotspot is healthy; fix a problem; first-run setup from the couch | Low-end CPU, weak Wi-Fi (decision 23), thumb reach, no hover, 44 px touch targets |
| **7" kiosk display**, 800 × 480 landscape, often a spare tablet or a second Pi with a browser | Shows `/simple` or the dashboard all day, rarely touched | Only 480 px of height, read from 1–2 m away, must not burn in or need interaction to stay current |
| **Tablet**, 768–1199 px | Dashboard on the desk next to the radio; occasional settings | Touch, landscape or portrait |
| **Desktop or laptop**, 1200 px and up | Setup, settings, logs and troubleshooting | Keyboard and mouse; room for two or three columns |

Operators are licensed hams, not software specialists. They know DMR IDs, talkgroups, reflectors and colour codes; they should not need to know s6, MQTT topics or INI files to run the hotspot.

## Page map

```text
                      ┌──────────────┐
  first start ──────► │ Setup        │ /setup  (no nav; 4 steps; also from Settings)
  (no or bad config)  └──────┬───────┘
                             ▼
┌───────────┬───────────┬───────────┬───────────────────────┬────────────────┐
│ Dashboard │ Activity  │ Links     │ Settings              │ System         │
│ /         │ /activity │ /links    │ /settings             │ /system        │
│           │           │           │  ├ Station            │  ├ Services    │
│           │           │           │  ├ Radio              │  ├ Logs        │
│           │           │           │  ├ Modes              │  ├ Versions    │
│           │           │           │  ├ Networks           │  ├ Host files  │
│           │           │           │  ├ MQTT               │  ├ Resources   │
│           │           │           │  ├ Host files         │  ├ Modem       │
│           │           │           │  ├ Display            │  └ Backup (#12)│
│           │           │           │  ├ Profiles (#43)     │                │
│           │           │           │  ├ Run setup again    │                │
│           │           │           │  └ Advanced (TOML)    │                │
└───────────┴───────────┴───────────┴───────────────────────┴────────────────┘
  /simple  kiosk view: live caller + recent activity, no navigation
```

Five top-level destinations, each a noun a ham would use, ordered by how often they are needed. Everything else is one level below them; nothing is deeper than two levels.

| Page | Route | Purpose | Primary tasks | Built |
| --- | --- | --- | --- | --- |
| **Dashboard** | `/` | Is the hotspot working, and who is on air? | Phone: glance at the live caller and the health summary. Kiosk: watch it. Desktop: overview before changing anything. | Partly: Radio, Services, Last heard, System (#33, #34); live caller #36, Modes/Networks/Radio/DMR tiles #38 |
| **Activity** | `/activity` | Who has been heard, on what, how well | Search a callsign, filter by mode, target or RF/Net, check BER and RSSI of a contact | Skeleton; #39 |
| **Links** | `/links` | What the hotspot is connected to right now | See network login and reflector link state; link or unlink a reflector, change dynamic talkgroups *(needs a runtime API, see [Requirements found](#requirements-found))* | Skeleton; tiles in #38 |
| **Settings** | `/settings` (today `/config`) | What the hotspot is set up to do, saved to `ferrospot.toml` | Change one thing (frequency, network password, startup reflector) with validation and a restart preview; rerun setup | Skeleton; engine #40, pages #125 |
| **System** | `/system` | Is the box healthy, and how do I fix it without a shell? | Restart one service, read its log, check versions and host-file freshness, download a support log, back up | Skeleton; #126, #28, #112, #12 |
| **Setup** | `/setup` | Get a fresh hotspot on the air in five minutes | Station, modem, modes and network, review and apply | Not yet; #127 |
| **Simple view** | `/simple` | A kiosk screen readable across the room | None; it updates by itself | Skeleton; #36 |
| **Profiles** | `/settings/profiles` | Switch between saved configurations | Save the current setup, switch to another | Later; #42, #43 |

Notes on the map:

- **Links vs Settings → Networks.** Links is *runtime*: what is logged in and linked now, and changes that last until the next restart. Settings → Networks is *configuration*: which networks exist, their credentials and the startup reflector, saved to disk. Each page links to the other where the user might have meant it ("To change the startup reflector, go to Settings → Networks").
- **Settings, not Configuration.** "Settings" is the plainer word and matches phones and tablets. `/config` keeps working and redirects to `/settings` *(planned)*.
- **Profiles under Settings.** A profile is a saved set of settings and is switched rarely, so it does not earn a top-level slot. That keeps the phone tab bar at five.
- **Setup is a mode, not a page in the nav.** It replaces the shell (no tab bar, no sidebar) because a half-configured hotspot has nothing useful on the other pages. It opens by itself when `GET /api/v1/config/status` reports no config or an invalid one (#127), and from Settings → Run setup again. Every step can be skipped, and leaving setup lands on the dashboard, which says what is still missing.
- **No dead ends (NFR-11).** Every empty state, error and skeleton page says what to do next and links there.

### Settings sub-pages

Task-oriented, from #125. Each page shows only its own fields, validates as you type and shows what an apply will restart before you save.

| Sub-page | Fields | Restarts |
| --- | --- | --- |
| Station | Callsign, DMR ID, location (grid or lat/long), description, URL | Everything that announces the station |
| Radio | Modem port and type, RX/TX frequency, offsets, power, duplex | MMDVM-Host |
| Modes | One switch per mode, with that mode's options beside it (DMR colour code, slots; YSF options) | The mode's services |
| Networks | DMR networks (BrandMeister, TGIF, others) with masked, write-only passwords; DMR rewrite rules in a readable editor; YSF startup reflector picked from the host files | DMRGateway, YSFGateway |
| MQTT | Embedded or external broker, TLS | Every service |
| Host files | Sources, refresh interval, last refresh and freshness | None |
| Display | Theme (system, light, dark), clock in UTC or local time *(planned)*; stored in this browser only | None |
| Profiles | Later (#43) | Depends |
| Advanced | The raw TOML editor, with the same validation and preview | Depends |

### System sections

From #126, one page with sections in this order (most urgent first), each a tile with its own loading, empty and error state. On a phone the sections are collapsible and the first unhealthy one opens by itself.

1. **Services**: each service's state and uptime (#115, #122), its last message, a *Restart* button (#112) and a link to its log.
2. **Logs**: per-service live log with filter, pause and a download that leaves out secrets (#28).
3. **Modem**: firmware, protocol version, TCXO, recent modem problems.
4. **Host files**: age of each list, last refresh result, *Refresh now* within decision 12's limits.
5. **Resources**: memory and CPU against decision 22's budgets, SD-card write rate.
6. **Versions**: FerroSpot, image digest, each G4KLX program's pinned commit, with a *Copy for a bug report* button.
7. Later, as placeholders: Backup and restore (#12), Sign-in (#10), Updates.

## Navigation

### The pattern

**Bottom tab bar on phones, a side rail on tablets and the 7" kiosk, a labelled sidebar on desktops.** One navigation list in the DOM, laid out by CSS at each breakpoint, so the landmark order, `aria-current` and keyboard path are the same everywhere.

```text
Phone (< 768 px)          7" kiosk / tablet (768–1199 px)    Desktop (≥ 1200 px)
┌───────────────────────┐  ┌──────┬────────────────────────┐  ┌────────────┬─────────────────────┐
│ N0CALL        ● Live  │  │  ◉   │ N0CALL        ● Live   │  │ FerroSpot  │ N0CALL       ● Live │
├───────────────────────┤  │ Dash ├────────────────────────┤  │ N0CALL     ├─────────────────────┤
│                       │  │  ≡   │                        │  │            │                     │
│    page content       │  │ Act. │   page content         │  │ ◉ Dashboard│   page content      │
│    (1 column)         │  │  ⇄   │   (2 columns)          │  │ ≡ Activity │   (2–3 columns,     │
│                       │  │ Links│                        │  │ ⇄ Links    │    max 72 rem)      │
│                       │  │  ⚙   │                        │  │ ⚙ Settings │                     │
├───────────────────────┤  │ Set. │                        │  │ ▣ System   │                     │
│  ◉   ≡    ⇄    ⚙   ▣  │  │  ▣   │                        │  │            │                     │
│Dash Act Links Set Sys │  │ Sys. │                        │  │ Theme ◐    │                     │
└───────────────────────┘  └──────┴────────────────────────┘  └────────────┴─────────────────────┘
```

### Why

| Option | For | Against | Verdict |
| --- | --- | --- | --- |
| **Bottom tabs** (phone) | In thumb reach for one-handed use; every destination visible and one tap away; the current page is always shown; no overlay, focus trap or animation to run on a slow phone | Five items at most; costs about 56 px of height | **Chosen for phones.** Five destinations fit 360 px at 72 px each with labels. |
| **Drawer / hamburger** (phone) | Unlimited items; frees the bottom edge | Hides the destinations, so fewer people find System or Links; two taps per change; needs a modal with focus trap and scroll lock, more script and more to get wrong for screen readers; top-left corner is out of thumb reach | Rejected. |
| **Top nav grid** (phone, today's shell) | No fixed bars | Pushes every page down by about 110 px on a 360 px phone and is at the top, out of thumb reach | Replaced. |
| **Side rail** (tablet, 7" kiosk) | Uses width, which these screens have, instead of height, which an 800 × 480 screen does not | Icons need labels to be understood, so the rail is 5 rem wide | **Chosen for 768–1199 px.** |
| **Labelled sidebar** (desktop) | Room for station identity, labels and tools; scales to Profiles and later multi-radio (#46) | Takes 14 rem | **Chosen for ≥ 1200 px.** |
| **Top bar with tabs** (desktop) | Familiar from Pi-Star | Runs out of room as pages grow; mixes with page tabs | Rejected. |

Labels are always shown, at every size: icon-only navigation fails people who don't know the icons, and screen readers read the label, not the icon.

### Rules

- **Landmarks:** skip link → `header` (banner) → `nav aria-label="Main"` → `main#main`. On phones the nav is fixed to the bottom by CSS but stays before `main` in the DOM, so screen-reader and Tab order match the other layouts. The skip link jumps over it.
- **Current page:** `aria-current="page"` on the active item, shown by the accent colour *and* a filled background bar, never colour alone. A sub-page marks its parent tab current (`/settings/radio` → Settings).
- **Focus:** after in-app navigation, focus moves to the new page's `h1` (as today), so screen readers announce the page and Tab starts from the content. Back and forward do the same.
- **Keyboard:** the nav is a plain list of links in Tab order; no roving tabindex or arrow-key menus to learn. Enter follows the link. Every action has a visible focus ring (`--focus`).
- **Sub-navigation:** Settings and System have their own `nav` (`aria-label="Settings"`, `"System sections"`). Phone: a list page, then a drill-in page with a "‹ Settings" back link at the top. Tablet and desktop: the list on the left of the content and the page on the right.
- **Kiosk (`/simple`):** no header, no nav. One small *Exit* link in a corner (keyboard reachable, 4.5:1 contrast), and the lost-contact banner (#111) still appears, so a frozen screen is never mistaken for a quiet band.
- **Setup (`/setup`):** no nav; a step indicator ("Step 2 of 4: Modem"), *Back*, *Skip* and *Next*, and *Exit setup*.
- **Deep links:** every page and sub-page has its own path, so a bookmark or a link in a bug report opens the same view.

## Global elements

Every page except `/simple` and `/setup` has a top bar (phone, tablet) or a sidebar header (desktop) with the elements below, in this order. They are the same components on every page.

| Element | What it shows | Behaviour | Today |
| --- | --- | --- | --- |
| **Station identity** | The callsign from the config, in monospace (`Callsign`), with "FerroSpot" next to it on desktop | Tapping it goes to the dashboard. No callsign yet: "Not set up" linking to `/setup`. Also in the tab title (`documentTitle`). | Slot exists in `Header`, not wired to data yet |
| **Live state** | A small chip: *Live* (ok), *Reconnecting* (warn), *Not live* (error) | Mirrors the shared connection from #121. The chip is for glancing; the banner below is the message. | Planned with the restyle |
| **Lost-contact banner** (#111, PR #121) | After 2 s without contact: what happened and a next step, with *Try now* | Sticky at the very top of every page, kiosk included, `role="alert"`; goes away by itself and announces "Back in contact" | In PR #121 |
| **Applying changes** | "Applying settings…" / "Restarting DMRGateway…" with the service name | `role="status"` region in the top bar (`serviceActivity.ts`). While it runs, Settings forms are read-only and *Apply* shows progress; when it ends, the page that started it shows the result inline. | Indicator exists |
| **Attention** | A dot and the words "needs attention" on the System nav item when any service, the modem or the host files are unhealthy | Read by screen readers as part of the link ("System, needs attention"). The dashboard's System card also expands and moves to the top (today). | Planned |
| **Theme** | System, light or dark | In the desktop sidebar footer; on phones in Settings → Display. Until Settings exists it stays in the top bar. | Toggle exists |

**Alerts, in order of precedence.** Only one thing shouts at a time:

1. Lost contact with the hotspot: the banner. Data on screen is marked *Not live*.
2. Setup incomplete or config invalid: a banner on the dashboard with *Finish setup* / *Fix settings*.
3. Something unhealthy: the System nav dot and the dashboard System card.
4. The result of something the user did (apply, restart, refresh): inline next to the button that started it, and announced through the status region.

**No toasts.** Messages that vanish by themselves are missed on a phone and hard for screen readers; results stay where the user acted until they act again or leave the page.

## Layout grid

Mobile-first: the base CSS is the 360 px phone; wider screens are layered on with `min-width` queries in `rem`, so browser zoom moves between layouts. A short-screen query handles the 7" kiosk.

| Breakpoint | Width | Navigation | Content columns | Gutter / page padding | Density |
| --- | --- | --- | --- | --- | --- |
| Phone | < 48 rem (768 px) | Bottom tabs, 56 px + safe area | 1 | `--space-3` gap, `--space-3`–`--space-4` padding | Touch: 44 px targets |
| Tablet | 48–75 rem | Side rail, 5 rem | 2 (`auto-fit`, min 22 rem) | `--space-4` | Touch: 44 px targets |
| 7" kiosk | 800 × 480, matched by `max-height: 32rem` and landscape | Side rail; top bar merged into the rail's head | 2 | `--space-3` | Compact: tighter card padding and row spacing, same type size |
| Desktop | ≥ 75 rem (1200 px) | Sidebar, 14 rem | 12-column grid, content max `--content-width` (72 rem); tiles span 4, 6 or 12 | `--space-5` | Comfortable; 32 px targets with a fine pointer |

Dashboard tile spans on the desktop grid *(planned, with #36 and #38)*: live caller 12 (8 when the System card is healthy and folded beside it), Radio 6, Modes 6, Networks 6, Services 6, Last heard 12, System 4 when folded, 12 and first when degraded. On phones the same order, one column, with the live caller first.

Rules:

- **No sideways scrolling of the page** at 360 px or at 200 % zoom. Wide tables become card rows on phones (#39); only a table inside a labelled, focusable region may scroll by itself.
- **Fixed bars never cover content:** `main` gets bottom padding equal to the tab bar plus `env(safe-area-inset-bottom)`, and sticky action bars (Settings' *Review changes*) sit above the tab bar.
- **`/simple`** ignores the grid: one column, `--text-kiosk` callsign, the recent list below, fills the viewport without scrolling at 800 × 480.

## Visual language

The goal is an appliance dashboard: calm surfaces, a few large figures, status colour only where something has a state, and nothing that costs paint time on a slow phone. Everything builds on `web/src/tokens.css`; new tokens are added there, never as literals in component CSS.

### Type

| Token | Size | Use |
| --- | --- | --- |
| `--text-xs` | 0.75 rem | Tab-bar labels, units, captions |
| `--text-sm` | 0.875 rem | Details, help text, table cells on phones |
| `--text-md` | 1 rem | Body, form fields (never smaller, or iOS zooms on focus) |
| `--text-lg` | 1.25 rem | Station identity, sub-page headings |
| `--text-xl` | 1.75 rem | Page `h1`, big figures in tiles (`Stat`) |
| `--text-hero` *(new, 2.5 rem)* | 2.5 rem | Live caller callsign on the dashboard (#36) |
| `--text-kiosk` | 3 rem | `/simple` callsign |

- System fonts only (`--font-sans`, `--font-mono`); no web fonts.
- Callsigns, IDs, frequencies and talkgroups in `--font-mono`; every figure uses `font-variant-numeric: tabular-nums` so changing numbers don't jiggle.
- Tile headings (`h2`) stay small, semibold and uppercase, as today: they label, the data speaks.
- Units are smaller and muted next to the value (`438.800 MHz`, `-63 dBm`).

### Spacing and shape

The 4 px-based scale `--space-1` to `--space-6` is used for every gap, padding and margin. Cards use `--radius-card`, controls `--radius-control`. No shadows, gradients or blur: separation comes from the surface colour and one 1 px border.

### Colour and status tones

| Tone | Means | Examples |
| --- | --- | --- |
| `ok` | Working as intended | Live, Logged in, Linked, Running, On air |
| `warn` | Working, but degraded or needs a look | Reconnecting, high BER, host files old, a call ended by timeout |
| `error` | Not working; the user needs to act | Modem not found, login failed, service stopped, Not live |
| `pending` | Unknown, waiting or not set up | Loading, No messages yet, Not configured, Idle |
| accent | Interactive and selected things only | Links, the current nav item, primary buttons |

- **Never colour alone:** every tone has its icon (`ToneIcon`) and the state in words (`StatusChip`). Accent is never used to mean a status.
- Text/background pairs keep at least 4.5:1 in light and dark (`tokens.css`).
- One status per element: a tile header carries at most one chip, the worst state in it.

### Density per form factor

| | Phone | 7" kiosk | Tablet | Desktop |
| --- | --- | --- | --- | --- |
| Touch target | 44 px | 44 px | 44 px | 32 px (fine pointer) |
| Card padding | `--space-3`/`--space-4` | `--space-3` | `--space-4` | `--space-4`/`--space-5` |
| Status row spacing | `--space-3` | `--space-2` | `--space-3` | `--space-3` |
| Last-heard rows shown on the dashboard | 5 cards | 6 rows | 10 rows | 10 rows |

### Motion

Only opacity and only where it means something: the live dot, skeleton pulse. Both stop under `prefers-reduced-motion`. No layout animations, no transitions on navigation.

## Tile states: loading, empty, error

Every tile has the same four states, built from the tile kit in `web/src/tiles/` (#34, #118). The tile keeps its heading and place in the grid in every state, so the layout never jumps.

| State | When | How it looks | Kit |
| --- | --- | --- | --- |
| **Loading** | No data yet since the page opened | Grey skeleton lines in the shape of the content, `aria-busy`, "Loading…" for screen readers | `Tile loading skeletonLines={n}` → `Skeleton` |
| **Empty** | Data arrived, there is nothing to show | One muted sentence saying why and what will appear, with a link if the user can do something | `p.empty` in the tile body |
| **Stale / data error** | Data stopped arriving or a request failed | Last good data stays, a `warn`/`error` chip in the header (*Not live*, *Couldn't refresh*), a one-line reason and next step | `StatusChip` in `actions` |
| **Crashed** | The tile threw while drawing | Same heading, *Not shown* chip, "This part of the page hit a problem. The rest still works.", *Try again* | `TileBoundary` fallback |

Copy for the current and planned tiles:

| Tile | Skeleton lines | Empty text |
| --- | --- | --- |
| Live caller (#36) | 2 | "Nobody on air. The last caller shows here." then the last caller, muted |
| Radio | 3 | n/a (always has rows; unknown rows are `pending`) |
| Modes (#38) | 1 | "No modes are on. Turn one on in Settings → Modes." |
| Networks (#38) | 2 | "No networks set up. Add one in Settings → Networks." |
| Services | 3 | n/a (the known services are always listed) |
| Last heard | 4 | "No radio activity yet. Calls appear here as they are heard." |
| System | 3 | n/a (always has rows) |

## Component conventions

- **Status:** `StatusChip` for any state, `Stat`/`StatGroup` for figures, `Callsign` for any callsign. Remote-station text in `<bdi>` (PR #119).
- **Buttons:** one primary (accent fill) per view at most, e.g. *Apply*; secondary is outlined; destructive actions (*Restart*, *Restore*) are secondary with error-tone text and always confirm. Labels are verbs that say what happens ("Restart DMRGateway", not "OK").
- **Confirmations:** a native `<dialog>` that says what will happen and for how long ("DMRGateway restarts. DMR is off the air for about 5 s."), with the safe choice focused first. Restarts and applies only; never for harmless actions.
- **Forms:** label above the field, help text below it, the error below that with the error icon and what to do ("Enter a 7-digit DMR ID, e.g. 3100000"). Validate when a field loses focus, then live while the user fixes it. Errors from the server map onto fields (#110, #120). Secrets are write-only: the field shows "Saved (hidden)" and a *Change* button, never the value.
- **Saving settings:** edits collect into a sticky *Review changes* bar ("3 changes · restarts DMRGateway"). Review shows the diff (secrets masked) and the services that restart, then *Apply*. Leaving with unsaved changes asks first.
- **Lists:** bounded on screen (the dashboard shows the last 10; long lists virtualise, #39). Times are relative and tick ("12 s ago") with the absolute time on focus or hover.
- **Messages:** plain language, say what happened and what to do next, no stack traces or internal names (#108, the plain-language check in PR #113). Hardware the UI has not been tried with says "untested" (NFR-10).
- **Prototype marker (demo only):** prototype pages carry a warn-tone "Prototype" chip next to the `h1` and a line saying "Not built yet. Nothing here is saved; this shows the planned page for feedback.", linking to the issue that builds it.

## Requirements found

Interactions in this page map that `docs/requirements.md` and the open issues don't cover yet. They are listed for the maintainer to accept, turn into issues or reject; none is built by #124.

1. **Change links at runtime** (Links page): link or unlink the YSF reflector and add or drop dynamic DMR talkgroups without a config apply, through MMDVM-Host's and the gateways' remote commands (decision 11). No issue covers it; #41 covers only pausing modes.
2. **Station identity from the API:** the header and tab title need the callsign (and DMR ID) without reading the whole config, which returns secrets (#10, #65). Proposed: add them to `GET /api/v1/config/status` or the status snapshot.
3. **`/settings` replaces `/config`**, with a redirect from the old path so bookmarks keep working.
4. **UTC or local time:** hams log in UTC; the UI should show times in either, chosen per browser in Settings → Display.
5. **Kiosk view without sign-in:** once authentication lands (#10), `/simple` and read-only status must keep working on a kiosk that nobody logs in to (a read-only token or a "public status" switch), or the kiosk use case breaks.
6. **Unhealthy-state summary for the nav:** one cheap signal (in the status snapshot) that says whether anything on the System page needs attention, so every page can show the System nav dot without loading the System page's data.
7. **Copy versions for a bug report** (System → Versions): one button that copies FerroSpot's version, image digest, pinned upstream commits and the board, with no secrets.
