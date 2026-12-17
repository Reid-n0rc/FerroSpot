# FerroSpot Style Guide

Conventions for keeping code, scripts, configuration, commits, and documentation consistent across human and agent contributions. Follow this guide alongside [`AGENTS.md`](../AGENTS.md) and [`methodology.md`](methodology.md).

---

## Core principles

- **Small, focused changes:** Prefer one PR per issue with minimal, purposeful diffs. Avoid drive-by refactors unrelated to the task.
- **Minimal dependencies:** Use the standard library or existing workspace crates/packages before adding a new dependency. Every Rust dependency must comply with [`deny.toml`](../deny.toml) (GPL-3.0-or-later compatible licenses, crates.io only, no wildcards, no yanked/vulnerable/unsound crates).
- **Fail closed & defend boundaries:** Validate untrusted input at every trust boundary (HTTP headers/bodies, TOML/INI, filesystem paths, MQTT payloads/topics, shell variables, browser SSE/DOM).
- **No secret leakage:** Never commit secrets, and never expose credentials in logs, HTTP error strings, `Debug` output, CLI argv (`/proc/<pid>/cmdline`), or unencrypted exports.
- **No phone-home / clean room:** Zero external CDNs, analytics, or vendor proxies; never copy, paraphrase, or translate code from WPSD or reverse-engineering notes.

---

## Rust (`crates/`)

- **Formatting & toolchain:** Use the pinned toolchain in [`rust-toolchain.toml`](../rust-toolchain.toml) and default `cargo fmt --all` formatting (no custom overrides).
- **Safety & lints:**
  - `unsafe_code = "forbid"` workspace-wide — do not introduce `unsafe`.
  - Pass `cargo clippy --workspace --all-targets -- -D warnings` (workspace enables `clippy::pedantic` and `unwrap_used = "warn"`).
  - Never call `.unwrap()` or `.expect()` in production/runtime paths; handle errors explicitly. Both are allowed only in `#[cfg(test)]` (see [`clippy.toml`](../clippy.toml)).
  - Prefer checked arithmetic (`checked_add`, `try_from`, `Duration::try_from_secs_f64`) on external/untrusted numbers and floats.
- **Error handling:**
  - Libraries (`ferrospot-config`) return typed `thiserror` enums with actionable, secret-free `Display` messages.
  - Binaries (`ferrospot`, `ferrospot-sim`) use `anyhow` at top-level boundaries, logging full internal errors via `tracing` and returning sanitized messages to HTTP clients.
- **Serialization & secrets:**
  - Put `#[serde(deny_unknown_fields)]` on every TOML/config struct and enum.
  - Implement `std::fmt::Debug` manually on any struct/enum holding passwords or tokens, printing `"<redacted>"` (and add a unit test asserting secrets never appear in `{:?}`).
  - Never expose raw `toml::de::Error::to_string()` snippets (which reproduce raw source lines) on status/API responses; use `err.message()`.
