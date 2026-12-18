# Security policy

FerroSpot is pre-release. Until the first tagged release, the API has **no
authentication**: it binds to `127.0.0.1` by default, and must not be exposed
to a network.

- With any other address in `FSP_LISTEN`, the server refuses to start and stays
  down until the container restarts with a fixed value (the radio services keep
  running). Setting
  `FSP_ALLOW_UNAUTHENTICATED_NETWORK=1` overrides that. Use it only behind a
  proxy that does its own authentication, and make sure nothing can reach
  FerroSpot's port without going through that proxy.
- Loopback is not private on a shared host. The container uses host networking,
  so every local user and every other container with host networking can reach
  the API, which returns the stored passwords and can change the config. Only
  real authentication fixes that (#10).

## Reporting a vulnerability

Please report vulnerabilities privately via GitHub's "Report a vulnerability"
(Security → Advisories) on this repository rather than in a public issue.

## Listening beyond loopback

Without `FSP_ALLOW_UNAUTHENTICATED_NETWORK=1`, the server refuses an
`FSP_LISTEN` address other than loopback (see above). With the override it
starts and logs a warning. Two checks guard the API from web pages in a
browser, but neither is access control:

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
- The G4KLX programs read passwords from their INI files. FerroSpot renders
  those files into `/run/ferrospot/rendered`, readable only by the service
  user, and never into `/data`. `/run/ferrospot` is in memory if a tmpfs is
  mounted on it or on `/run` (as in `compose.example.yaml`), and otherwise a
  private directory in the container's `/dev/shm`. If neither is in memory, FerroSpot refuses to render
  and the radio services stay idle. A host with swap can still write tmpfs pages
  to disk: turn swap off or encrypt it if that matters to you.
- `/config/ferrospot.toml` holds the same passwords in plain text (mode 0600).
  Protect it, and any copy you make of `/config`.
- External data is fetched directly from its upstream over HTTPS where the
  upstream supports it, with size and checksum sanity checks.
