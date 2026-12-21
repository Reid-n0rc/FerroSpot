# Rig test: the CW ID timer (decision 92)

What it checks: with the CW ID timer (#382), the gaps between CW IDs on a
busy channel stay within the interval, and no ID cuts a call or its hang
time. The automated tests prove the decisions against the simulator; this
checks what the rigs actually transmit.

**Derek's go is given** (2026-12-21, ~05:30 CST, on #382). The check runs
after the timer's PR merges and the rigs update. Frequencies, power and
callsign stay as they are; only *when* the CW ID is sent changes.

## Test beds

| Rig | Mode | Frequency |
|---|---|---|
| rig-pi5 | DMR | 438.650 MHz |
| rig-zero | YSF | 438.750 MHz |

Both with `[station.cw_id] enabled = true`, `interval_min = 10`, the
embedded broker and a serial modem.

## Steps

1. Update both rigs to the image with the timer; confirm the log shows
   `cw_id: timer on`.
2. Link each to a busy talkgroup or reflector, so calls follow each other
   with short gaps.
3. Record RFWatch's decoded CW ID times on both channels over a few hours
   with traffic, and the calls' start and end times.
4. From the container log, note each `cw_id: no CW ID for ...` line (an ID
   the timer asked for), each `cw_id: the CW ID was cut short by a call;
   trying again at the next gap` line (#485: a call arrived while the ID
   was keyed, so the timer didn't count it) and any `cw_id: the CW ID did
   not go out` warning. Note FerroSpot's restarts too (`cw_id: timer on`):
   after each, an ID is due at the first gap 1 min later.

## Pass

- Only **complete** IDs count: RFWatch decodes the whole callsign. An ID a
  call cut short (a partial or no decode) doesn't count.
- Every gap between complete CW IDs is at most 10 min plus one call's
  length, across FerroSpot restarts too.
- Every cut ID has a `cut short by a call` line within a few seconds of
  it, and the next `sending` line comes at a later gap, not 10 min later.
  A `cut short` line after an ID RFWatch decoded whole is allowed (a call
  starting up to 2 s after the ID ends counts as cutting it, to stay on
  the safe side).
- No CW ID starts during a call or within its hang time (10 s after an RF
  call, 3 s after a network call), and no call is cut short.

## Not covered yet

Nonstop traffic, back-to-back overs with no 10 s gap (as on rig-pi5 on
2026-12-21, 18:14–18:32 UTC), still holds the ID off: this version needs a
gap. #485 part B forces the ID at the limit and adds that case to this
plan. Until then, note any stretch with no gap and the longest gap it
caused, but don't count it as a fail of part A.

## Results

Posted on #382: rigs, image version, hours recorded, the longest gap per
channel and any ID that cut a call. Then #7's CW ID row is re-checked.
