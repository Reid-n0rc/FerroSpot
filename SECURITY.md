# Security policy

FerroSpot is pre-release. The web UI and every API route except
`GET /api/v1/health` need a login (#10, [`docs/auth.md`](docs/auth.md)): there
is no default password. On first start, FerroSpot prints a one-time **setup
code** to the container log; the first visitor needs it to create the admin
account. The API never returns stored secrets.

- `FSP_LISTEN` binds to `127.0.0.1` by default. Once an admin account exists,
  any address works (decision 41). Before that, an address other than loopback
  needs `FSP_ALLOW_UNAUTHENTICATED_NETWORK=1`, because the first-run setup page
  is then open to the network (it still needs the setup code). Without it the
  server refuses to start and stays down until the container restarts with a
  fixed value (the radio services keep running).
- Loopback is not private on a shared host. The container uses host networking,
  so every local user and every other container with host networking can reach
  the API. They still need to sign in.
- There is no TLS yet (#100): over plain HTTP on a network, the password and
  the session cookie travel unencrypted. Use a TLS-terminating reverse proxy
  for anything beyond a trusted LAN; it should send `X-Forwarded-Proto: https`,
  so the cookie gets `Secure`.

## Reporting a vulnerability

Please report vulnerabilities privately via GitHub's "Report a vulnerability"
(Security → Advisories) on this repository rather than in a public issue.

## Listening beyond loopback

Before the admin account exists, the server refuses an `FSP_LISTEN` address
other than loopback unless `FSP_ALLOW_UNAUTHENTICATED_NETWORK=1` is set (see
above); with the override it starts and logs a warning. Besides the login,
two checks guard the API from web pages in a browser:

- a `Host` allowlist against DNS rebinding: loopback names, the listen address
  and the names in `FSP_ALLOWED_HOSTS`;
- `Origin` and `Sec-Fetch-Site` checks that refuse cross-site requests to
  `/api/*`.

Every request that changes something also needs the session's CSRF token, and
the session cookie is `SameSite=Strict`. Failed logins are rate-limited per
address and per account.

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
