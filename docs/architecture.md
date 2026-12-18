# Architecture

How FerroSpot is put together. Parts marked *(planned)* don't exist on `main`
yet; see [requirements](requirements.md) for status and the
[decisions](decisions.md) for why things are this way.

## Overview

```
+----------------------------- one container (non-root user `ferrospot`) -----------------------------+
|  s6-overlay v3                                                                                       |
|   +-- ferrospot (Rust: REST API + embedded web UI)                                                   |
|   |     config.toml --validate--> render INI --> /data/rendered/*.ini --> s6-svc restart (planned)   |
|   |     MQTT --> websocket --> dashboard (planned)                                                   |
|   +-- mosquitto (embedded, loopback by default; off in external-broker mode)                         |
|   +-- MMDVM-Host --MQTT--> broker                                                                    |
|   |     +-- [Modem] serial: /dev/ttyAMA0 | /dev/serial/by-id/...                                     |
|   |     +-- [Modem] udp:    127.0.0.1:3334 <--> MMDVM-IQ --SoapySDR--> SX1255 (Phase 3)              |
|   +-- DMRGateway, YSFGateway (Phase 1); P25/NXDN/D-Star/APRS/DAPNET gateways (Phase 2)               |
|   +-- host-file updater (planned, Phase 2)                                                           |
+------------------------------------------------------------------------------------------------------+
  host: overlays (UART / I2S / SPI), udev rules, --network host, device passthrough, rootless engine
```

## Components

