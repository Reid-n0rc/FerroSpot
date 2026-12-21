//! Tests of the CW ID timer (decision 92): the state machine on a fake
//! clock.

use super::*;

const MIN: Duration = Duration::from_mins(1);
const INTERVAL: Duration = Duration::from_mins(10);
const CW_ID_JSON: &[u8] = br#"{"MMDVM":{"timestamp":"t","message":"Sending CW ID"}}"#;

/// One line of a [`play`] script.
#[derive(Debug, Clone, Copy)]
enum Ev {
    Call,
    End,
    /// MMDVM-Host's mode; `""` for none reported.
    Mode(&'static str),
    /// MMDVM-Host reported a CW ID.
    Id,
    /// The command could not be sent.
    Fail,
    /// What the timer decides then.
    Is(Step),
}
use Ev::{Call, End, Fail, Id, Is, Mode};
const WAIT: Ev = Is(Step::Wait);
const SEND: Ev = Is(Step::Send);

/// Play `script` (seconds after the start, event) on a timer with the
/// default timings: a 10 s hang, 15 s quiet grace, 5 s to confirm, 30 s retry.
fn play(script: &[(u64, Ev)]) {
    let t0 = Instant::now();
    let mut t = Timer::new(INTERVAL, Pacing::default(), t0);
    let mut air = Air {
        connected: true,
        in_call: false,
        mode: Some("idle".into()),
    };
    for (s, ev) in script {
        let now = t0 + Duration::from_secs(*s);
        match ev {
            Call => air.in_call = true,
            End => air.in_call = false,
            Mode(m) => air.mode = Some((*m).to_owned()).filter(|m| !m.is_empty()),
            Id => t.cw_id_seen(now),
            Fail => t.failed(now),
            Is(step) => assert_eq!(t.poll(now), *step, "at {s} s"),
        }
        t.observe(now, &air);
    }
}

#[test]
fn sends_after_the_interval_at_the_first_gap_never_in_a_call_or_its_hang() {
    play(&[
        (60, Call),
        (60, Mode("DMR")),
        (120, End),
        (130, Mode("idle")),
        (150, Call),
        (150, Mode("DMR")),
        (599, WAIT),
        (600, WAIT), // a call on air
        (720, End),
        (729, WAIT), // the hang time
        (730, WAIT), // MMDVM-Host still in DMR
        (731, Mode("idle")),
        (731, SEND),
        (732, WAIT),
    ]);
}

#[test]
fn without_a_mode_it_goes_by_the_calls() {
    play(&[
        (0, Mode("")),
        (60, Call),
        (599, End),
        (608, WAIT),
        (609, SEND),
    ]);
}

#[test]
fn waits_while_mmdvm_host_is_in_another_mode() {
    play(&[
        (60, Mode("lockout")),
        (1200, WAIT),
        (1201, Mode("idle")),
        (1201, SEND),
    ]);
}

#[test]
fn every_cw_id_starts_the_interval_again() {
    play(&[
        (60, Call),
        (70, End),
        (240, Id), // MMDVM-Host's own idle ID
        (300, Call),
        (310, End),
        (839, WAIT),
        (840, SEND),
        (841, Id), // the one asked for, reported
        (846, WAIT),
        (900, Call),
        (910, End),
        (1440, WAIT),
        (1441, SEND),
    ]);
}

#[test]
fn an_id_reported_during_a_call_leaves_no_quiet_grace() {
    play(&[(60, Call), (60, Id), (120, End), (660, SEND)]);
}

#[test]
fn an_idle_hotspot_is_left_to_mmdvm_host_unless_its_id_is_late() {
    play(&[(600, WAIT), (614, WAIT), (615, SEND)]);
}

#[test]
fn a_call_that_lost_its_end_stops_counting() {
    play(&[(60, Call), (600, WAIT), (959, WAIT), (960, SEND)]);
}

#[test]
fn a_busy_modem_is_tried_again_at_the_next_gap() {
    play(&[
        (60, Call),
        (70, End),
        (600, SEND),
        (604, WAIT),
        (605, Is(Step::Unconfirmed)),
        (606, WAIT),
        (610, Call),
        (630, End),
        (639, WAIT),
        (640, SEND),
    ]);
}

#[test]
fn a_failed_send_is_tried_again_after_the_retry_time_never_mid_call() {
    play(&[
        (60, Call),
        (70, End),
        (600, SEND),
        (600, Fail),
        (629, WAIT),
        (630, SEND),
    ]);
    play(&[
        (60, Call),
        (70, End),
        (600, SEND),
        (600, Fail),
        (660, Call),
        (700, WAIT),
    ]);
}

#[test]
fn settings_carry_only_a_checked_callsign() {
    let s = Settings::new("N0CALL/P", INTERVAL).expect("a valid callsign");
    assert_eq!(s.command(), "cw N0CALL/P");
    for bad in [
        "",
        "n0call",
        "N0CALL X",
        "N0CALL\nmode idle",
        &"A".repeat(17),
    ] {
        assert_eq!(Settings::new(bad, INTERVAL), None, "{bad:?}");
    }
}

#[test]
fn settings_follow_the_config() {
    let load = |extra: &str| {
        let text = format!("{}\n{extra}", crate::apply::tests::EXAMPLE);
        ferrospot_config::load_toml(&text).expect("a valid config")
    };
    let mut c = load("");
    assert_eq!(Settings::from_config(&c), Settings::new("N0CALL", INTERVAL));
    c.station.cw_id.callsign = Some("N0CALL/P".into());
    c.station.cw_id.interval_min = 5;
    assert_eq!(
        Settings::from_config(&c),
        Settings::new("N0CALL/P", 5 * MIN)
    );
    c.station.cw_id.callsign = Some("bad call".into());
    assert_eq!(
        Settings::from_config(&c),
        None,
        "never an unchecked callsign"
    );
    let mut off = [load(""), load(""), load("")];
    off[0].station.cw_id.enabled = false;
    off[1].modem = Modem::Null; // nothing transmits
    off[2].mqtt = serde_json::from_str(r#"{"mode":"external","host":"broker.lan"}"#)
        .expect("an external broker"); // no remote commands
    for c in off {
        assert_eq!(Settings::from_config(&c), None);
    }
}

#[test]
fn the_hang_and_the_cw_id_message() {
    use ferrospot_config::render::NET_MODE_HANG_S;
    assert_eq!(
        HANG.as_secs(),
        u64::from(RF_MODE_HANG_S.max(NET_MODE_HANG_S))
    );
    assert!(is_cw_id(CW_ID_JSON));
    for not in [
        &br#"{"MMDVM":{"mode":"idle"}}"#[..],
        br#"{"MMDVM":{"message":"Sending CW ID soon"}}"#,
        br#"{"DMR":{"message":"Sending CW ID"}}"#,
        b"Sending CW ID",
    ] {
        assert!(!is_cw_id(not));
    }
}
