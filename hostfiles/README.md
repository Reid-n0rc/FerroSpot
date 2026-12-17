# Bundled host-file snapshot

The image workflow (`.github/workflows/image.yml`) fills this directory from
the `hostfiles-data` branch of
[dvHostFileGeneration](https://github.com/gx1400/dvHostFileGeneration) before building, and the Dockerfile copies it to
`/usr/share/ferrospot/hostfiles/`. On start, `seed-hostfiles` copies it to
`/data/hostfiles/` when that has no snapshot or an older one.

The set is built from DVRef by that repo's publish workflow (decisions 12-14);
the same set is the public site at <https://hostfiles.nz0p.com>. Local builds without
it still work; the gateways then wait for the updater (#11).

Files (all generated, git-ignored here): `reflectors.json` (canonical, schema
`reflectors.schema.json`), `YSFHosts.json`, `P25Hosts.json`, `NXDNHosts.json`,
`M17Hosts.txt`, `manifest.json`, `ATTRIBUTION.txt`, `GENERATED_AT`, plus the
site's `index.html`, `_headers` and `robots.txt`.

Reflector data provided by DVRef — https://dvref.com/ (CC BY 4.0).
