# 0100 · How security findings are tracked (security model, NFR-15; decided by the team (fs-pm), proposed by fs-analyst, 2026-12-21)

**Decision:** Hardening, crash and denial-of-service findings go in a public issue, written without step-by-step exploit detail, naming the security requirement (SR-n, [security model](../security.md)) they break. A finding that gives access without signing in, discloses a stored secret or changes what the station transmits gets no public issue: it goes to the maintainer, who opens a private GitHub security advisory, and the public issue follows the fix. `SECURITY.md` says the same.

**Why:** Public issues let contributors such as Reid pick up hardening work and keep it visible, and the first audit's findings (#564 to #568) are of that kind. The three private classes are the ones where a public write-up before the fix would put hotspots, network logins or a licence at risk, and only the maintainer can open an advisory.