- **Config & INI rendering:**
  - Every generated G4KLX INI file must go through `ferrospot_config::ini` (rejecting control characters, invalid sections/keys, and lines approaching G4KLX's 500-byte `fgets` buffer, and quoting values as required by `Conf.cpp`).
  - Keep golden INI fixtures under `crates/ferrospot-config/tests/golden/` in sync (`UPDATE_GOLDEN=1 cargo test`) and review every golden diff line by line.
- **Concurrency & I/O:**
  - Do not block Tokio worker threads with synchronous filesystem I/O, `s6-svc` subprocesses, or large TOML parses (`spawn_blocking` + bounded timeouts).
  - Write sensitive files atomically using unique temp filenames opened with `.create_new(true).mode(0o600)` (`O_EXCL`) and fd-based permissions before writing.
  - Wire shutdown signals cleanly so streaming handlers (e.g., SSE) terminate on `SIGTERM`.
- **Documentation & tests:**
  - Use module doc comments (`//!`) and concise `///` comments on public items; keep domain identifiers in `clippy.toml`'s `doc-valid-idents` list rather than scattering `#[allow]`.
  - Place unit tests in `#[cfg(test)] mod tests` at the bottom of the module they exercise, and integration/golden tests in `tests/`. Every bug fix or security hardening PR must include targeted regression tests.

---

## Web frontend (`web/`)

- **Stack & compiler settings:** React 19, TypeScript (strict bundler config in [`tsconfig.app.json`](../web/tsconfig.app.json): `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`), Vite, and `oxlint --deny-warnings`.
- **Architecture:**
  - Keep display mapping, formatting, and runtime payload validation in pure `.ts` modules (`status.ts`, `format.ts`, `feed.ts`, `api.ts`) so they are unit-tested independently of React components.
  - Keep components small, accessible (semantic HTML, ARIA roles/labels where needed), and responsive across desktop and mobile viewports.
- **Security & resilience:**
  - Never use `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or unvalidated dynamic `href`/`src` attributes.
  - Validate untrusted JSON from REST and SSE at runtime rather than relying solely on TypeScript `as T` casts; malformed events must never white-screen the UI.
  - Use system font stacks and local assets only — no external CDNs, fonts, or scripts.
  - Bound rendered lists and isolate high-frequency timers (e.g., 1 Hz clocks) to leaf components.
- **Testing & screenshots:**
  - Test logic and components with Vitest + Testing Library (`npm test`), and verify `npm run lint` and `npm run typecheck`.
  - Refresh `img/screenshots/` with `scripts/screenshots.sh <image>` in any PR that changes the rendered UI.

---

## Shell scripts, s6-overlay & Dockerfile (`rootfs/`, `container/`, `scripts/`, `Dockerfile`)

- **POSIX `sh` by default:** Use `#!/bin/sh` with `set -eu` for runtime scripts (`rootfs/`, `scripts/`, `container/`) so they work cleanly in minimal Debian/s6 environments without requiring Bash.
- **`shellcheck` clean:** Every shell script (and inline workflow `run:` block) must pass `shellcheck` with zero warnings.
- **Safe quoting & file operations:**
  - Always double-quote variable expansions (`"$var"`) and use `--` before file arguments (`mv -f --`, `cat --`).
  - Never interpolate untrusted inputs into `sh -c "..."`, `eval`, or bare `expr`; pass arguments positionally (`sh -c '...' _ "$arg"`) and validate inputs explicitly.
  - Never pass passwords or tokens in process CLI argv (visible in `/proc/<pid>/cmdline`); use `0600` files under `umask 077` or stdin/shell builtins.
  - Use `mktemp` (`O_CREAT | O_EXCL`) for temporary files and refuse symlinks on target paths.
- **s6-overlay services:** Follow existing `s6-rc.d/<service>/{type,run|up,dependencies.d/}` and `user-bundles.d/user/contents.d/` conventions. Executable scripts in `rootfs/usr/local/lib/ferrospot/` must be mode `0755`.
- **Container & Dockerfile:**
  - Pass `hadolint` per [`.hadolint.yaml`](../.hadolint.yaml).
  - Pin every `FROM` base image by both tag and `@sha256:` digest, and verify downloaded archives (e.g., `s6-overlay`) by SHA-256 before extracting.
  - Keep the runtime image non-root (`USER`), free of `--privileged`, free of SUID/SGID binaries, and free of build tools.
  - Compile bundled C/C++ upstream binaries (`upstream/`) with full hardening flags and strip debug symbols.

---

## CI workflows (`.github/workflows/`)

- Pin every GitHub Action by full 40-character commit SHA with the version tag in a trailing comment (e.g., `# v7.0.1`), and pin any container image run inside CI by tag + `@sha256:` digest.
- Declare minimal explicit `permissions:` at workflow and job levels (`contents: read` or `{}` by default).
- Set `persist-credentials: false` on `actions/checkout`.
- Never interpolate `${{ github.event.* }}` into shell `run:` strings (pass via `env:` or use `actions/github-script` with `context.payload`), and never check out untrusted PR code in `pull_request_target` workflows.

---

## Git, PRs & documentation

- **Branches:** Branch from `main` using descriptive prefixes (`feat/...`, `fix/...`, `docs/...`, `chore/...`). Never push to `main` and never merge unless delegated.
- **Commits:** Short, imperative subject line scoped to the area (`area: what changed` or `type(scope): what changed`, e.g., `fix(config): cap INI line length below 500 bytes`), with a concise body explaining *why* when non-obvious and `Closes #N` when resolving an issue.
- **Pull requests:** Follow [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md), include `Closes #N`, verify all quality gates honestly, and label any hardware-untested behavior `untested`.
- **Documentation prose:** Keep `docs/` direct, concise, and factual — state what exists vs. what is *(planned)*, reference requirement IDs (`FR-N`, `NFR-N`) and decision numbers, and update the relevant doc in the same PR as the code change.
