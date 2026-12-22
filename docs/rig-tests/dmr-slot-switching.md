# Rig test: *Radio and web* talkgroup switching on a DMR slot (decision 107)

What it checks: setting a slot to *Radio and web* (#510) writes the preset `TGDynRewrite` rule, keeps the slot's pass-all, and on air the slot carries the web-selected talkgroup on TG 9, the radio's own talkgroups and the parrot. The automated tests prove the config and the rendered `DMRGateway.ini` against the simulator; this checks what the rig carries.

**This changes what the rig transmits. The PR merges only after Derek's go, and the steps below run only with his go for rig-pi5** (fs-hwtest card). Frequency, power, colour code, callsign and IDs stay as they are; only the routing of slot 2 changes.

## Test bed

| Rig | Mode | Frequency | Slot under test |
|---|---|---|---|
| rig-pi5 | DMR, duplex, BrandMeister | 438.650 MHz | slot 2 (slot 1 has a hand-written rule from 2026-12-21: *Custom rule* unless it is exactly the preset) |

A radio on the rig's colour code with TG 9, TG 91 (or another quiet talkgroup the operator uses), and private-call contacts 9990 (parrot) and 4000, all on slot 2.

## Before

1. Save the current config (`GET /api/v1/config`, or copy `/config/ferrospot.toml`) and the rendered `DMRGateway.ini`.
2. Check the BrandMeister network has `pass_all_tg` and `pass_all_pc` holding 2, and no `tg_dyn_rewrite` rule on slot 2. On the Networks page, slot 2 reads *Talkgroups: key up from your radio*.
3. Parrot check: a private call to 9990 on slot 2 echoes a few seconds later.

## Change

4. Settings → Network logins → BM: slot 1 shows *Custom rule* (read-only) or *Radio and web* (if its rule is exactly the preset), slot 2 *Radio only*. Pick *Radio and web* on slot 2. The review says *BM: Slot 2 talkgroups · Radio only → Radio and web* and that DMRGateway restarts. Apply (it waits for a gap in traffic).
5. The BM section of the new `DMRGateway.ini` has `TGDynRewrite=2,1,4000,5000,9,9999999,9990,4000` and still `PassAllTG=2` and `PassAllPC=2`; nothing else changed (diff against step 1).
6. `GET /api/v1/links`: slot 2 is `how: live`, `reason.talkgroup` 9.

## On air

7. **Parrot:** a private call to 9990 on slot 2 still echoes (the rule excludes 9990, so `PassAllPC` sends it to BrandMeister).
8. **Web selection:** on the Networks page set slot 2 to TG 91. Key TG 9 on the radio: BrandMeister's Last Heard shows the call on TG 91, and TG 91 traffic is heard on slot 2 (as TG 9 on the radio's display).
9. **Radio pick:** key TG 3100 (or another talkgroup): it reaches BrandMeister as TG 3100, and DMRGateway makes it the slot's selection (the Networks page still shows the one FerroSpot set, as documented).
10. **Disconnect:** a private call to 4000 with a selection active clears it (DMRGateway sends it on as a group call to 4000); note what BrandMeister shows. With nothing selected, 4000 goes nowhere (decision 107): note whether a dynamic talkgroup stays linked on BrandMeister.
11. **TG 9 with nothing selected:** after step 10, key TG 9: the call goes to no network (no Last Heard entry).
12. **Private call to a user:** if a second operator agrees, a private call to their 7-digit DMR ID on slot 2. DMRGateway turns it into a group call to that number (decision 107): note what BrandMeister does with it.

## Pass

- Steps 5 to 8 behave as written; the parrot echoes before and after. Slot 1's rule is byte for byte the same.
- Steps 9 to 12 are observations for #607, not failures, unless the rig transmits something it didn't before on slot 1 or outside slot 2.

## Rollback

Settings → Network logins → BM → slot 2 *Radio only*, apply: this removes only the preset rule and leaves `pass_all_tg` as it is. If the web UI isn't reachable, restore the config saved in step 1 (only the `tg_dyn_rewrite` line differs) and restart DMRGateway. Then repeat step 3.