| Component | Where | Role |
|---|---|---|
| `ferrospot-config` | `crates/ferrospot-config` | Config model (`model.rs`), TOML loading, validation (`validate.rs`), JSON Schema (schemars), INI writer that rejects control characters (`ini.rs`), INI renderers (`render.rs`: MMDVM-Host, DMRGateway with per-network routing rules, YSFGateway; `render_all` produces only the files for enabled modes). Pure library, golden-file tested. |
| `ferrospot` | `crates/ferrospot` | Binary: axum HTTP server; `apply.rs` (config apply), `feed.rs` (MQTT status feed). JSON API under `/api/v1`, the built web UI (`web/dist`, embedded with rust-embed) everywhere else. Listens on `FSP_LISTEN` (default `127.0.0.1:8080`, warns if non-loopback while authentication is absent). `host.rs` enforces the `Host` / HTTP/2 `:authority` allowlist (DNS-rebinding defence; rejects duplicate `Host` and mismatched authority; a request without `Host` passes, because browsers always send one): loopback names on the listen port (omitted port matches `:80`), the listen IP if specific, plus `FSP_ALLOWED_HOSTS` (comma-separated; no port = any port; `*` disables). |
| `ferrospot-sim` | `crates/ferrospot-sim` | Simulator (decision 8). Layer 1, MQTT traffic: `run` publishes endless seeded DMR/YSF traffic, `replay` publishes a JSONL capture in real time (timestamps rewritten, optional topic prefix; only `*/json` topics unless `--allow-control-topics` adds the control topics; retained only for link events on the gateway topics; at most 64 KiB per line and 100,000 records), `generate` writes a scenario, `check` validates a capture against upstream `schema.json` files. Simulates DMRGateway's network login and YSFGateway's link too; network YSF calls come from the linked reflector. In the image as the s6 service `ferrospot-sim` (`FSP_SIM_SEED`, `FSP_SIM_SPEED`), idle unless `FSP_SIMULATOR=1` (pair with `/usr/share/ferrospot/examples/simulator.toml`, a null-modem config). Layer 2, fake modem: `modem` speaks the MMDVM serial protocol (versions 1 and 2) on a pseudo-terminal (`--link` gives it a fixed path) or over UDP (`--udp`), so MMDVM-Host runs its real modem path without hardware. `--fault` and `--silent-after` reproduce the modem problems MMDVM-Host reports. It is a command-line tool, not an s6 service, and doesn't simulate RF calls yet. FerroSpot's own config reaches it only through the terminal's `/dev/...` path; UDP needs a hand-written MMDVM-Host INI. |
| Web UI | `web/` | React + Vite + TypeScript, built to static files at image build time; the design is `docs/ux.md` (decision 23). No router library: `routes.ts` (route table, pure matching, redirects) and `location.ts` (History API, `useSyncExternalStore`) serve the five sections `/` (dashboard), `/activity`, `/networks`, `/system` and `/settings` (with `/settings/<page>`: station, radio, modes, networks, mqtt, hostfiles, profiles, advanced), plus `/simple` (kiosk view, no chrome) and `/setup` (first-run); `/links`, `/config` and `/profiles` redirect with `replaceState`, other paths get a not-found page. Deep links rely on the server answering every non-API path with `index.html`. **Shell** (`App.tsx`): skip link; `Sidebar.tsx` is one `<nav aria-label="Main">` that CSS lays out as a 220 px sidebar (≥ 1024 px, collapsible to a 64 px icon rail, saved in `localStorage` by `sidebarPrefs.ts`, Settings and the theme toggle at the bottom), an icon rail with tooltips (600–1023 px) or a bottom tab bar (< 600 px); `aria-current` on the section; in-app navigation moves focus to the page's `h1`. The app fills the viewport and scrolls inside `<main>`. **Status bar** (`StatusBar.tsx`, a `banner`, every page but the kiosk view): station callsign slot, Now (idle, or RX green / TX red with mode, caller, target and a running timer that pulses only while active), modem, DMR/YSF link and feed pills, the service-activity status region (`serviceActivity.ts`) and the palette button; on phones Now plus one health pill that opens a sheet with every slot. Its model is derived by the pure `statusBar.ts` from the one SSE stream App opens and shares through `FeedContext` (`feed.ts`). **Command palette** (`Palette.tsx`, Ctrl/Cmd+K or the search button): a modal combobox over sections, settings pages and last-heard callsigns, ranked by `palette.ts`; actions show as "coming soon". Modal surfaces (`Sheet.tsx`, the palette) share `dialog.ts` (Escape, Tab trap, focus restore). Icons are inline SVG adapted from Lucide (ISC, notice in `icons.tsx`). **Dashboard** (`pages/Dashboard.tsx`, cards in `dashboard/cards.tsx`): Now, Activity (recent calls with RF/network filters, a 60-minute heartbeat bar from the pure `dashboard/heartbeat.ts` with a text summary, a detail sheet per call), Radio (modem, mode, RSSI/BER sparklines), Networks, Services, System health (one "All OK" line while healthy, expanded and moved first when degraded). `dashboard/layout.ts` declares each card's variant per device class (`deviceClass.ts`, `matchMedia` at 600/1024 px): desktop is a rearrangeable grid ("Edit layout": pointer-event drag handles, Move up/down, Hide, Reset); phones and tablets get curated, CSS scroll-snap pages that fit the viewport (tab-list dots, previous/next buttons, arrow keys; the last page remembered), with cards left out or compact on phones. Layouts are validated on read and saved per device class in `localStorage`. Design tokens (surfaces page < card < raised, one accent, status tones at 4.5:1, mode hues `--mode-*`, RX/TX, type, motion ≤ 200 ms) are CSS custom properties in `tokens.css`. Dark mode follows `prefers-color-scheme` unless the user picks light or dark: the choice is saved in `localStorage` and set as `data-theme` on `<html>`, and `public/theme-init.js`, a blocking external script (the CSP forbids inline scripts), applies it before the first paint. Cards are built from the tile kit in `web/src/tiles/` (#34), which has no runtime dependencies: `Tile`, `TileBoundary` (one error boundary per card, retries when its `resetKey` changes), `StatusChip`, `Stat`/`StatGroup`, `Sparkline` (geometry in the pure `sparkline.ts`), `Callsign` and `ModeTag` (mode label with its hue). `api.ts` (REST, re-fetched every 30 s and on window focus), `feed.ts` (EventSource on `/api/v1/status/stream`, reconnects on its own), `status.ts`/`format.ts` (pure display mapping, unit-tested). |
| Public demo | `web/src/demo/`, `web/demo/_headers`, `.github/workflows/demo.yml` | `npm run build:demo` (`vite build --mode demo`) builds the same UI with a browser-side fake of the transport: `fetch` for `/api/v1/*` and the status `EventSource` (decision 21). `scenario.ts` makes the hotspot state a pure function of wall-clock time (a 3-minute loop of DMR/YSF calls, a YSF unlink and a simulated modem dropout), so every visitor sees the same thing. Writes are refused (403) and nothing leaves the browser. **Prototypes** (`demo/prototypes/`, docs/ux.md): clickable mocks of screens not built yet, each with a visible "Prototype" marker and a "demo only, nothing was saved" notice on save: Settings (a list that drills down into mock forms per page, credentials masked), System (segmented tabs on phones: services with restart buttons that drive the status bar's activity slot, a paginated log, versions, host files, resources, modem) and the four-step first-run wizard at `/setup`. `main.tsx` loads the demo layer and `App.tsx` lazy-loads the prototypes only when `MODE` is `demo`, so normal builds drop both and keep the placeholder pages (CI checks `web/dist` for the `ferrospot-demo-build` marker). The Demo workflow deploys it on every push to `main` touching `web/` to the Cloudflare Pages project `ferrospot-demo`. |
| G4KLX programs | `upstream/` submodules | MMDVM-Host, DMRGateway, YSFGateway built at pinned commits. Each runs via `run-when-configured`: it waits until its rendered INI exists in `/data/rendered/`. |
| Mosquitto | image package | Embedded broker; only the internal account `fsp-internal` may publish, others read. See README "MQTT". |
| Bundled host files | `.github/workflows/image.yml`, `hostfiles/`, `rootfs/usr/local/lib/ferrospot/seed-hostfiles` | The image workflow bundles the `hostfiles-data` branch of [dvHostFileGeneration](https://github.com/gx1400/dvHostFileGeneration) (the DVRef generator and public site, split out of this repo; decision 14) into `/usr/share/ferrospot/hostfiles/`: `YSFHosts.json`, `P25Hosts.json`, `NXDNHosts.json`, `M17Hosts.txt`, `reflectors.json`. Hotspots never fetch from that branch or the site. |
| s6 services | `rootfs/etc/s6-overlay/s6-rc.d/` | `mosquitto` first; `ferrospot`, `mmdvm-host`, `dmrgateway`, `ysfgateway`, `ferrospot-sim` depend on it. Oneshot `mqtt-secret-init` (before `mosquitto` and `ferrospot`) creates `/data/secrets/mqtt-internal.pass`, the password of the broker's internal account, if there is none. Oneshot `hostfiles-seed` (before `ysfgateway`) copies the bundled snapshot to `/data/hostfiles` when that has none or an older one. |

## API (current)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/health` | Liveness and version |
| GET | `/api/v1/config` | The config file (TOML, includes passwords: loopback only until #10) |
| PUT | `/api/v1/config` | Apply a TOML config (`Content-Type: application/toml`, max 128 KiB): validate, write, render, restart changed services; returns what changed |
| GET | `/api/v1/status` | Live status snapshot: broker connection, mode, modem, YSF link, per-service last seen, last heard (50) |
| GET | `/api/v1/status/stream` | Server-Sent Events: `status` event with the full snapshot now and after every change (bounded burst coalescing, max 32 concurrent subscribers, closes on graceful shutdown) |
| GET | `/api/v1/config/schema` | JSON Schema of the config file |
| POST | `/api/v1/config/validate` | Validate a TOML document (`Content-Type: application/toml`, max 128 KiB) without applying it (422 with per-field errors) |
| GET | `/api/v1/config/status` | Whether the config file exists and is valid (errors redacted; never echoes config contents) |

HTTP hardening: every response carries `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and a strict
`Content-Security-Policy` (`default-src 'self'`, `frame-ancestors 'none'`).
API responses under `/api/v1/*` set `Cache-Control: no-store` and
`Pragma: no-cache` (`Cache-Control: no-cache, no-transform` for SSE). Requests
to `/api/*` enforce browser-origin CSRF checks when `Sec-Fetch-Site` (requiring
`same-origin` or `none`) or `Origin` (rejecting `null` and host/port mismatches
against the validated `Host`) headers are present, and config write/validate
endpoints require `Content-Type: application/toml` (`415` otherwise) with a
128 KiB body cap (`413`). Internal I/O, render, and service-restart error
details are logged server-side and redacted from API responses.

What this means for deployments and clients:

- **Reverse proxies** must pass the browser's `Host` header through unchanged
  (nginx: `proxy_set_header Host $http_host;`). Otherwise `Origin` doesn't match
  `Host` and the browser's writes are refused with `403`. Add the public name to
  `FSP_ALLOWED_HOSTS`.
- **IPv6 addresses** in `FSP_ALLOWED_HOSTS` need brackets: `[2001:db8::1]` or
  `[2001:db8::1]:8080`. An entry without them is ignored with a warning.
- **Clients that write config** must send `Content-Type: application/toml`, e.g.
  `curl -T ferrospot.toml -H 'Content-Type: application/toml' <url>`.

Planned: host-file and backup
endpoints, authentication (required before the API may listen beyond loopback).

## Data flows

1. **Config.** The user edits config through the UI/API (or the TOML file).
   `PUT /api/v1/config` validates and renders everything in memory first, so
   an invalid config changes nothing. It then writes the config and every
   changed file in `/data/rendered/` atomically (mode 0600: they hold
   passwords), removes INI files of disabled modes, and restarts only the
   services whose file changed (`s6-svc -r`, broker first), so no container
   restart and no Docker socket are needed. `/data/rendered/mqtt-mode`
   switches the embedded broker on or off. At startup the server reconciles
   the same way from the file on disk, so a hand edit takes effect on restart. That
   reconcile finishes before the API starts listening. If a write fails, the
   files already changed are rolled back and nothing is restarted. With the
   embedded broker, an empty internal broker password fails the apply.
   Restarts call `/command/s6-svc` with a 10 s timeout per service (3 s at
   startup); one that fails or times out is reported, not fatal.
2. **Status.** MMDVM-Host and the gateways publish to MQTT
   (`<service>/json`, `<service>/log`; prefixed in external mode). The backend
   subscribes to `<prefix>+/json` (embedded broker with the internal account,
   or the external broker from the config; it reconnects after an apply that
   changes the broker), folds DMR/YSF call start/end, mode, modem and link
   events into a snapshot, and pushes it to browsers over Server-Sent Events.
   No log scraping.
3. **Control.** Commands go to `<service>/command` and `display-in` topics,
   which only the internal account may publish on the embedded broker. With
   the embedded broker MMDVM-Host's remote commands are on (decision 11): on
   every (re)connect the feed publishes `modem` to `mmdvm-host/command` and
   reads the reply on `mmdvm-host/response`, so the modem state survives a
   restart of the server. The simulator answers it the same way.
4. **Host files.** Each image bundles the host-file set built by
   dvHostFileGeneration, seeded into `/data/hostfiles` on start. The hotspot's
   own updater, fetching DVRef's anonymous tier and the other upstreams (DMR
   IDs, talkgroups) on a schedule, is still to come (#11); it can use that
   repo's `dvhostfiles` crate as a library for the same checks.

## Storage and runtime

| Path | Contents |
|---|---|
| `/config` | `ferrospot.toml` (source of truth) |
| `/data` | Rendered INI files, broker secrets, host files, logs, last-heard data |
| `/backup` | Backup exports *(planned)* |

Run rootless with `--network host`, the minimal `devices:` for the hardware
profile, `--group-add keep-groups` (dialout/gpio/audio), `cap_drop: ALL` and
`no-new-privileges` (see `compose.example.yaml`).

## Hardware interfaces

- **Serial MMDVM modems** (GPIO hats, USB): UART, usually 115200 baud. Binary
  frames (`0xE0`, length, command, payload): GET_VERSION, SET_CONFIG, SET_FREQ,
  SET_MODE, GET_STATUS polling, per-mode data, ACK/NAK. The modem does RF and
  the physical layer; MMDVM-Host does protocol logic; gateways do networks.
  Pi hats need the full PL011 UART (`disable-bt`) and no serial console.
- **SX1255 / IQ (Phase 3)**: MMDVM-IQ runs the MMDVM firmware as a host process
  and talks to MMDVM-Host over UDP; hardware access through SoapySDR; IQ over
  I2S (Pi as I2S slave), chip set up over SPI. Timing-sensitive.
- **Other devices**: I2C OLED, serial Nextion displays (Phase 4).

## Build and delivery

- `Dockerfile`: cross-compiling stages on the build host (`tonistiigi/xx`)
  for the web UI, the Rust binary, the G4KLX programs and checksum-pinned
  s6-overlay; a small Debian runtime stage. Multi-arch amd64/arm64/armv7.
  The Rust binaries are built with `cargo-auditable` (pinned version), which
  embeds their crate list, so the image scan sees the Rust dependencies.
- CI (`.github/workflows/ci.yml`): rust, cargo-deny, web, lint-misc, gitleaks,
  image smoke test; `CI OK` is the single required check.
- Images (`image.yml`): every run builds an amd64 image and scans it with
  Grype (fixed High or Critical findings fail the run); the job summary lists
  the Rust crates Grype found, and the run fails if they are missing. From
  `main` and `v*` tags the publish job pushes the multi-arch image to GHCR by
  digest only, scans each platform image of that exact digest with the same
  policy, attests its provenance, and only then tags it. A digest that fails
  the scan stays untagged in GHCR. The logic of those steps lives in
  `scripts/image-platforms.sh`, `image-scan.sh`, `image-tag.sh` and
  `check-cargo-crates.sh`; `scripts/test-image-scripts.sh` tests them with
  stub `docker` and `grype` in every image workflow run, since the publish
  job itself only runs on `main` and tags.
