# Host files: upstream sources

The lists a hotspot needs (DMR IDs, talkgroups, reflector hosts) and where
FerroSpot gets each of them. Every source is fetched directly from its
upstream by the hotspot, with the URL in the config and overridable, and no
FerroSpot server in between (NFR-3, FR-10). This page is the verified source
table of the host-file updater (#11); a row is only marked verified once
someone has fetched the file, read its format and read the publisher's terms.

## Sources

| List | Upstream | Format | Size (Dec 2026) | Cadence | Terms | Verified | Used by |
|---|---|---|---|---|---|---|---|
| DMR IDs → callsign, first name, city, state, country | `RadioID.net`: `https://radioid.net/static/user.csv` (same file at `https://database.radioid.net/static/user.csv`) | CSV, header `RADIO_ID,CALLSIGN,FIRST_NAME,LAST_NAME,CITY,STATE,COUNTRY`, `\r\n` line ends, ASCII; fields may be quoted (`"La Victoria Aragua"`); `LAST_NAME` is always empty; sorted by ID; no compression offered | 17.2 MB, 320,208 IDs | Regenerated daily from 05:00 UTC; `ETag` and `Last-Modified` on every response, 304 to a conditional GET | [API and Data Use Policy](https://radioid.net/api_use_policy) (18 Nov 2026), see below | 2026-12-19, #184 | FerroSpot's caller names (`dmrids.idx`) and MMDVM-Host's `DMRIds.dat` |
| YSF, P25, NXDN, M17, URF, D-Star reflectors; DMR networks | DVRef anonymous API (`https://dvref.com/api/v2/...`) | JSON envelope with `data`, `_dvref_metadata` | YSF 1774 entries (961 KB) | At most once per endpoint every 6 h | CC BY 4.0, [AUP](https://dvref.com/aup/) | Decision 12 (#11) | Bundled snapshot today; the hotspot fetch is #11 |
| DMR talkgroups (BrandMeister, TGIF) | Not chosen yet | | | | | No (#11) | |

## RadioID.net (DMR IDs)

**Fetch.** `GET https://radioid.net/static/user.csv` with
`User-Agent: FerroSpot/<version> (+https://github.com/gx1400/FerroSpot; <station callsign>)`,
`Accept-Encoding: identity` and, when the copy on disk came from the same
URL, `If-None-Match` with its saved `ETag` and `If-Modified-Since` with its
`Last-Modified`. Daily at 06:00 UTC plus a delay of up to 15 minutes fixed
per process, as RadioID's
[integration guide](https://radioid.net/data-access-guide) asks; a hotspot
with no copy yet fetches 10 to 60 s after it starts. Failures back off from
10 minutes, doubling up to 6 hours, with `Retry-After` honoured on 429 and
503 (up to a day). At most three redirects, each to an `http(s)` URL.

**Checks before a copy is used.** The first line must name `RADIO_ID` and
`CALLSIGN` (anything else, such as RadioID's "Checking your browser" page,
is refused); at most a tenth of the lines may lack a valid ID (1 to
16,777,215) or callsign (letters, digits, `/`, `-`, at most 12 characters);
no line over 4096 bytes, at most 4 million IDs and 256 MiB; and a new list
from the same URL may have at most 10 % fewer IDs than the last one. A copy
that fails a check is dropped and the last good one stays. Both files are
built next to their destination and renamed into place.

**Terms (summary of the 18 Nov 2026 policy, read 2026-12-19).** Anonymous
downloads still work; a free personal key is "recommended" and
"authentication enforcement will be introduced separately at a future
date". Personal use on your own radios and devices is permitted; RadioID
asks free community software to register as a *Community* integration.
Mirroring, republishing, redistributing or bundling the data, competing
directories and commercial use need written permission. Automated clients
must send an identifying `User-Agent` with a contact URL, keep only what
they need and refresh it from the daily file, and public integrations
credit "Callsign data from RadioID.net" with a link. What FerroSpot does
about it:

- Each hotspot downloads its own copy for its own use; FerroSpot publishes,
  mirrors and bundles nothing. The image ships no DMR ID data, so a new
  hotspot has numeric IDs until its first download (unlike the DVRef
  reflector snapshot, decision 12).
- It keeps only what it shows: callsign, first name, city, state and
  country (`LAST_NAME` is empty upstream anyway), and replaces its copy
  daily.
- The detail sheet of a named caller says "Callsign data from RadioID.net"
  with a link, and `DMRIds.dat` starts with a comment naming the source.
- Open: registering FerroSpot as a Community integration with RadioID is
  for the maintainer (decision 39); a setting for a user's own personal
  key comes when RadioID enforces keys, or earlier with #11.

**What is stored** (`/data/hostfiles`, measured with the 2026-12-19 file):

| File | Size | Contents |
|---|---|---|
| `dmrids.idx` | 14.5 MB | FerroSpot's index: records (callsign, name, city, region), sorted IDs, record offsets, callsign keys, the state/country table (layout in `crates/ferrospot/src/dmrid/index.rs`) |
| `DMRIds.dat` | 6.9 MB | MMDVM-Host's ID file: `# <source>` then `ID<TAB>CALLSIGN<TAB>first name` per line |
| `dmrids.json` | < 1 KB | Source URL, `ETag`, `Last-Modified`, ID count, download and check times |

The CSV itself is never stored: it is parsed while it downloads. A changed
file writes about 21 MB once a day; an unchanged one rewrites only
`dmrids.json`.
