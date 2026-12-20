use super::*;
use tracing_subscriber::layer::SubscriberExt as _;

/// The lines on the channel so far, as JSON.
fn drain(rx: &mut broadcast::Receiver<Arc<str>>) -> Vec<Value> {
    let mut lines = Vec::new();
    loop {
        match rx.try_recv() {
            Ok(line) => lines.push(serde_json::from_str::<Value>(&line).unwrap()),
            Err(broadcast::error::TryRecvError::Lagged(_)) => {}
            Err(_) => return lines,
        }
    }
}

/// Other tests log into the same sink at the same time; find ours.
fn find<'a>(lines: &'a [Value], needle: &str) -> &'a Value {
    lines
        .iter()
        .find(|l| l["message"].as_str().is_some_and(|m| m.contains(needle)))
        .unwrap_or_else(|| panic!("no line with {needle:?} in {lines:?}"))
}

#[test]
fn ferrospot_lines_are_info_and_up_without_secrets() {
    let subscriber = tracing_subscriber::registry().with(LogLayer);
    let mut rx = subscribe();
    tracing::subscriber::with_default(subscriber, || {
        tracing::debug!("debug-not-kept");
        tracing::info!(port = 1883, "info-kept");
        tracing::warn!(password = "fixture-secret-1", api_key = %"fixture-secret-2", host = "b", "broker \x1b[31mfailed");
        tracing::error!(attempt = 3, "gave-up");
    });
    let lines = drain(&mut rx);
    let warn = find(&lines, "broker");
    assert_eq!(warn["level"], "warning");
    assert_eq!(warn["service"], "ferrospot");
    assert!(warn["target"].as_str().unwrap().contains("log"), "{warn}");
    let text = warn["message"].as_str().unwrap();
    assert!(!text.contains("fixture-secret"), "{text}");
    assert!(text.contains("password=<redacted>"), "{text}");
    assert!(text.contains("api_key=<redacted>"), "{text}");
    assert!(
        text.contains("host=b") || text.contains("host=\"b\""),
        "{text}"
    );
    assert!(!text.chars().any(char::is_control), "{text}");
    assert_eq!(find(&lines, "info-kept")["level"], "info");
    assert_eq!(find(&lines, "gave-up")["level"], "error");
    assert!(!lines.iter().any(|l| l["message"] == "debug-not-kept"));
}

#[test]
fn setup_and_recovery_codes_stay_out_of_the_stream() {
    use crate::auth::{CodePurpose, OneTimeCode};
    let mut rx = subscribe();
    let now = std::time::Instant::now();
    let mut codes = Vec::new();
    for purpose in [CodePurpose::Setup, CodePurpose::Recovery] {
        let code = OneTimeCode::issue(purpose, now).unwrap();
        let subscriber = tracing_subscriber::registry().with(LogLayer);
        tracing::subscriber::with_default(subscriber, || code.log());
        codes.push(code.display());
    }
    // A control line through the same layer: it must arrive, so an empty
    // channel can't make the check below pass by accident.
    let subscriber = tracing_subscriber::registry().with(LogLayer);
    tracing::subscriber::with_default(subscriber, || {
        tracing::warn!("control line after the codes");
    });
    let mut seen: Vec<String> = Vec::new();
    while let Ok(line) = rx.try_recv() {
        seen.push(line.to_string());
    }
    assert!(
        seen.iter()
            .any(|l| l.contains("control line after the codes")),
        "{seen:?}"
    );
    seen.extend(recent().as_array().unwrap().iter().map(Value::to_string));
    for code in &codes {
        assert!(!seen.iter().any(|l| l.contains(code.as_str())), "{code}");
    }
}

