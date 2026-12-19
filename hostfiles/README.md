# Bundled host-file snapshot

The image workflow (`.github/workflows/image.yml`) fills this directory from
the `hostfiles-data` branch of
[dvHostFileGeneration](https://github.com/gx1400/dvHostFileGeneration) before building, and the Dockerfile copies it to
`/usr/share/ferrospot/hostfiles/`. On start, `seed-hostfiles` copies
`reflectors.json`, the gateway files, `ATTRIBUTION.txt` and `GENERATED_AT` to
`/data/hostfiles/` when that has no snapshot or an older one.

The set is built from DVRef by that repo's publish workflow (decisions 12-14);
the same set is the public site at <https://hostfiles.nz0p.com>. Local builds without
it still work, but nothing waits for the files: YSFGateway has no reflector
list until `YSFHosts.json` appears in `/data/hostfiles/` (it re-reads it
hourly), and the updater that would fetch it (#11) is not built yet.

Files (all generated, git-ignored here): `reflectors.json` (canonical, schema
`reflectors.schema.json`), `YSFHosts.json`, `P25Hosts.json`, `NXDNHosts.json`,
`M17Hosts.txt`, `manifest.json`, `ATTRIBUTION.txt`, `GENERATED_AT`. The
site's `index.html`, `_headers` and `robots.txt` are left out.

The DMR ID database (`dmrids.idx`, `DMRIds.dat`) is not bundled: RadioID.net
doesn't allow redistributing it, so each hotspot downloads its own copy into
`/data/hostfiles/` (decision 39, [docs/hostfiles.md](../docs/hostfiles.md)).

Reflector data provided by DVRef — https://dvref.com/ (CC BY 4.0).
