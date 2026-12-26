# 0007 · Image registry / Unraid dev deploy

**Decision:** GHCR, built by GitHub Actions (`image.yml`). The Unraid dev/test deploy waits until the GitHub repo and CI exist.

**Why:** Derek's choice over the Forgejo registry: one image source. Notes for the deploy: ports 1883 and 8080 are taken on the Unraid host (set `FSP_MQTT_PORT`/`FSP_LISTEN`); a private GHCR package needs pull credentials on Unraid; the API has no auth yet, so put it behind Traefik + Authelia.
