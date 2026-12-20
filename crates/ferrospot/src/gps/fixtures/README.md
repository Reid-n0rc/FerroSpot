# gpsd fixtures

Sessions as a gpsd client sees them, one JSON object per line, for the fake
gpsd in `../tests.rs`.

- The `TPV` and `SKY` lines of `session-3d.jsonl` are the JSON output of
  gpsd's own regression capture `test/daemon/neo-m8n.log.chk` (a u-blox
  NEO-M8N; the first eight fixes), from https://gitlab.com/gpsd/gpsd,
  Copyright the GPSD project, BSD-2-Clause. They include gpsd's real mix: a
  first 2D fix without a time, then 3D fixes, `SKY` reports with the
  satellites and `SKY` reports with only the dilutions of precision. The
  capture's dates are moved to 2034 by gpsd's test harness. `"device"` is
  added to each line, as gpsd sends it to network clients.
- The `VERSION`, `DEVICES` and `WATCH` header lines are written after
  gpsd_json(5), as gpsd 3.25 sends them.
- `session-2d.jsonl` is the same capture with `mode` 2 and the heights
  removed (a receiver that has only a 2D fix).
- `session-qlg2.jsonl` is a live capture (2026-12-19) from the maintainer's
  gpsd 3.27.5 with a QRP Labs QLG2 (NMEA0183, by-id device path): two `TPV`s
  a second, `SKY` reports mostly without `satellites` or `nSat`. Every
  latitude and longitude was moved to the neo-m8n capture's point (keeping
  the jitter), so the fixture holds no real station position.
- `session-nofix.jsonl` is the header, then `TPV`s with `mode` 1 (no fix,
  time only) and the capture's first sky view, in which no satellite is used.
