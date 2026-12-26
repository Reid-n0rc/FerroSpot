# 0021 · Public UI demo

**Decision:** A static demo of the web UI on Cloudflare Pages (`ferrospot-demo`, ferrospot-demo.nz0p.com), deployed from `main`. It fakes the network transport in the browser (`fetch` for `/api/v1/*`, the status `EventSource`) with a deterministic simulated scenario. It never talks to a real FerroSpot, never saves anything, and is `noindex`. The demo code is only in `vite build --mode demo`; CI fails if it reaches the image's bundle. PRs build it but only `main` deploys.

**Why:** People can see and click through the UI, including work in progress, without a hotspot or a container. Faking the transport rather than the app's data layer means #35 and later UI work restructure the client freely, and new screens appear in the demo without demo changes. Backing it with a real instance is ruled out: the API has no login yet and returns network passwords (#10, decision 16). Decided by Hermes, delegated by Derek, 2026-12-17.
