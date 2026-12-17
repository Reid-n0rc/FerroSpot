# FerroSpot: baseline decisions

Decided with Derek on 2026-12-16. Source brief: `OpenHotspot-Handoff.md` (OpenHotspot was the working title; the project is FerroSpot, repo `gx1400/FerroSpot`).

| # | Topic | Decision | Why |
|---|---|---|---|
| 1 | Rootless | Rootless podman/Docker on the host **and** a non-root user in the image | Contains both container escapes and app bugs. Devices pass via `--group-add keep-groups` (dialout/gpio/audio); `--network host` works rootless. Real-time scheduling for the SX1255/IQ path is a documented opt-in exception for that profile only (Phase 3). |
| 2 | Packaging | One multi-arch image, **single container**, s6-overlay v3 running every service as the same non-root user. Each service's run script stays mode-neutral, so a service (likely MMDVM-IQ, for the real-time exception) can be split into its own container later. | Revised from multi-container the same day. The config API restarts services with `s6-svc` inside the container, so it never needs the engine socket. It already renders every INI and so holds every secret, which means separate containers added little isolation. One container also means one `docker run`, one Unraid/Portainer template and one backup target. Cost: every service sees every passed-through device. |
| 3 | License | GPL-3.0-or-later | Matches the MMDVM / Pi-Star / WPSD ecosystem; keeps forks open. Bundled G4KLX binaries (GPLv2) need a corresponding-source offer. |
| 4 | Stack | Rust backend (axum + tokio + serde/schemars); React + Vite + TypeScript frontend, built to static files and embedded in the Rust binary | Low, predictable memory on SBCs; no Node at runtime; API-first. npm Dependabot updates grouped, plus npm audit in CI. |
| 5 | Phase 1 hardware | GPIO MMDVM hat (MMDVM_HS_Hat / ZUMspot style) on a Pi 4/3 | Most common hotspot; exercises the UART, GPIO reset and Bluetooth-overlay host prep. Other hardware is labelled "untested" until tested. |
| 6 | MQTT | Embedded Mosquitto is the default, bound to `127.0.0.1` (`FSP_MQTT_BIND`/`FSP_MQTT_PORT` override). Default ACL: only the internal service account publishes, everyone else reads; users can supply their own ACL and password file, and the internal account is always appended. Opt-in `external` mode connects every service directly to the user's broker with credentials and a topic prefix; the user owns auth/ACLs there. | Current G4KLX programs log only to MQTT and take commands on `<service>/command`, so the bus is also a control plane: protect it by default. Direct external mode (not a bridge) was Derek's choice for simplicity; the G4KLX programs can't do TLS, which is documented. |
| 7 | Image registry / Unraid dev deploy | GHCR, built by GitHub Actions (`image.yml`). The Unraid dev/test deploy waits until the GitHub repo and CI exist. | Derek's choice over the Forgejo registry: one image source. Notes for the deploy: ports 1883 and 8080 are taken on the Unraid host (set `FSP_MQTT_PORT`/`FSP_LISTEN`); a private GHCR package needs pull credentials on Unraid; the API has no auth yet, so put it behind Traefik + Authelia. |
| 8 | Simulator + captures | One `ferrospot-sim` tool, built in layers: (1) MQTT traffic synthesis/replay, done; (2) fake modem speaking the MMDVM serial protocol over pty/UDP; (3) audio, scope still open (SX1255 IQ vs browser voice). One JSON Lines capture format (`{"t","kind",...}`; `kind` = `mqtt` now, `serial`/`audio` later) shared by generated scenarios, real-hardware recordings and test fixtures. Generated messages are checked against upstream's `schema.json` files at the pinned commits. Layering agreed with Derek 2026-12-16 ("continue work" on the recommendation). | Lets UI and stack work proceed without hardware; real captures pin behaviour in tests. |
| 9 | Tracking | Features, bugs and development tasks are GitHub issues in this repo; roadmap phases are milestones; open design questions are `decision` issues whose outcome lands here. Details: [methodology](methodology.md). | Derek, 2026-12-16: one visible place for planned and in-progress work, linked from PRs (`Closes #N`). |
| 10 | Documentation and UI review | `docs/` holds requirements, architecture, decisions, methodology and host prep, linked from the README and updated in the same PR as the change. UI screenshots (desktop + phone) live in `img/screenshots/`, refreshed with `scripts/screenshots.sh` in every PR that changes the UI. | Derek, 2026-12-16: reviewable design and UI without running the stack; screenshot diffs show in PRs. |
| 11 | MMDVM-Host remote commands | `[Remote Control] Enable=1` in MMDVM-Host.ini **only with the embedded broker**; off with an external broker. On connect the dashboard feed publishes `modem` to `mmdvm-host/command` and reads the reply on `mmdvm-host/response` (same body as the `Modem` message). Derek, 2026-12-16 (#29, option 1 of 3; the others were "always on, document the ACL" and "leave off"). Embedded is the default. With an external broker the README lists every topic that controls the hotspot (`display-in`, `qso-info`, `dynamic`, `command`) and what the readable ones expose, with an ACL example (Derek, 2026-12-16). | MMDVM-Host publishes `Modem` only when it opens the modem, so a feed that (re)connects later showed no modem state. On the embedded broker only `fsp-internal` may publish, so nobody else can send commands; on an external broker that depends on the user's ACL (decision 6). |

## Clean-room rules
- WPSD Palisade RE (`gx1400/hamradio_dashboard_re`): facts, workflows and features only. **No code reference.**
- WPSD classic (archive `/opt/data/work/archive/w0chp/WPSD-Dev`, GPLv2/v3): reference for sources, file formats and network APIs. Don't copy code.

## Facts gathered so far
- Classic WPSD does **not** fetch host files from their upstreams: `wpsd-hostfile-update` downloads one bundle (`wpsd-hostfiles.tar.bz2` + `hostfile-checksums`) from `https://hostfiles.w0chp.net`. The real upstream table has to be built and verified independently.
- Network APIs called directly by classic WPSD:
  - BrandMeister: `api.brandmeister.network` v1.0 + v2 (`wpsd-bmapi`)
  - TGIF: `tgif.network` sessions API (`wpsd-tgifapi`)
  - DAPNET: `hampager.de/api` (`wpsd-dapnetapi`)

## Baseline CI (to scaffold)
- Dependabot: cargo, npm (grouped), github-actions, docker.
- Lint: `cargo fmt --check`, `clippy -D warnings`, eslint/tsc, hadolint, shellcheck, actionlint.
- Tests: `cargo test`, frontend unit tests, required to merge.
- Supply chain: `cargo-deny` (advisories + licenses), `npm audit`, gitleaks, image vulnerability scan.
- Multi-arch image build (amd64, arm64, armv7).