#[test]
fn g4klx_lines_get_their_level_and_lose_the_prefix() {
    let mut rx = subscribe();
    g4klx(
        "mmdvm-host",
        b"M: 2026-12-19 16:40:00.123 DMR Slot 2, received RF voice header g4-m",
    );
    g4klx(
        "dmr-gateway",
        b"W: 2026-12-19 16:40:01.000 BM, Login to the master has failed g4-w",
    );
    g4klx(
        "ysf-gateway",
        b"E: 2026-12-19 16:40:02.000 Cannot open socket g4-e",
    );
    g4klx("ysf-gateway", b"F: 2026-12-19 16:40:02.000 Fatal g4-f");
    g4klx("mmdvm-display", b"D: 2026-12-19 16:40:03.000 Debug g4-d");
    g4klx("mmdvm-host", b"I: no timestamp g4-i");
    g4klx("mmdvm-host", b"X: odd letter g4-x");
    g4klx("mmdvm-host", b"plain g4-plain");
    g4klx(
        "intruder",
        b"W: 2026-12-19 16:40:03.000 never kept g4-intruder",
    );
    g4klx("mmdvm-host", b"   ");
    let lines = drain(&mut rx);
    let m = find(&lines, "g4-m");
    assert_eq!(m["service"], "mmdvm-host");
    assert_eq!(m["level"], "info");
    assert_eq!(m["message"], "DMR Slot 2, received RF voice header g4-m");
    assert!(m["t"].as_u64().unwrap() > 0 && m.get("target").is_none());
    assert_eq!(find(&lines, "g4-w")["level"], "warning");
    assert_eq!(find(&lines, "g4-e")["level"], "error");
    assert_eq!(find(&lines, "g4-f")["level"], "error");
    assert_eq!(find(&lines, "g4-d")["level"], "debug");
    assert_eq!(find(&lines, "g4-i")["message"], "no timestamp g4-i");
    assert_eq!(find(&lines, "g4-x")["message"], "X: odd letter g4-x");
    assert_eq!(find(&lines, "g4-plain")["level"], "info");
    assert!(!lines.iter().any(|l| l.to_string().contains("g4-intruder")));
    assert!(
        !lines
            .iter()
            .any(|l| l["message"].as_str().is_some_and(|m| m.trim().is_empty()))
    );
}

#[test]
fn broker_lines_get_their_level_and_lose_the_time() {
    let mut rx = subscribe();
    mosquitto(
        "N",
        b"1766160000: New connection from 127.0.0.1:41234 on port 1883. mq-n",
    );
    mosquitto("E", b"1766160000: Error mq-e");
    mosquitto("W", b"Warning without a time mq-w");
    mosquitto("I", b"info mq-i");
    mosquitto("S", b"subscribe mq-s");
    mosquitto("N", b"x: not a time mq-x");
    let lines = drain(&mut rx);
    let n = find(&lines, "mq-n");
    assert_eq!(n["service"], "mosquitto");
    assert_eq!(n["level"], "info");
    assert_eq!(
        n["message"],
        "New connection from 127.0.0.1:41234 on port 1883. mq-n"
    );
    assert_eq!(find(&lines, "mq-e")["level"], "error");
    assert_eq!(find(&lines, "mq-w")["level"], "warning");
    assert_eq!(find(&lines, "mq-i")["level"], "info");
    assert_eq!(find(&lines, "mq-s")["level"], "debug");
    assert_eq!(find(&lines, "mq-x")["message"], "x: not a time mq-x");
}

