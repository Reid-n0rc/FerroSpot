# D-Star

FerroSpot runs D-Star through MMDVM-Host's D-Star mode and F4FXL's
**DStarGateway** (decision 79), which links the hotspot to a reflector
module. D-Star is off by default.

## Config

```toml
[dstar]
enabled = true
module = "B"              # A to E: B on 70 cm, C on 2 m, A on 23 cm
startup = "XRF757 C"      # optional: reflector and module to link at start
reconnect = "never"       # never | fixed | 5 | 10 | 15 | 20 | 25 | 30 | 60 | 90 | 120 | 180
language = "english_uk"   # the gateway's voice announcements
# dplus = true            # REF reflectors: see "Registrations" below
# ircddb = { enabled = true, server = "ircv4.openquad.net" }
```

The gateway's callsign is `station.callsign`, which may have at most 7
characters with D-Star on (the module letter is the 8th). A radio links with
URCALL `XRF757CL` (or the reflector's link command) and unlinks with
`       U`, as on any D-Star gateway.

Rendered files: `DStarGateway.cfg` beside the INI files in
`/run/ferrospot/rendered/`, and MMDVM-Host's `[D-Star]` and
`[D-Star Network]` sections (UDP 20011 on the host side, 20010 on the
gateway side, both loopback). The s6 service is `dstargateway`; it idles
without the file.

## Host files

The gateway's own downloader is compiled out (no vendor proxy, decision 12).
Before it starts, the service runs `ferrospot --dstar-hosts`, which writes
`DExtra_Hosts.txt` and `DCS_Hosts.txt` into `/run/ferrospot/dstargateway/hosts/`
from the DVRef snapshot (`/data/hostfiles/reflectors.json`). DVRef's REF, DCS
and XRF listings are paused, so these lists hold the URF reflectors it lists
with D-Star (`XRF<nnn>` for DExtra, `DCS<nnn>` for DCS). For any other
reflector (an XLX, a REF with `dplus`), put a `NAME address` line in a file
of the same name in `/config/dstar-hosts/` (`XLX_Hosts.txt`,
`DExtra_Hosts.txt`, `DCS_Hosts.txt`, `DPlus_Hosts.txt`); those win over
FerroSpot's.

## Link control

The gateway's remote control listens on `127.0.0.1:4242` only (the image's
build binds it there) with a password `init-mqtt-secret` generates in
`/data/secrets/dstar-remote.pass`. FerroSpot's link provider uses it to link,
unlink and read the link state.

## Registrations

Nothing below is needed for XRF, DCS or XLX linking.

- **DPlus (REF reflectors):** with `dplus = true` the gateway logs in to the
  D-Star trust's server at `dstargateway.org` with the station callsign, and
  REF reflectors accept only callsigns registered there. Off by default.
- **ircDDB (callsign routing):** off by default; it logs in with the station
  callsign and no password.
- **APRS:** off; the gateway's APRS needs a passcode, and FerroSpot plans its
  own APRS-IS client (#236).
