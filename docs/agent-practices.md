# Agent practices

Optional advice for people who run AI agents on this repo. None of it is required, and nothing here is a reason to block a PR. It is about how you run your own agents; the rules that bind every contributor are in [`AGENTS.md`](../AGENTS.md) and [methodology](methodology.md).

## Splitting work between subagents

When tackling multi-area audits, large features, or batches of issues with subagents:

1. **Architect first, delegate small:** Map the codebase, open PRs, attack surface, and file boundaries up front, then split work into small, single-purpose tasks with explicit, non-overlapping file ownership (`Expected files`).
2. **Assign narrow domain specialists:** Give each subagent a distinct role (e.g., Config/INI, HTTP API, MQTT/Feed, Web UI, Container/Runtime, CI/Supply Chain) and concrete acceptance criteria. Use read-only subagents for reviews/research and isolated branches/worktrees for parallel implementation.
3. **Sequence into collision-free waves:** Run file-disjoint tasks in parallel; sequence tasks that touch shared files (`main.rs`, `docs/`, `Cargo.toml`, `web/src`) into later waves or hold them behind open PRs.
4. **Actively monitor, verify, and gate:** Check subagent progress during execution and send course-correcting feedback early. Cross-verify findings against source (including pinned `upstream/` submodules, distinguishing FerroSpot bugs from upstream bugs) and confirm all quality gates pass before pushing branches or opening PRs.

## Watchdogs and status reports

A long-running task is anything an agent leaves running while it does other work or waits: a subagent, a background build or test, or a watcher for CI or a merge. Give every one:

- **A watchdog:** something other than the task itself checks that it is still making progress. Set a time limit, record a heartbeat or other visible progress, and treat a missing heartbeat as a failure. A watcher must report its own errors and expiry, not only success, so silence is never mistaken for "still running".
- **Regular status reports:** tell the operator, in the agent's session, at each milestone and about every 15 minutes in between: what is running, what changed, what is blocked, and what is next. Say so plainly when nothing has changed. Comment on the issue or PR only for claims, progress, blockers and handoffs.
- **A response to stalls:** ask a stalled task for its status or restart it once. If it stalls again, stop it and report it to the operator instead of retrying without limit.
- **Clean-up:** stop the task's watchdog and scheduled reports when it ends.

## Local gates on a shared build host

When several agents work on one machine in parallel worktrees, give them one
toolchain setup instead of one per worktree (#256):

- **One cargo target and registry per repo**, as named volumes (`podman run -v
  <repo>-target:/tgt -e CARGO_TARGET_DIR=/tgt -v <repo>-cargo-registry:/usr/local/cargo/registry
  -v <worktree>:/src -w /src ...`). Mount every worktree at the same path
  (`/src`), so the dependencies' build outputs match and only the workspace
  crates rebuild when an agent switches worktrees. Cargo locks the target
  directory, so two runs at once wait for each other instead of corrupting
  it. Measured on the Unraid build host (32 threads), `fmt` + `clippy` +
  `test --workspace`: 37 s in a new target volume, 9 s in the shared one that
  another worktree had built. One target per worktree had grown to 14
  volumes and 57 GB there.
- **The target outside a network share.** A `CARGO_TARGET_DIR` on an Unraid
  user share fails at random (`File exists (os error 17)`), and `npm ci` on
  one sometimes leaves a half-installed `node_modules`. Keep both in volumes
  (`-v <worktree>-node-modules:/src/web/node_modules`) and check `npm ci`'s
  exit status before trusting a test result.
- **One npm cache volume** (`-v <repo>-npm-cache:/root/.npm`, `npm ci
  --prefer-offline`) spares the registry. It didn't change the time there:
  `npm ci` took 2 s with an empty cache and with a warm one.
- **Pick the gates from the diff** ([methodology](methodology.md#which-gates-a-change-needs-locally)):
  a web-only change skips the Rust gates, a docs change runs only gitleaks.
  CI still runs everything.
- **Fewer pushes.** Each push to a PR starts every workflow again: on
  2026-12-19 one push of a web-only PR (#283) cost 57 runner-minutes, 14 of
  them building the same amd64 image four times (#256); its Rust and web
  jobs took under 2 minutes. Push when the gates pass, batch fixes, and merge
  `main` in only as [methodology](methodology.md#merging-main-into-a-branch) says.

## Adversarial PR reviews

Let the depth of a review follow the risk of the change: a typo needs a glance, while a change to parsing, secrets, concurrency or the container deserves an attempt to break it. Places to look:

- **Correctness, edge cases & state machines:** probe boundary values, empty/missing/malformed inputs, off-by-one/overflow/float-to-duration bugs, startup/shutdown ordering, partial-failure/rollback behaviour, backwards compatibility, and upgrades/migrations.
- **Concurrency, reliability & performance:** check for lock/channel deadlocks, race conditions (TOCTOU, concurrent writers, stale overwrites), unbounded maps/queues/buffers/connections, O(N) fan-out amplification, timeouts, reconnection storms, and graceful `SIGTERM` teardown.
- **Security, inputs & blast radius:** assume untrusted inputs at every boundary (HTTP headers, TOML/INI vs. `upstream/` G4KLX C++ parsers, file paths/symlinks, MQTT topics/payloads, shell quoting, browser DOM/SSE); verify no secrets leak via git, logs, errors, `Debug`, CLI argv, or backups; verify least-privilege containment and digest/SHA pinning.
- **Operational ergonomics, UX & maintainability:** check error actionability, operator truthfulness (no stale "live" UI indicators or silent failures), docs/config alignment, unnecessary complexity/dependencies, and clean separation of FerroSpot vs. `upstream/` defects.
- **Regression tests:** check whether the PR adds targeted regression tests covering the failure modes, edge cases, and abuse paths introduced or fixed.
