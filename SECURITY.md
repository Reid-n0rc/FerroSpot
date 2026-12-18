# Security policy

FerroSpot is pre-release. Until the first tagged release, the API has **no
authentication**: it binds to `127.0.0.1` by default, and must not be exposed
to a network.

## Reporting a vulnerability

Please report vulnerabilities privately via GitHub's "Report a vulnerability"
(Security → Advisories) on this repository rather than in a public issue.

## Listening beyond loopback

Setting `FSP_LISTEN` to an address other than loopback doesn't stop the
server: it starts and logs a warning. Two checks guard the API from web pages
in a browser, but neither is access control:

- a `Host` allowlist against DNS rebinding: loopback names, the listen address
  and the names in `FSP_ALLOWED_HOSTS`;
- `Origin` and `Sec-Fetch-Site` checks that refuse cross-site requests to
  `/api/*`.

Anyone who can reach the port can still read the config, passwords included,
and change it. Keep FerroSpot on loopback, or put it behind a proxy that
authenticates, until it has a login (#10).

## Design rules

- The container runs as a non-root user under a rootless engine; no
  `--privileged` in normal operation.
- Secrets (network passwords, API keys) stay out of git, logs and backups
  unless the backup is encrypted.
- External data is fetched directly from its upstream over HTTPS where the
  upstream supports it, with size and checksum sanity checks.