#[test]
fn credentials_are_masked() {
    let cases = [
        // DMRGateway's options string, as it would log it at Info.
        (
            "    Options: PASS=fixture-pw-1;TS2=91,3100;DIAL=0",
            "    Options: PASS=<redacted>;TS2=91,3100;DIAL=0",
        ),
        ("password=fixture-pw-2 host=x", "password=<redacted> host=x"),
        ("Password: fixture pw 3", "Password: <redacted>"),
        ("Password: fixture-pw-4; next", "Password: <redacted>; next"),
        ("api_key = 'fixture-pw-5'", "api_key = '<redacted>'"),
        ("token=\"fixture-pw-6\"", "token=\"<redacted>\""),
        ("a&secret=fixture-pw-7&b=1", "a&secret=<redacted>&b=1"),
        (
            "Authorization: Bearer fixture-pw-8",
            "Authorization: <redacted>",
        ),
        ("sent Bearer fixture-pw-9 ok", "sent Bearer <redacted> ok"),
        (
            "connect mqtt://fsp:fixture-pw-10@10.0.0.5:1883/x",
            "connect mqtt://fsp:<redacted>@10.0.0.5:1883/x",
        ),
        (
            "key fsp_AB12CD34_fixturepw11xxxxxxxxxxxxxxxxxxxxxxxxxxxxx used",
            "key fsp_AB12CD34_<redacted> used",
        ),
        // Nothing to hide, or not a credential.
        ("PASS=;TS1=9", "PASS=;TS1=9"),
        ("key: ", "key: "),
        ("Pass All TG: 9", "Pass All TG: 9"),
        ("LCDproc, Key Up", "LCDproc, Key Up"),
        ("Bearer", "Bearer"),
        (
            "see https://example.org/a:b@c",
            "see https://example.org/a:b@c",
        ),
        ("http://host:80/", "http://host:80/"),
        ("fsp_short", "fsp_short"),
        (
            "DMR Slot 2, received RF voice header from NZ0P to TG 91",
            "DMR Slot 2, received RF voice header from NZ0P to TG 91",
        ),
    ];
    for (input, want) in cases {
        assert_eq!(mask(input), want, "{input}");
    }
    // Masked before it is kept or sent.
    let mut rx = subscribe();
    g4klx(
        "dmr-gateway",
        b"I: 2026-12-19 16:40:00.000 mask-check Options: PASS=fixture-pw-12;TS2=9",
    );
    let lines = drain(&mut rx);
    let line = find(&lines, "mask-check");
    assert!(!line.to_string().contains("fixture-pw-12"), "{line}");
    assert!(!recent().to_string().contains("fixture-pw-12"));
}

#[test]
fn history_is_capped_per_service_by_lines_and_bytes() {
    let mut ring = Ring::default();
    for i in 0..LINES_MAX + 3 {
        ring.push(u64::try_from(i).unwrap(), Arc::from("x"));
    }
    assert_eq!(ring.lines.len(), LINES_MAX);
    assert_eq!(ring.bytes, LINES_MAX);
    assert_eq!(ring.lines.front().unwrap().0, 3, "the oldest go first");

    let mut ring = Ring::default();
    let long: Arc<str> = "y".repeat(1000).into();
    for i in 0..100 {
        ring.push(i, Arc::clone(&long));
    }
    assert!(ring.bytes <= BYTES_MAX);
    assert_eq!(ring.lines.len(), BYTES_MAX / 1000);

    assert_eq!(clean(&"x".repeat(LINE_MAX + 9)).len(), LINE_MAX);
}

#[test]
fn the_whole_store_stays_within_its_budget() {
    // Every service full of the longest lines there are, as JSON.
    let mut rings: [Ring; SERVICES.len()] = Default::default();
    let line: Arc<str> = json!({ "t": 0u64, "service": "mmdvm-display", "level": "warning", "message": "z".repeat(LINE_MAX) })
        .to_string()
        .into();
    for ring in &mut rings {
        for t in 0..u64::try_from(LINES_MAX).unwrap() {
            ring.push(t, Arc::clone(&line));
        }
    }
    let bytes = approx_bytes_of(&rings);
    // About 290 KiB in all: well inside decision 22's budget.
    assert!(bytes <= SERVICES.len() * (BYTES_MAX + 8 * 1024), "{bytes}");
    assert!(bytes < 320 * 1024, "{bytes}");
    // The live store is measured the same way.
    assert!(approx_bytes() <= SERVICES.len() * (BYTES_MAX + LINES_MAX * 64));
}

#[test]
fn recent_lists_every_service_oldest_first() {
    for service in SERVICES {
        publish(service, Severity::Info, &format!("recent-{service}"), None);
    }
    let all = recent();
    let all = all.as_array().unwrap();
    for service in SERVICES {
        assert!(all.iter().any(|l| l["service"] == service), "{service}");
    }
    let times: Vec<u64> = all.iter().map(|l| l["t"].as_u64().unwrap()).collect();
    assert!(times.windows(2).all(|w| w[0] <= w[1]));
}
