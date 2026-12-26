# 0011 · MMDVM-Host remote commands

**Decision:** `[Remote Control] Enable=1` in MMDVM-Host.ini **only with the embedded broker**; off with an external broker. On connect the dashboard feed publishes `modem` to `mmdvm-host/command` and reads the reply on `mmdvm-host/response` (same body as the `Modem` message). Derek, 2026-12-16 (#29, option 1 of 3; the others were "always on, document the ACL" and "leave off"). Embedded is the default. With an external broker the README lists every topic that controls the hotspot (`display-in`, `qso-info`, `dynamic`, `command`) and what the readable ones expose, with an ACL example (Derek, 2026-12-16).

**Why:** MMDVM-Host publishes `Modem` only when it opens the modem, so a feed that (re)connects later showed no modem state. On the embedded broker only `fsp-internal` may publish, so nobody else can send commands; on an external broker that depends on the user's ACL (decision 6).
