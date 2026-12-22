# One radio or many: deployment and the single pane of glass

Decision 32 (2026-12-18, Derek; concept by Hermes). This page describes where FerroSpot runs, how several radios come together in one interface, and what that means for the UI today. The detailed design is in #44 (architecture), #45 (fleet feed) and #46 (fleet UI), Phase 4.

## The principle

**Every FerroSpot is complete on its own, and any FerroSpot can also show others.**

1. **Standalone is the default and never loses anything.** An SBC (Raspberry Pi Zero 2 W and up) with an MMDVM or other radio HAT runs the whole stack: G4KLX programs, config API, live feed, web UI. No hub, cloud or second machine is needed, ever.
2. **The same image runs anywhere.** amd64/arm64/armv7 on an SBC, a VM, Docker or Podman on a NAS, or Kubernetes. Without a radio attached it simply has no local radio.
3. **One interface for many radios.** A FerroSpot can add other FerroSpots ("nodes") and becomes a **hub**: one UI to watch, compare and configure all of them.
4. **Radios keep working without the hub.** A node never depends on the hub to stay on the air. If the hub or the link goes away, RF and networks carry on, and the hub shows the node's last known state, clearly marked stale.
5. **A single radio is a fleet of one.** There is one code path: the UI and the feed always deal in radios, and with one radio the fleet layer is invisible.

## Roles

| Role | Where | What runs | Use |
|---|---|---|---|
| **Standalone** | SBC with a HAT | Everything, local UI | The default. Today's FerroSpot. |
| **Node** | SBC with a HAT | Everything, local UI, plus a hub link | A standalone that a hub also shows. Its own UI keeps working. |
| **Hub** | VM, Docker host, Kubernetes, or any node | The UI and API, an aggregator; optionally longer history and storage | Single pane of glass for several nodes. A hub can also have its own radio. |
| **Modem bridge** (experimental) | Tiny device next to a modem | Only a serial-to-network bridge; MMDVM-Host runs on the hub | Where nothing but a bridge fits. Timing-sensitive (duplex DMR); see #44 and NFR-8. Not the recommended path. |

**Recommended:** nodes run the full stack locally and the hub federates them. The hub talks to each node through the same API and live stream the node's own UI uses, so there is no second protocol to keep in sync, and a node's local UI stays usable.

## Connections

Either side can open the connection. It's one link protocol in both cases, and the direction is chosen per node at pairing (amended 2026-12-19, Derek). Once the link is up, it carries the same traffic either way: the hub reads the node's API and live stream and sends changes through the node's API. Only the network path differs.

