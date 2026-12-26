# 0041 · Listening beyond loopback after login (#81 after #10)

**Decision:** Once an admin account exists, `FSP_LISTEN` may be any address without `FSP_ALLOW_UNAUTHENTICATED_NETWORK` (the server logs that a leftover override can go). Before the first admin, a non-loopback address still needs the override, which now only means "open the first-run setup page to the network": every API route except health needs a login in all cases, and the override no longer opens anything else. Existing installs that set it get the setup-code page on the first visit (NFR-12). The web app's static files load without a session; the live stream ends with its session

**Why:** Hermes (delegate for Derek), 2026-12-19, as Derek asked on #10: login is what made the loopback rule necessary (decision 16, #65), so it ends with an admin; the setup page before that is gated by the log code but still the one unauthenticated surface, so it stays opt-in. Numbered 41: 38 to 40 went to parallel PRs
