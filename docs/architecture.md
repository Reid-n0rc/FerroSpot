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
| `ferrospot` | `crates/ferrospot` | Binary: axum HTTP server; `apply.rs` (config apply), `feed.rs` (MQTT status feed). JSON API under `/api/v1`, the built web UI (`web/dist`, embedded with rust-embed) everywhere else. Listens on `FSP_LISTEN` (default `127.0.0.1:8080`). `host.rs` rejects requests whose `Host` header isn't allowlisted (DNS-rebinding defence): loopback names on the listen port, the listen IP if specific, plus `FSP_ALLOWED_HOSTS` (comma-separated; no port = any port; `*` disables). |
| `ferrospot-sim` | `crates/ferrospot-sim` | Simulator, layer 1 (decision 8): `run` publishes endless seeded DMR/YSF traffic, `replay` publishes a JSONL capture in real time (timestamps rewritten, link events retained, optional topic prefix), `generate` writes a scenario, `check` validates a capture against upstream `schema.json` files. Simulates DMRGateway's network login and YSFGateway's link too; network YSF calls come from the linked reflector. In the image as the s6 service `ferrospot-sim` (`FSP_SIM_SEED`, `FSP_SIM_SPEED`), idle unless `FSP_SIMULATOR=1` (pair with `/usr/share/ferrospot/examples/simulator.toml`, a null-modem config). |
| Web UI | `web/` | React + Vite + TypeScript, built to static files at image build time. One dashboard page: `api.ts` (REST), `feed.ts` (EventSource on `/api/v1/status/stream`, reconnects on its own), `status.ts`/`format.ts` (pure display mapping, unit-tested). |
| G4KLX programs | `upstream/` submodules | MMDVM-Host, DMRGateway, YSFGateway built at pinned commits. Each runs via `run-when-configured`: it waits until its rendered INI exists in `/data/rendered/`. |
| Mosquitto | image package | Embedded broker; only the internal account `fsp-internal` may publish, others read. See README "MQTT". |
| `ferrospot-hostfiles` | `crates/ferrospot-hostfiles` | Host files (decision 12): converts DVRef list responses (YSF, P25, NXDN, M17, URF, DMR networks) record by record into one canonical snapshot, `reflectors.json` (versioned; schema in `reflectors.schema.json`, checked by a test), and renders `YSFHosts.json`, `P25Hosts.json`, `NXDNHosts.json` and `M17Hosts.txt` from it, plus the site files (`site.rs`: index page, manifest with hashes, Pages `_headers`). Gates: per-list entry floors, ≤ 25 % count drop versus the previous snapshot, ≤ 5 % rejected records, licence must stay CC BY 4.0. Bad records are rejected and reported, new upstream fields listed as drift. Only records that pass every read in each gateway's parser are written (one bad record makes the JSON gateways reject the whole file); the files were load-tested with the real gateways. Used by the CI snapshot now and by the hotspot updater (#11) later. |
| Host-file set and public site | `.github/workflows/hostfiles.yml`, `scripts/dvref-fetch.sh`, `crates/ferrospot-hostfiles/src/site.rs` | Every 2 h: fetches the six DVRef lists with the `DVREF_API_TOKEN` secret (requests 30 s apart, `Retry-After` honoured), builds and gates the set, and when its site hash changes (timestamps and volatile fields excluded) force-pushes it as one orphan commit to `hostfiles-data` (bundled by the image workflow) and deploys it to Cloudflare Pages (decision 13; setup and operations in `docs/hostfiles-site.md`). Hotspots never fetch from either. |
| s6 services | `rootfs/etc/s6-overlay/s6-rc.d/` | `mosquitto` first; `ferrospot`, `mmdvm-host`, `dmrgateway`, `ysfgateway`, `ferrospot-sim` depend on it. Oneshot `hostfiles-seed` (before `ysfgateway`) copies the bundled snapshot to `/data/hostfiles` when that has none or an older one. |

## API (current)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/health` | Liveness and version |
| GET | `/api/v1/config` | The config file (TOML, includes passwords: loopback only until #10) |
| PUT | `/api/v1/config` | Apply a TOML config: validate, write, render, restart changed services; returns what changed |
| GET | `/api/v1/status` | Live status snapshot: broker connection, mode, modem, YSF link, per-service last seen, last heard (50) |
| GET | `/api/v1/status/stream` | Server-Sent Events: `status` event with the full snapshot now and after every change (bursts coalesced) |
| GET | `/api/v1/config/schema` | JSON Schema of the config file |
| POST | `/api/v1/config/validate` | Validate a TOML document without applying it (422 with per-field errors) |
| GET | `/api/v1/config/status` | Whether the config file exists and is valid |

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
   the same way from the file on disk, so a hand edit takes effect on restart.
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
4. **Host files.** Each image bundles a DVRef snapshot built in CI
   (`hostfiles.yml`), seeded into `/data/hostfiles` on start. The hotspot's own
   updater, fetching DVRef's anonymous tier and the other upstreams (DMR IDs,
   talkgroups) on a schedule, is still to come (#11); it reuses
   `ferrospot-hostfiles` for the same checks.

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
- CI (`.github/workflows/ci.yml`): rust, cargo-deny, web, lint-misc, gitleaks,
  image smoke test; `CI OK` is the single required check.
- Images (`image.yml`): built by GitHub Actions and pushed to GHCR, then
  scanned.
