# Bundled host-file snapshot

The image workflow (`.github/workflows/image.yml`) fills this directory from
the `hostfiles-data` branch before building, and the Dockerfile copies it to
`/usr/share/ferrospot/hostfiles/`. On start, `seed-hostfiles` copies it to
`/data/hostfiles/` when that has no snapshot or an older one.

The snapshot is built by `.github/workflows/hostfiles.yml` from DVRef
(decisions 12 and 13); the same set is the public site. Local builds without
it still work; the gateways then wait for the updater (#11).

Files (all generated, git-ignored here): `reflectors.json` (canonical, schema
`reflectors.schema.json`), `YSFHosts.json`, `P25Hosts.json`, `NXDNHosts.json`,
`M17Hosts.txt`, `manifest.json`, `ATTRIBUTION.txt`, `GENERATED_AT`, plus the
site's `index.html`, `_headers` and `robots.txt`.

Reflector data provided by DVRef — https://dvref.com/ (CC BY 4.0).
