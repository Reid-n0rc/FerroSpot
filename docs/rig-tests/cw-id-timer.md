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
5. Back-to-back overs (#485 part B): on rig-pi5's TG 313136, or with two
   test radios keying up in turn within a few seconds, keep the channel
   busy with no 10 s gap for at least 25 min. From the log note each
   `cw_id: the CW ID is due; new network calls are dropped until it has
   gone out` (hold-off on), `cw_id: a call is still on air 10 min after
   the last CW ID; cutting it to send ...` (a call cut at the limit),
   `cw_id: network calls are let in again` (hold-off over) and any
   `cw_id: no CW ID went out in 120 s of holding network calls off`
   warning. While held off, `GET /api/v1/status` shows `"id_holdoff":
   true`, and after a cut `"id_cut": true`; both are `false` again after
   the release. MMDVM-Host's log shows `Valid remote command of "disable
   dmr" received` and later `"enable dmr"`.
6. Restart FerroSpot alone during a hold-off (`s6-svc -r
   /run/service/ferrospot` in the container, between the hold-off line and
   the release): after it, the log shows `enable dmr` (and the other modes
   on) received by MMDVM-Host, and calls are heard again.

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
  call, 3 s after a network call), and no call is cut short, except at the
  limit: with a hold-off on (its log line before), a call still on air 10
  min after the last complete ID is cut once for the ID, and calls that
  start during the hold-off aren't heard on air (MMDVM-Host drops them).
- Back-to-back overs (step 5): a complete ID is decoded within 600 s plus
  its length (3.55 s for `NZ0P`) of the one before, even with no gap,
  allowing about 1 s for the modem to drop the cut call's transmission.
  Each hold-off lasts from its line to the `let in again` line, normally
  about 15 s (the hang, the ID and 2 s), never more than 2 min, and the
  next one is at least 9 min later.
- After step 6, calls are heard again within a few seconds of FerroSpot's
  start: no hold-off is left on.

## Results

Posted on #382: rigs, image version, hours recorded, the longest gap per
channel and any ID that cut a call. Then #7's CW ID row is re-checked.
