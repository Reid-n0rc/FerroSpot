# 0014 · Host-file generator in its own repo

**Decision:** The DVRef generator (`crates/ferrospot-hostfiles`, now the `dvhostfiles` crate), its publish workflow, `scripts/dvref-fetch.sh` and the site runbook moved to [gx1400/dvHostFileGeneration](https://github.com/gx1400/dvHostFileGeneration), with its own secrets (`DVREF_API_TOKEN`, `CLOUDFLARE_API_TOKEN`, variable `CLOUDFLARE_ACCOUNT_ID`). FerroSpot's image workflow bundles that repo's `hostfiles-data` branch; the on-hotspot updater (#11) can depend on the crate. Decision 13's site, domain and rules are unchanged (there: D2). Derek, 2026-12-17.

**Why:** The site serves every MMDVM user, not only FerroSpot; its own repo gives it its own issues, history and secrets, and keeps FerroSpot's CI and image free of the site's deploy steps.
