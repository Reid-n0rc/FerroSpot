# 0008 · Simulator + captures

**Decision:** One `ferrospot-sim` tool, built in layers: (1) MQTT traffic synthesis/replay, done; (2) fake modem speaking the MMDVM serial protocol over pty/UDP, done except captures (recording and replaying serial frames, RF calls); (3) audio, scope still open (SX1255 IQ vs browser voice). One JSON Lines capture format (`{"t","kind",...}`; `kind` = `mqtt` and `serial` (one MMDVM frame and its direction, #25) now, `audio` later) shared by generated scenarios, real-hardware recordings and test fixtures. Generated messages are checked against upstream's `schema.json` files at the pinned commits. Layering agreed with Derek 2026-12-16 ("continue work" on the recommendation).

**Why:** Lets UI and stack work proceed without hardware; real captures pin behaviour in tests.
