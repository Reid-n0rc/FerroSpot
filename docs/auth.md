# Authentication, API keys and permissions

This page covers decision 33 (2026-12-18, Hermes as maintainer delegate for Derek), which builds on decision 32 (`docs/fleet.md`). It describes who can do what on a radio (a node) and on a hub, and how people, scripts and hubs prove who they are. It is the design for FR-13 and #10, plus the follow-up issues listed at the end.

## Principles

1. **No open admin, no default password.** First-run setup creates the first admin account. A one-time setup code gates it, so the first device on the LAN can't claim the hotspot (see below).
2. **People log in; machines use keys.** Browsers get sessions. Scripts, integrations and hubs get API keys. There are no shared passwords between machines.
3. **Least privilege, fine-grained.** Every key carries an explicit list of **scopes**. On a hub, a key is also limited to the radios it lists. A key can never do more than the person who made it.
4. **Secrets are write-only.** No scope can read a stored secret back: network passwords, the MQTT password, key hashes. This already holds for the config API; it stays true for every key.
5. **The node is the authority.** A hub acts on a node only through a credential the node issued and can revoke. The node enforces it, whatever the hub claims.
6. **Everything that changes something is audited.** Each record names the key or user, the hub user if there is one, the action and the result.

## Principals

| Principal | How it authenticates | Typical use |
|---|---|---|
| **User** (a person) | Username and password, then a session cookie | The web UI |
| **API key** | `Authorization: Bearer fsp_…` header | Scripts, Home Assistant, Grafana, monitoring, CI |
| **Hub link** | An API key the node issued to one hub at pairing, pinned to the hub's TLS identity | Hub ↔ node (decision 32) |
| **Anonymous** (optional, off by default) | Nothing | A read-only public dashboard on the LAN, if the owner turns it on |

## Sessions (the web UI)

