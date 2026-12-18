# Security policy

FerroSpot is pre-release. Until the first tagged release, the API has **no
authentication**: it binds to `127.0.0.1` by default, and must not be exposed
to a network.

## Reporting a vulnerability

Please report vulnerabilities privately via GitHub's "Report a vulnerability"
(Security → Advisories) on this repository rather than in a public issue.

## Design rules

- The container runs as a non-root user under a rootless engine; no
  `--privileged` in normal operation.
- Secrets (network passwords, API keys) stay out of git, logs and backups
  unless the backup is encrypted.
- External data is fetched directly from its upstream over HTTPS where the
  upstream supports it, with size and checksum sanity checks.
- HTTPS (optional, off by default) encrypts the connection; it is not
  authentication. Private keys, ACME account keys and the DNS-01 TSIG secret
  live only in `/data/tls` (mode 0600, directory 0700). They never appear in
  the config file, logs, the API or exports; the TSIG secret can be replaced
  or removed but not read back. Let's Encrypt (or the configured ACME
  directory) is contacted only in ACME mode.