| Direction | Fits | Node listens on the network? | Hub must be reachable? |
|---|---|---|---|
| **Hub → node** | Radios in a DMZ that can't reach the main network, with the hub on a server VLAN that can reach the DMZ (Derek's setup); any flat LAN | Yes, so it needs login (#10) | No |
| **Node → hub** (outbound link) | A hub in the cloud or on a public address; radios behind NAT or CGNAT (go-kits on LTE, club sites, a friend's house) | **No.** The node can stay on loopback, the smallest attack surface | Yes: public behind a reverse proxy with TLS (#205), or on a VPN |

- **Outbound link:** the node keeps one long-lived WebSocket (or HTTP/2) connection open to the hub's endpoint. The hub's requests and the node's live stream are multiplexed over it, so the node opens no port. It reconnects with backoff and resumes the stream with `Last-Event-ID` (#146), so a dropped link doesn't leave a gap in the hub's history.
- **Only to the user's own hub:** a node dials out only to a hub URL its owner configured at pairing, never to a FerroSpot-run service (NFR-3, no phone-home). A cloud hub is one the user runs.
- **The node stays the authority in both directions.** Pairing starts on the node (a short-lived code). The node issues the hub link credential and pins the hub's TLS identity; for outbound links it pins the hub's certificate before sending anything. It enforces scopes on every request and can revoke the link instantly (decision 33). Whoever dials, a compromised hub can't do more than the node allows.
- **Pairing UI:** the node shows the code and asks how to connect: "the hub will connect to me" (the hub adds the node's address) or "connect to my hub" (the user enters the hub's URL on the node).
- **Overlay networks** (Tailscale, WireGuard) make either direction work everywhere; documented as the easy path for mixed setups.
- **MQTT stays local** to each node (embedded broker). The hub never needs broker access, which keeps decision 16/#65 part C's warnings local too.

## What the hub adds

- Fleet overview, merged activity, map and band view across radios.
- Longer history and statistics: a VM has disk to spare, an SD card doesn't (#93). Nodes keep their short in-memory history; the hub keeps the long one.
- Fleet-wide alerts (node unreachable, modem fault, network login failed, hot CPU).
- Bulk changes: "copy this setting to other radios" (never secrets), shared host-file sources, profiles (#42, #43) applied to several radios.
- Cross-radio checks: frequency collisions and desense between co-located radios, duplicate DMR ID + ESSID, MQTT/topic clashes.

## UI and navigation

### Scope: fleet or radio

The interface always has a **scope**:

- **Radio scope**: everything is about one radio. These are today's pages: Dashboard, Activity, Networks, System, Settings (docs/ux.md), unchanged.
- **Fleet scope**: pages across radios, shown only when there's more than one radio.

### One radio (standalone, or a hub with one node)

Exactly today's UI. No fleet pages, no switcher, no extra click. `/` is the radio's dashboard.

### Two or more radios

- **`/` is the Fleet overview:** a tile per radio and a summary row (radios, on air now, calls in the last hour, alerts). Each tile:
  - name, colour accent, host, hardware;
  - frequency (RX/TX or simplex), enabled modes as chips;
  - live TRX state (TX/RX/idle) and the current caller with target and timer;
  - a heartbeat bar of the last 60 minutes;
  - network links (BrandMeister logged in, YSF reflector linked, ...);
  - health: healthy, a warning, or **node unreachable** (striped, last known values, "since 12:03"). "Node unreachable" looks different from "modem closed" or "network login failed".
- Below the tiles: merged Activity (with a Radio column) and the band view.
- **Clicking a tile opens that radio's own interface** at `/r/<radio>/`: the same Dashboard, Activity, Networks, System and Settings pages as a standalone, scoped to that radio.
- **Navigation (desktop sidebar):** a *Fleet* section (Overview, Activity (all), Map, Band plan, Alerts, Hub settings), a *Radios* list (colour dot, TX indicator, warning mark), and, inside a radio, that radio's own section.
- **Tablets and phones:** the bottom tab bar follows the scope: in fleet scope Overview / Activity / Map / Alerts; inside a radio the usual tabs, with the radio name and a back-to-fleet control in the header. The phone pager (decision 27) pages through fleet tiles in fleet scope.

### Always knowing which radio you're on

Editing the wrong radio is the main risk of a single pane of glass, so radio scope is unmistakable:

- a **colour ribbon** in the radio's accent colour across the top of every radio page, and the accent on the active sidebar entry;
- a **breadcrumb switcher** in the header, `Fleet › Shack duplex ▾`, listing all radios with their state;
- Settings pages say **"Editing: <radio>"**, and the apply preview names the radio and what will restart there;
- the command palette (Ctrl/Cmd K) lists radios and pages per radio ("Go-kit › Networks").

### Settings: where they live

| Setting | Lives on | Edited in |
|---|---|---|
| Station, radio, modes, networks, MQTT, display | The node (its `ferrospot.toml`) | Radio scope; the hub only relays the change and shows the node's validation |
| Hub: users and login, enrolled nodes, history retention, alert routing | The hub | Fleet scope → Hub settings |
| Shared defaults and profiles | The hub, applied to nodes | Fleet scope, then reviewed per radio before applying |

A node's config stays authoritative on the node, so a node works the same with or without its hub.

### URLs

- Radio pages: `/r/<radio>/…` (`/r/pi5/networks`). In single-radio mode the short forms (`/networks`) work and redirect, so links from today keep working.
- Fleet pages: `/`, `/activity`, `/map`, `/bands`, `/alerts`, `/hub`.
- `<radio>` is a stable id chosen at enrollment (the name can change later).

A clickable concept mockup (static HTML, mock data, not product code): [`concepts/fleet-mockup.html`](concepts/fleet-mockup.html). Download it and open it in a browser; switch between "1 radio" and "3 radios" at the top.

## What this means today (before Phase 4)

Current work shouldn't paint the UI or API into a corner:

1. **Per-radio pages get their radio from context,** not from globals: one provider ("current radio") that today always holds the local radio. Routes live under a layout that can later be mounted at `/r/:radio`.
2. **Feed and API types carry a radio identity** where it's cheap to add (an id in the snapshot, history and events), so the fleet feed (#45) multiplexes existing types instead of replacing them. Done in #181: `radio_id` and `radio_name` in the status, `radio_id` in the stream's history and on each `call` event; the id is made once and kept in `/data/radio-id` ([architecture](architecture.md#radio-id)).
3. **Nothing assumes one MQTT broker or one host** outside the node's own backend; the browser only ever talks to the FerroSpot it loaded from.
4. **Settings pages (#125) and first-run setup (#127)** are written as radio-scoped pages, so the hub reuses them unchanged.
5. **Authentication (#10)** is designed with hub enrollment in mind (per-node credentials, scoped tokens), not only a single admin password.

## Not decided here

- Hub history storage (SQLite on the hub's volume is the likely default) and retention.
- The exact enrollment protocol and the remote modem transport (#44).
- Kubernetes packaging (Helm chart or plain manifests) for the hub.
