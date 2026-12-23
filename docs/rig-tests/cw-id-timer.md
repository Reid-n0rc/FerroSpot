# Rig test: the CW ID timer (decision 92)

What it checks: with the CW ID timer (#382), the gaps between CW IDs on a
busy channel stay within the interval, and no ID cuts a call or its hang
time. The automated tests prove the decisions against the simulator; this
checks what the rigs actually transmit.

**Derek's go is given for steps 1 to 4 only** (2026-12-21, ~05:30 CST, on
#382): the timer sending `cw` in the gaps between calls, where only *when*
the CW ID is sent changes. **It does not cover steps 5 to 7** (#485 part
B): they hold calls off, drop and cut calls, and mute RF in the held modes
while the ID goes out. Those steps need Derek's own go on #485 before they
run. The checks run after the PRs merge and the rigs update. Frequencies,
power and callsign stay as they are.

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
   the last CW ID; cutting it to send ...` (a call cut 4 s before the
   limit; the `cw` repeats until MMDVM-Host takes it are debug lines),
   `cw_id: network calls are let in again` (hold-off over) and any
   `cw_id: no CW ID went out in 120 s of holding network calls off`
   warning. While held off, `GET /api/v1/status` shows `"id_holdoff":
   true`, and after a cut `"id_cut": true`; both are `false` again after
   the release. MMDVM-Host's log shows `Valid remote command of "disable
   dmr" received` and later `"mode lockout"`, `"enable dmr"` and
   `"mode idle"`.
6. A local over across the limit (the hole round 1 of #604 found): on
   rig-pi5, key a test radio up about 30 s before the next ID is due (10
   min after the last complete one) and keep talking for about a minute.
   Note the time of the cut line, the ID on RFWatch and the `let in again`
   line. The dashboard stops showing the over as on air at the cut (it is
   listed as lost), and network calls on the talkgroup are heard again
   right after the release, also on the over's slot, while the radio is
   still keyed.
7. Restart FerroSpot alone during a hold-off, twice, between the hold-off
   line and the release, in the container: once with `s6-svc -r
   /run/service/ferrospot` (a clean stop: its shutdown release is best
   effort, so either it or the start release lets calls in), and once with
   `s6-svc -k /run/service/ferrospot` (killed: no shutdown release runs, so
   this proves the start release, the guarantee). After each, MMDVM-Host's
   log shows `enable dmr` (and the other modes on) received, and calls are
   heard again.

Not covered: **duplex DMR**. Both test beds are simplex hotspots, so
whether a duplex board keeps its carrier up while calls are held off, and
how it drops a cut call, is untested. It needs a duplex MMDVM modem (a
duplex hotspot board or a repeater) and its own go.

## Pass

- Only **complete** IDs count: RFWatch decodes the whole callsign. An ID a
  call cut short (a partial or no decode) doesn't count.
- Within one FerroSpot run, every complete CW ID keys up at most 10 min
  (600 s) after the one before, and no `cw` comes sooner than 9 min (540
  s) after a complete one. Across a restart a gap can be longer: with no
  ID seen, the limit is 10 min after the start, so on a channel with no
  gap a restart just before an ID allows close to 20 min. Note each
  restart (`cw_id: timer on`) and report those gaps apart; whether that is
  acceptable is open question 5 on #485, for fs-pm.
- Every cut ID has a `cut short by a call` line within a few seconds of
  it, and the next `sending` line comes at a later gap, not 10 min later.
  A `cut short` line after an ID RFWatch decoded whole is allowed (a call
  starting up to 2 s after the ID ends counts as cutting it, to stay on
  the safe side).
- No CW ID starts during a call or within its hang time (10 s after an RF
  call, 3 s after a network call), and no call is cut short, except at the
  limit: with a hold-off on (its log line before), a call still on air 4 s
  before 10 min after the last complete ID is cut once for the ID, and calls that
  start during the hold-off aren't heard on air (MMDVM-Host drops them).
- Back-to-back overs (step 5): a complete ID keys up within 600 s of the
  one before (its decode ends its length later, 3.55 s for `NZ0P`), even
  with no gap: the cut comes 4 s before the limit, which covers the modem
  finishing a cut network call (about 2 s).
  Each hold-off lasts from its line to the `let in again` line, normally
  about 15 s (the hang, the ID and 2 s), never more than 2 min, and the
  next one is at least 9 min later.
- Step 6: the ID keys up by the limit, and `let in again` comes within 10
  s of the cut (the ID's length, 2 s and a tick, plus the cut lead), not
  minutes later.
- After step 7, calls are heard again within a few seconds of FerroSpot's
  start, both times: no hold-off is left on.

## Results

Posted on #382: rigs, image version, hours recorded, the longest gap per
channel and any ID that cut a call. Then #7's CW ID row is re-checked.
