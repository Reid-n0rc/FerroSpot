# 0017 · API browser security

**Decision:** No page may frame the UI (`X-Frame-Options: DENY`, CSP `frame-ancestors 'none'`). API requests with a `Sec-Fetch-Site` other than `same-origin` or `none` are refused, including `same-site`, as is any `Origin` that doesn't match `Host`. Writing or validating config needs `Content-Type: application/toml`. Requests without a `Host` header pass. The hotspot's own host name and `<name>.local` are allowed by default (amended by decision 127, #444). Hermes, delegated by Derek, 2026-12-17 (#73).

**Why:** The API has no login yet (#10), so a page open in the user's browser must not be able to read or change the config. Other sites on the same domain are no more trustworthy than foreign ones, and a TOML content type can't be sent by a plain HTML form. Framing can become an opt-in if someone needs it; the API is pre-1.0, so requiring a content type breaks no stable client.
