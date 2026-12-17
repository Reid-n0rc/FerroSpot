# Bundled host-file snapshot

The image workflow (`.github/workflows/image.yml`) fills this directory from
the `hostfiles-data` branch before building, and the Dockerfile copies it to
`/usr/share/ferrospot/hostfiles/`. On start, `seed-hostfiles` copies it to
`/data/hostfiles/` when that has no snapshot or an older one.

The snapshot is built by `.github/workflows/hostfiles.yml` from DVRef
(decision 12). Local builds without it still work; YSFGateway then waits for
the updater (#11).

Files (all generated, git-ignored here): `reflectors.json` (canonical, schema
in `crates/ferrospot-hostfiles/reflectors.schema.json`), `YSFHosts.json`,
`ATTRIBUTION.txt`, `GENERATED_AT`.

Reflector data provided by DVRef — https://dvref.com/ (CC BY 4.0).
