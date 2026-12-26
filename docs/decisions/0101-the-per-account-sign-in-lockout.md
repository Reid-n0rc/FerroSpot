# 0101 · The per-account sign-in lockout stays for v0.1 (decided by the team (fs-pm), proposed by fs-analyst, 2026-12-21; revisit with #183)

**Decision:** Decision 37's limits stay as they are: 20 wrong passwords for one account in 15 minutes lock that account's sign-in for the rest of the window, even for the right password. `docs/auth.md` says that anyone who can reach the sign-in page can do this, and that restarting the container clears it (the limits are in memory). With #183 the team decides between slowing sign-in down instead of locking it and exempting an address that has signed in before.

**Why:** Without the account limit, a guesser spread over many addresses meets only the per-address limit. The lockout's cost is that a LAN visitor can keep the owner out 15 minutes at a time; on a hotspot the owner can always restart the container from the host, and it touches no transmit setting. #564 (limits under parallel requests) is a separate fix and doesn't change this.
