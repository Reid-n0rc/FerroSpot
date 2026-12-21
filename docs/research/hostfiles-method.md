# Research: how hotspots get gateway host files (#431)

Research for #431, 2026-12-20. It compares the ways a hotspot can get the
reflector host files its gateways read (`YSFHosts.json`, `P25Hosts.json`,
`NXDNHosts.json`, `M17Hosts.txt`), measures what each costs on the floor
board (NFR-1), and recommends one. The recommendation was accepted as
**decision 87** (Hermes, delegated by Derek, 2026-12-20). Nothing here is code; the
host-file updater (#11) implements the chosen method.

## The constraint

The maintainer set it on #431 (2026-12-20, through Hermes): "DVRef terms say
that we need to [provide] hosting for the project, can't have individual
clients all phone to dvref." So:

- **Hotspots never call DVRef.** Only project infrastructure does:
  dvHostFileGeneration's CI with its token, or a self-hoster's own
  generator. FerroSpot's CI doesn't either: the image workflow takes the
  snapshot from the `hostfiles-data` branch on GitHub (`image.yml`, step
  *Fetch and verify host-file snapshot*), not from DVRef.
- **The default source is project hosting:** <https://hostfiles.nz0p.com>,
  built by dvHostFileGeneration, with its URL in the config so a self-hosted
  generator can replace it.

That rules out options 1 and 4 as #431 wrote them. They stay in the table
below, because option 1's cost is the cost of rendering on the device from
the site's canonical file too (option 2b).

## Options

1. **Render on the device from DVRef** (decision 12 as written). Ruled out.
2. **Project hosting by default,** URL in config. Two variants:
   - **2a, finished files:** the hotspot downloads the four gateway files
     and checks them.
   - **2b, canonical file:** the hotspot downloads `reflectors.json` and
     renders the gateway files itself with the pinned `dvhostfiles` crate.
3. **Self-hosted generator:** an operator runs dvHostFileGeneration and
   points the URL at it. Works with 2a or 2b.
4. **Hybrid** with DVRef as a fallback. Ruled out (the fallback is DVRef).
5. **Image snapshot only,** refreshed by image updates (the status quo).

## Measurements

All on an Apple M-series Mac (arm64, macOS), Rust 1.100.1, release profile
of each repo (`lto = "thin"`, `codegen-units = 1`, `strip`,
`panic = "abort"`), on 2026-12-20. dvHostFileGeneration at `56aa531`
(2026-12-18); data from its `hostfiles-data` branch, built
2026-12-20T23:48:43Z (YSF 1783, P25 538, NXDN 487, M17 182, URF 162, DMR
networks 200 entries). No request went to DVRef.

**Binary size.** A scratch copy of FerroSpot (origin/main `1ca24ee`) with
`dvhostfiles` as a path dependency and a code path that parses
`reflectors.json` and calls `render::all`, so nothing is optimised away:

| Build | `ferrospot` binary |
|---|---|
| origin/main | 6,519,344 bytes |
| with `dvhostfiles` rendering | 6,586,304 bytes |
| **Delta** | **+66,960 bytes (+1.0 %)** |

Host build only. The aarch64 Linux target isn't installed here, and adding
it is a toolchain install that needs the user's approval, so there is no
cross-built number. The delta should be of the same order on aarch64 Linux,
but that is not measured.

**Dependencies.** `dvhostfiles` needs `anyhow`, `clap`, `schemars`, `serde`,
`serde_json`, `sha2` and `thiserror`. FerroSpot already has every one of
them at the same version (`sha2` through `rust-embed-utils`, `schemars`
through `ferrospot-config`). `cargo tree -e normal` gains exactly one
package, `dvhostfiles` itself, and `Cargo.lock` gains no third-party crate.

**Peak RAM** (`/usr/bin/time -l`, maximum resident set size, three runs
each, all within 1 %):

| Run | Peak RSS |
|---|---|
| `ferrospot --version` (baseline process) | 3.4 MB |
| `ferrospot` parsing `reflectors.json` (2.0 MB) and rendering all four files | 10.9 to 11.0 MB |
| `dvhostfiles render` CLI (also builds the site's index and manifest) | 22.8 to 22.9 MB |

So rendering inside FerroSpot costs about **7.5 MB of transient RSS** for
under 20 ms of wall time on this machine. The `ferrospot` process uses
4.9 MiB on a Zero 2 W today (`resource-budgets.toml`) against a 40 MiB
budget, so the peak fits. The allocator may keep part of that memory after
the render; running it in a short-lived child process (as `--render-only`
already does for INI files) avoids that. Time and RSS on a Zero 2 W are not
measured.

**Output.** The files FerroSpot rendered from the published
`reflectors.json` are byte-identical (`cmp`) to the site's `YSFHosts.json`,
`P25Hosts.json`, `NXDNHosts.json` and `M17Hosts.txt`. Rendering is
deterministic, so 2a and 2b give the gateways the same bytes as long as both
sides run the same crate version.

**Transfer.** Sizes of the 2026-12-20 set (brotli measured locally with
`brotli -c`; the site's own brotli answer for `reflectors.json` was
255,519 bytes):

| File | Bytes | gzip -9 | brotli |
|---|---|---|---|
| `reflectors.json` | 1,999,368 | 246,279 | 155,719 |
| `YSFHosts.json` | 456,719 | 51,336 | 40,669 |
| `P25Hosts.json` | 136,368 | 26,227 | 21,260 |
| `NXDNHosts.json` | 124,333 | 23,567 | 19,181 |
| `M17Hosts.txt` | 5,420 | 2,154 | 1,795 |
| Four gateway files together | 722,840 | 103,284 | 82,905 |

**The site's caching** (one request and one conditional request, with a
User-Agent naming this research, 2026-12-21 03:25 UTC): `reflectors.json`
came back `content-encoding: br`, `cache-control: public, max-age=3600`,
`etag: W/"…"`, `cf-cache-status: DYNAMIC`; the same request with
`If-None-Match` got `304` with an empty body. So conditional GET works
today.

## Upstream terms and practice

Read on 2026-12-20 from public pages. Where a page couldn't be read, that is
said; nothing is filled in from memory.

- **DVRef AUP** (<https://dvref.com/aup/>) **and API guide**
  (<https://dvref.com/docs/api-guide/>): both answered `403 Forbidden` to
  automated fetches, so this research could not read them. What the project
  has on file:
  - Hermes's comment on #431 (2026-12-20) quotes the AUP: "You may copy,
    modify, publish, redistribute, archive, mirror, and build upon the
    data", with credit, and says it asks for caching rather than repeated
    downloads.
  - The maintainer reads DVRef's terms as requiring project hosting
    rather than every client calling DVRef (#431, 2026-12-20).
  - Decision 12 (2026-12-16) recorded an anonymous tier at most once per
    endpoint every 6 h per IP, with burst limits from Cloudflare.

  **Open:** the exact AUP or API-guide sentence that sets the
  project-hosting limit, with its section and date, still has to be copied
  into [host files](../hostfiles.md) by someone who can open the page.
- **hostfiles.nz0p.com** (<https://hostfiles.nz0p.com/>, read 2026-12-20):
  "Fetch each file at most once per hour" (every 6 hours or daily is fine);
  "Send conditional requests (`If-None-Match` / `If-Modified-Since`)"; "Send
  a `User-Agent` naming your software and version", ideally with a callsign
  or contact URL; "Keep your last good copy and carry on with it if a
  download fails"; "Clients that ignore these rules may be rate-limited or
  blocked"; "There is no uptime guarantee". Credit "Reflector data provided
  by DVRef", CC BY 4.0, "Not affiliated with or endorsed by DVRef". The
  repo's README adds that it is a personal tool, with no warranty, support
  or uptime promise, and that formats may change without notice.
- **Cloudflare Pages** (<https://developers.cloudflare.com/pages/functions/pricing/>,
  read 2026-12-20): "On both free and paid plans, requests to static assets
  are free and unlimited." Largest asset 25 MiB; 500 builds a month on the
  free plan (<https://developers.cloudflare.com/pages/platform/limits/>).
- **RefCheck** (<https://hostfiles.refcheck.radio/>, read 2026-12-20): "New
  sign-ups are closed. Existing tokens keep working until the service shuts
  down." Each file at most once an hour (more gets `429`). "This service is
  not designed for client software to pull hostfiles on a massive scale."
  "You must use your own hostfile server for software with large-scale
  client installations." The attribution header in each file "must not be
  altered or removed". The page gives **no shutdown date**; the
  2027-01-01 end in decision 13 could not be confirmed from a public page
  today.
- **Pi-Star:** project-hosted, pre-built files. Its
  `https://www.pistar.uk/downloads/YSF_Hosts.txt` (read 2026-12-20) starts
  "Generated: 2026-12-21 03:17:39 UTC", "By: Pi-Star Host Files",
  "Source: https://dvref.com/api/v2/ysf/reflectors/", "Reflector data
  provided by DVRef". Its change log (<https://www.pistar.uk/downloads/>)
  says host files update daily, that v3.3.2 made the updates depend only on
  Pi-Star's own servers, and that v4.1.3 spread the daily job over a
  random 2-hour window to avoid "spikey server load".
- **WPSD:** "downloads new master hostfiles once a day", at a random time
  each device keeps, never more than once in 24 hours; data from "DVRef or
  its own network" (<https://manual.wpsd.radio/advanced/hostfiles/>,
  updated 2026-12-16). The manual doesn't name the server. A WPSD article
  (<https://w0chp.radio/articles/how-wpsd-hostfiles-work/>) behind a bot
  check couldn't be read; a search summary of it says WPSD's own hostfile
  server pulls from DVRef and RefCheck and publishes scrubbed files. Issue
  #11 records `hostfiles.w0chp.net` as the bundle's host.
- **Other MMDVM tools:** the G4KLX gateways read local files whose names
  and formats are fixed by each gateway; they don't fetch anything
  themselves. A site that serves files under those names
  (`/YSFHosts.json`, …) can be used by any third-party gateway or update
  script with one URL change. Pi-Star's names differ (`YSF_Hosts.txt`).

The pattern is the same everywhere: the project runs one generator against
the registry and serves files from its own host; devices fetch from the
project once a day at a spread-out time.

## Comparison

Fleet numbers assume 10,000 hotspots, a fetch every 6 h, and the worst case
where every fetch downloads (the data changed). "CGNAT" means many hotspots
behind one public address.

| | 1: render from DVRef | 2a: finished files from the site | 2b: `reflectors.json` from the site, rendered on the device | 3: self-hosted generator | 4: hybrid with DVRef | 5: image snapshot only |
|---|---|---|---|---|---|---|
| **Device CPU** | Parse and render, < 20 ms (Mac) | Parse each file to check it | Parse and render, < 20 ms (Mac); Zero 2 W not measured | As 2a or 2b | As 1 and 2 | None |
| **Device RAM** | +7.5 MB transient | A few MB to parse a 457 KB file (not measured) | +7.5 MB transient (measured, peak 11 MB) | As 2a or 2b | As 1 | None |
| **Device disk** | 2.0 MB canonical + 0.7 MB files | 0.7 MB | 2.0 MB canonical + 0.7 MB files | As 2a or 2b | As 1 | 0.7 MB in the image |
| **Binary** | +67 KB, no new crates | Check code only | +67 KB, no new crates | As 2a or 2b | +67 KB | None |
| **Load on DVRef** | Every hotspot, 6 endpoints each | None from hotspots; the generator's 6 requests every 2 h | Same as 2a | One generator per self-hoster | Every hotspot on failure | None |
| **Load on the site** | None | 4 requests a fetch; worst case 160,000 a day, 3.3 GB a day (brotli); mostly 304s | 1 request a fetch; worst case 40,000 a day, 10 GB a day (brotli); mostly 304s | The operator's own server | As 2 | None |
| **CGNAT fan-in** | Breaks DVRef's per-IP anonymous limit | 4 requests per hotspot per window; spread with a per-hotspot offset | 1 request per hotspot per window; spread the same way | Not an issue | Worst of both | None |
| **Freshness** | 6 h | Site build (every 2 h) + up to 6 h | Same as 2a | Operator's choice | As 2 | Image age; days to weeks |
| **Failure modes** | DVRef schema change breaks every hotspot until it updates | Site down or files wrong: last good copy stays. A gateway format change at the site may not match the gateway pinned in an older image | Site down or bad: last good copy stays. Canonical format bump: older images refuse it and keep the last good copy. Gateway files always match the image's pinned gateways | Operator's server is down: last good copy | Complex: two sources, surprises | Stale lists; a deleted reflector stays listed |
| **NFR-3 / AUP** | Breaks the maintainer's constraint | Project mirror of CC BY data, URL in config; fits the AUP quote on file | Same as 2a | Fits; operator follows the AUP | Breaks the constraint | Fits |
| **Operator effort** | None | None | None | Run a generator, set one URL | None | Update the image |

## Narrative

DVRef publishes data, not gateway files, and the maintainer has ruled that
hotspots don't call DVRef. That leaves the project site as the default,
which is also what Pi-Star, WPSD and RefCheck all do. The real choice is what
the site gives the hotspot.

**2a, finished files,** keeps the device simple: download four files, check
them, swap them in. But it ties the hotspot to the site's renderer. If a
G4KLX gateway changes what its parser accepts, the site renders for one
version, and an image pinned to another gateway reads it. FerroSpot already
avoided that for FCS rooms by taking the list from the same pinned commit as
the gateway (decision 55). It also means four requests per hotspot per
fetch, and a self-hoster has to serve four files in the site's layout.

**2b, canonical file,** moves rendering into the image. The renderer then
ships with the gateways it renders for, and is tested with them in
FerroSpot's CI. The measured cost is small: +67 KB of binary, no new crates,
about 7.5 MB of transient RAM, and output identical to the site's. It is one
request per hotspot per fetch, and a self-hosted mirror serves one file.
`reflectors.json` also carries what the UI wants for pickers (names,
descriptions, countries, URF and DMR networks, which have no gateway file).
The costs are more bytes per changed download (256 KB against 83 KB, brotli)
and a dependency on the canonical format: the site must keep a format
version that images in the field understand. Cloudflare Pages doesn't charge
for static requests or bandwidth, so the byte difference matters less than
the request count for rate limits and CGNAT fan-in.

**Option 5** stays as the floor: the image keeps its snapshot from
`hostfiles-data` for the first start and for stations that are offline or
air-gapped. With weekly reflector changes, an image-only station drifts
between updates, so it is not enough on its own.

**Fetching politely.** Every 6 h, at an offset drawn once per hotspot and
kept across restarts (as the talkgroup download does), with
`If-None-Match`/`If-Modified-Since` and the FerroSpot User-Agent used for
RadioID. Back off on failure with ±20 % jitter, honour `Retry-After`, keep
the last good copy. Over 6 h, 1,000 hotspots behind one address average one
request every 22 s, well under the site's suggested rule of 30 requests in
10 s per address, as long as the offsets are spread.

## Recommendation

**Option 2b, with 3 and 5 kept** (accepted as decision 87):

1. The default source is `https://hostfiles.nz0p.com/reflectors.json`, in
   config and overridable. Hotspots never call DVRef.
2. The hotspot renders the gateway files itself with `dvhostfiles` at a
   pinned commit, as a git dependency, so the files match the gateways
   pinned in the same image.
3. Checks before use: the document parses, `format` is one this build
   knows, the licence is still CC BY 4.0, no list drops by more than the
   generator's own limit (25 %), and then an atomic swap with the last good
   copy kept.
4. Every 6 h with a fixed per-hotspot offset, conditional GET, the
   identifying User-Agent, backoff with jitter.
5. The image keeps its snapshot from `hostfiles-data` for the offline first
   start (option 5), and the docs explain option 3.
6. Attribution on the Host files page and in every rendered file: "Reflector
   data provided by DVRef, https://dvref.com/ (CC BY 4.0), modified", and no
   implied endorsement. The crate already writes this header.

**Why:** it meets the maintainer's constraint, it matches what Pi-Star and
WPSD do, it keeps gateway files in step with the image's gateways, it costs
the Zero 2 W little (measured), it is one request per hotspot per fetch, and
it gives the UI the canonical data.

**Asks of dvHostFileGeneration** (its own issues): keep serving each
`format` for a stated time after a new one appears (or put the format in
the path, `/v1/reflectors.json`), say so on the site, and keep
`reflectors.json` at the site root.

**Not measured:** time and RSS on a real Zero 2 W, and an aarch64 Linux
build.

## #11 scope

What #11 implements if decision 87 is accepted:

- A `[hostfiles.reflectors]` source with the site URL as default, `enabled`
  and override, following the pattern of `[hostfiles.talkgroups]`.
- The scheduled fetch above (6 h, per-hotspot offset, conditional GET,
  backoff, `Retry-After`).
- `dvhostfiles` as a pinned git dependency; rendering in a short-lived
  child process; the checks above; atomic swap; last good copy; services
  reload where a gateway needs it.
- The Host files page shows the source, the last good fetch and the credit.
- Tests for every path (NFR-13), with fixtures from `hostfiles-data`, never
  DVRef.
- Docs: the sources table in [host files](../hostfiles.md) marked verified,
  and decision 12 rewritten.

Unchanged: the DMR ID and talkgroup downloads already in #11's scope (#184,
#219), which use their own upstreams.
