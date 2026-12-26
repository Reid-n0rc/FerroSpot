# 0020 · Integer overflow in release builds

**Decision:** `overflow-checks = true` in `[profile.release]`, with the existing `panic = "abort"`: an overflow stops the process and s6 restarts it. Applies to dependencies too. Hermes, delegated by Derek, 2026-12-17 (#83, option 2 of 3; the others were leaving checks off and turning them on with `panic = "unwind"`).

**Why:** Rust stays memory-safe either way, so the choice is between a wrapped value that silently does the wrong thing and a loud abort that s6 restarts. For a station that routes traffic, wrong but quiet is worse (see #101). The #83 audit found no overflow reachable from outside input, so the risk of a restart loop is small, and the cost of the checks is small.