- Passwords are hashed with Argon2id under `/data`. Failed logins are rate-limited per account and per source address.
- The session cookie is `HttpOnly`, `SameSite=Strict` and `Secure` when served over HTTPS (#100). Sessions expire after 12 hours idle and 30 days at most. The session ID changes at login, and logging out ends the session on the server.
- CSRF protection: every request that changes something needs `SameSite=Strict` plus a CSRF token header. Requests authenticated with an API key don't use cookies, so they don't need it.
- The live stream (SSE) uses the session cookie, because `EventSource` can't send headers. API keys never go in URLs or query strings, since those end up in logs.

## First admin: the setup code

On first start with no accounts, FerroSpot prints a **one-time setup code** to the container log and console, for example `Setup code: 7Q4K-M2XD (valid 30 minutes)`. The first-run wizard (#127) asks for it before it creates the admin account. Anyone who can read the logs owns the box anyway, so this proves ownership without a default password. A new code appears on restart while no admin exists.

This answers the two questions on #10. Browsers use sessions and machines use API keys; the first admin is created in first-run setup, gated by the setup code; no password is generated and shown.

## API keys

### Format and storage

- `fsp_<keyid>_<secret>`. `keyid` is 8 characters and public: it is shown in lists and logs. `secret` is 32 random bytes, base64url-encoded. The fixed `fsp_` prefix lets secret scanners catch leaked keys; a gitleaks rule is added to this repo.
- The secret is **shown once** when the key is created. FerroSpot stores only `HMAC-SHA256(server_pepper, secret)`. The secret is random and high-entropy, so a fast keyed hash is enough. The pepper lives in `/data`, outside the config file. Comparisons are constant-time.
- Each key records its name, creator, creation time, **expiry** (default 90 days; "never" must be chosen explicitly and is flagged), scopes, radios (on a hub), optional allowed source addresses (CIDR), last-used time and address, and its revoked state.
- Keys are excluded from backups (#12); after a restore you create them again. Revoking a key takes effect immediately.

### Scopes on a radio (node)

Scopes are `area:action`. Dangerous scopes are marked ⚠ and are never part of a preset except Admin.

| Scope | Allows |
|---|---|
| `status:read` | Health detail, snapshot, live stream (no secrets) |
| `activity:read` | Call history, last heard, positions and messages (#176, #177) |
| `logs:read` | Service logs (already sanitised) |
| `config:read` | `GET /api/v1/config` with secrets masked, preview, diff |
| `config.station:write` | Callsign, IDs, location, description |
| `config.radio:write` | Modem, frequencies, offsets, power (#172) |
| `config.modes:write` | Enable or disable modes and their options |
| `config.networks:write` | DMR networks, YSF and other reflectors, network passwords (write-only) |
| `config.mqtt:write` | Broker settings, including the external-broker acknowledgement (#173) |
| `config.display:write` | OLED and Nextion settings (#148, #149) |
| ⚠ `rf:band_override` | Turn on the band-check override (#172). It needs this scope in addition to `config.radio:write` |
| `services:restart` | Restart a service (#112) |
| `modes:control` | Pause and resume modes at runtime (#41) |
| `hostfiles:refresh` | Refresh host files now (#11) |
| `backup:create` | Download a backup (secrets encrypted, #12) |
| ⚠ `backup:restore` | Restore a backup (equal to admin: it replaces everything) |
| ⚠ `firmware:flash` | Flash modem firmware (#14) |
| ⚠ `system:update` | Image and system updates, reboot |
| ⚠ `auth:manage` | Users, API keys, hub links, security settings |

`config.*:write` scopes are checked **per changed setting**. The config diff (#40) already says which settings a `PUT` changes, so a key with `config.station:write` can change the callsign but gets `403` for a frequency change in the same request. The response lists every setting it refused.

### Scopes on a hub

A hub key has hub scopes, plus radio scopes limited to the radios it lists (`radios: ["pi5", "zero"]` or `*`).

| Scope | Allows |
|---|---|
| `fleet:read` | Fleet overview, merged activity, map, band view, alerts |
| `fleet.history:read` | The hub's long history and statistics, export |
| `fleet.alerts:manage` | Alert rules and where alerts go |
| ⚠ `fleet.nodes:manage` | Enroll and unenroll nodes, rename them, change their colours |
| ⚠ `fleet.config:apply` | Bulk changes and profiles across several radios. Each radio still checks the matching `config.*:write` scope |
| ⚠ `hub.auth:manage` | Hub users, keys and security settings |
| *radio scopes* | Act on the listed radios through their hub links (below) |

### Presets (roles)

Presets give people sensible starting points. When creating a key you can start from a preset and untick scopes.

| Preset | Scopes |
|---|---|
| **Viewer** | `status:read`, `activity:read` (hub: + `fleet:read`) |
| **Monitor** (Grafana, Home Assistant, Uptime Kuma) | Viewer + `logs:read` |
| **Operator** | Monitor + `services:restart`, `modes:control`, `hostfiles:refresh` |
| **Editor** | Operator + `config:read` and every `config.*:write` except the ⚠ scopes |
| **Admin** | Everything |

User accounts get a preset as their role too. A key's effective rights are always **key scopes ∩ the creator's current rights**: if the creator is downgraded or removed, their keys shrink or stop working with them.

## Hub links (decision 32)

1. **Pairing:** on the node, *Settings → Security → Hubs → Pair a hub* shows a pairing code (valid 10 minutes) and the scopes this hub will get. The node's owner chooses them; the default is Viewer + `logs:read` + `config:read`, and "Allow this hub to change settings" adds the `config.*:write` scopes.
2. On the hub, *Hub settings → Nodes → Add* asks for the node's address and the code. The node issues a **hub link** key and **pins the hub's TLS certificate** to it, so the key is useless from anywhere else. The hub stores the key encrypted.
3. **Acting through the hub:** when a hub user changes something on a radio, the hub first checks that user's hub rights for that radio. It then calls the node with the hub link key and an `X-FerroSpot-Acting-User: derek@hub-unraid` header for the audit. The node allows only what the hub link's scopes allow. Effective rights = hub user's rights ∩ hub link scopes.
4. **Revoking:** either side can unpair. Revoking on the node cuts the hub off immediately, even if the hub is compromised.
5. For node → hub connections (decision 32, NAT and remote sites), the node dials out, but the same rules apply: the node still issues and enforces the hub link.

## Audit log

- Logged: logins (success and failure), key creation and revocation, every request that changes something (`PUT`, `POST`, `DELETE`), and band and MQTT overrides. Each record has the time, principal (key ID or user, plus the acting hub user), action, target and result.
- Stored in memory, with a small rotated file under `/data` (about 1 MB, within the SD-card write budget #93). Shown in *System → Security*. Never logs secrets or key secrets.
- Each key shows when and from where it was last used, so stale keys are easy to spot and remove.

## Out of scope

- **MQTT broker access.** API keys don't grant broker access; Mosquitto has its own accounts and ACLs (#173's docs).
- OAuth or OIDC single sign-on for hubs. Possible later, through a reverse proxy (Authelia etc.) or native OIDC on the hub only.
- Per-user permissions inside one node beyond the presets in v0.1.

## Delivery

| Slice | What | Where |
|---|---|---|
| v0.1 | Admin account, setup code, sessions, CSRF, Argon2id, rate limiting, logout; everything requires login except `/health` | #10 |
| Phase 2 | API keys with presets and custom scopes, per-setting config checks, audit log, Security page, gitleaks rule | follow-up issue |
| Phase 2 | Optional anonymous read-only dashboard | follow-up issue |
| Phase 4 | Hub links, pairing, hub scopes, acting-user audit | #44 and the hub issues |
