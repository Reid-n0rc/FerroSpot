//! The gpsd client against a fake gpsd that plays captured sessions
//! (`fixtures/`), the tracker's view and privacy rules, and the routes.

use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use ferrospot_config::model::{LocationPrecision, MinFix};
use http_body_util::BodyExt as _;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tower::ServiceExt as _;

use super::client::{self, LineReader, Read, Timing};
use super::proto::Message;
use super::*;
use crate::apply::tests::{Recorder, TempLayout};
use crate::stream::Kind;

const SESSION_3D: &str = include_str!("fixtures/session-3d.jsonl");
const SESSION_2D: &str = include_str!("fixtures/session-2d.jsonl");
const SESSION_NOFIX: &str = include_str!("fixtures/session-nofix.jsonl");

/// Short timeouts, so a test of a silent server takes a moment.
const FAST: Timing = Timing {
    connect: Duration::from_millis(500),
    silent: Duration::from_millis(150),
    reconnect: Duration::from_millis(400),
    retry: Duration::from_millis(20),
    retry_max: Duration::from_millis(60),
};

/// What the fake gpsd does on one connection.
#[derive(Debug, Clone)]
enum Step {
    /// Send a line (a line end is added).
    Send(String),
    /// Send the lines of a captured session, its fix times moved to now
    /// minus `behind_ms` (the host clock that far ahead).
    Play(&'static str, i64),
    /// Wait for the client's `?WATCH` line.
    Watch,
    /// Wait that many milliseconds.
    Sleep(u64),
    /// Close the connection.
    Close,
    /// Keep it open, saying nothing.
    Hold,
}

/// A fake gpsd: connection `n` runs `scripts[n]` (the last one for every
/// connection after). Returns its address and the number of connections.
async fn fake_gpsd(scripts: Vec<Vec<Step>>) -> (SocketAddr, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let count = Arc::new(AtomicUsize::new(0));
    let accepted = Arc::clone(&count);
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let n = accepted.fetch_add(1, Ordering::SeqCst);
            let script = scripts[n.min(scripts.len() - 1)].clone();
            tokio::spawn(serve(stream, script));
        }
    });
    (addr, count)
}

async fn serve(mut stream: TcpStream, script: Vec<Step>) {
    for step in script {
        match step {
            Step::Send(line) => {
                if stream
                    .write_all(format!("{line}\n").as_bytes())
                    .await
                    .is_err()
                {
                    return;
                }
            }
            Step::Play(session, behind_ms) => {
                for line in session.lines() {
                    let line = retime(line, behind_ms);
                    if stream
                        .write_all(format!("{line}\n").as_bytes())
                        .await
                        .is_err()
                    {
                        return;
                    }
                }
            }
            Step::Watch => {
                let mut buf = [0u8; 256];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                assert!(
                    buf[..n].starts_with(b"?WATCH={\"enable\":true,\"json\":true"),
                    "{:?}",
                    &buf[..n]
                );
            }
            Step::Sleep(ms) => tokio::time::sleep(Duration::from_millis(ms)).await,
            Step::Close => return,
            Step::Hold => break,
        }
    }
    std::future::pending::<()>().await;
}

/// Unix ms as gpsd writes a time.
fn fmt_time(ms: i64) -> String {
    let (days, rest) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    )
}

#[test]
fn the_fake_writes_times_gpsd_style() {
    assert_eq!(fmt_time(1_797_700_766_123), "2026-12-19T17:19:26.123Z");
    assert_eq!(
        proto::parse_time_ms(&fmt_time(951_782_400_000)),
        Some(951_782_400_000)
    );
}

/// `line` with its `"time"` set to now minus `behind_ms`.
fn retime(line: &str, behind_ms: i64) -> String {
    let Some(start) = line.find("\"time\":\"") else {
        return line.to_owned();
    };
    let from = start + 8;
    let end = from + line[from..].find('"').unwrap();
    let now = i64::try_from(unix_ms()).unwrap() - behind_ms;
    format!("{}{}{}", &line[..from], fmt_time(now), &line[end..])
}

fn source(addr: SocketAddr) -> Source {
    Source {
        enabled: true,
        host: addr.ip().to_string(),
        port: addr.port(),
        device: String::new(),
        use_location: true,
        min_fix: MinFix::ThreeD,
        precision: LocationPrecision::Grid6,
        sky_card: true,
        station: Some((38.627, -90.199, 150.0)),
    }
}

fn tracker() -> Arc<Tracker> {
    Arc::new(Tracker::with_interval(
        Arc::new(Feed::default()),
        Duration::ZERO,
    ))
}

/// Run the client for `src` until `ok` holds for the view, then stop it.
async fn until(
    tracker: &Arc<Tracker>,
    src: &Source,
    what: &str,
    ok: impl Fn(&Value) -> bool,
) -> Value {
    tracker.configure(Some(src));
    let t = Arc::clone(tracker);
    let s = src.clone();
    let task = tokio::spawn(async move { client::connect_forever(&t, &s, FAST).await });
    let view = wait_view(tracker, what, ok).await;
    task.abort();
    view
}

async fn wait_view(tracker: &Tracker, what: &str, ok: impl Fn(&Value) -> bool) -> Value {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        let view = tracker.view();
        if ok(&view) {
            return view;
        }
        assert!(tokio::time::Instant::now() < deadline, "{what}: {view:#}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// The capture's greeting.
fn greeting(capture: &str) -> Step {
    Step::Send(capture.lines().next().unwrap().to_owned())
}

/// A session: greeting, watch, then the rest of the capture.
fn session(capture: &'static str, behind_ms: i64) -> Vec<Step> {
    let first = capture.lines().next().unwrap();
    let rest = &capture[first.len() + 1..];
    vec![greeting(capture), Step::Watch, Step::Play(rest, behind_ms)]
}

/// Greeting, watch and the device list, then `last`.
fn connected_then(last: Step) -> Vec<Step> {
    let devices = SESSION_3D.lines().nth(1).unwrap().to_owned();
    vec![greeting(SESSION_3D), Step::Watch, Step::Send(devices), last]
}

async fn unused_addr() -> SocketAddr {
    let unused = TcpListener::bind("127.0.0.1:0").await.unwrap();
    unused.local_addr().unwrap()
}

#[tokio::test]
async fn a_3d_capture_gives_the_position_the_sky_and_the_clock() {
    let (addr, _) = fake_gpsd(vec![session(SESSION_3D, 200)]).await;
    let tracker = tracker();
    let view = until(&tracker, &source(addr), "a 3D fix", |v| {
        v["fix"]["mode"] == "3d" && v["clock"].is_object() && v["fix"]["hdop"].is_number()
    })
    .await;
    assert_eq!(view["enabled"], true);
    assert_eq!(view["sky_card"], true);
    assert_eq!(view["connection"]["state"], "connected");
    assert_eq!(view["connection"]["release"], "3.25");
    assert_eq!(view["connection"]["devices"], 1);
    assert_eq!(view["connection"]["device"], "/dev/ttyACM0");
    assert_eq!(view["connection"]["device_missing"], false);
    assert_eq!(view["connection"]["no_receiver"], false);
    assert_eq!(view["fix"]["good"], true);
    let lat = view["fix"]["lat"].as_f64().unwrap();
    assert!((lat - 44.069).abs() < 0.001, "{lat}");
    assert!(view["fix"]["alt_m"].as_f64().unwrap() > 1000.0);
    assert_eq!(view["location"]["source"], "gps");
    assert_eq!(view["location"]["locator"], "CN94ib");
    assert_eq!(view["location_precision"], "grid6");
    // The capture's sky; its DOP-only SKY reports keep the list.
    assert!(view["fix"]["visible"].as_u64().unwrap() >= 10, "{view}");
    let sats = view["satellites"].as_array().unwrap();
    assert_ne!(sats.len(), 0);
    assert_eq!(sats[0].as_array().unwrap().len(), 6);
    // 200 ms behind gpsd: fine.
    let offset = view["clock"]["offset_ms"].as_i64().unwrap();
    assert!((100..=1000).contains(&offset), "{offset}");
    assert_eq!(view["clock"]["warn"], false);
}

#[tokio::test]
async fn a_live_qlg2_capture_with_its_by_id_device() {
    const QLG2: &str = include_str!("fixtures/session-qlg2.jsonl");
    let (addr, _) = fake_gpsd(vec![session(QLG2, 100)]).await;
    let tracker = tracker();
    let src = Source {
        device: "/dev/serial/by-id/usb-QRP_Labs_QLG2_GNSS_RX_00000000001A-if00".into(),
        ..source(addr)
    };
    let view = until(&tracker, &src, "a 3D fix with satellites", |v| {
        v["fix"]["mode"] == "3d" && v["fix"]["visible"].as_u64() > Some(10)
    })
    .await;
    assert_eq!(view["connection"]["release"], "3.27.5");
    assert_eq!(view["connection"]["device_missing"], false);
    assert_eq!(view["location"]["source"], "gps");
    assert_eq!(
        view["location"]["locator"], "CN94ib",
        "the scrubbed position"
    );
    assert!(view["fix"]["used"].as_u64().unwrap() >= 10, "{view}");
    assert!(view["fix"]["hdop"].as_f64().unwrap() < 1.0);
}

#[tokio::test]
async fn a_clock_off_by_more_than_a_second_is_a_warning() {
    let (addr, _) = fake_gpsd(vec![session(SESSION_3D, -90_000)]).await;
    let tracker = tracker();
    let view = until(&tracker, &source(addr), "a clock offset", |v| {
        v["clock"].is_object()
    })
    .await;
    assert_eq!(view["clock"]["warn"], true);
    assert!(
        view["clock"]["offset_ms"].as_i64().unwrap() < -80_000,
        "the host is behind"
    );
}

#[tokio::test]
async fn a_2d_fix_is_used_only_when_2d_is_enough() {
    let (addr, _) = fake_gpsd(vec![session(SESSION_2D, 0)]).await;
    let tracker = tracker();
    let src = source(addr);
    let view = until(&tracker, &src, "a 2D fix", |v| {
        v["fix"]["mode"] == "2d" && v["fix"]["lat"].is_number()
    })
    .await;
    assert_eq!(view["fix"]["good"], false, "3d is needed");
    assert_eq!(view["fix"]["alt_m"], Value::Null);
    assert_eq!(view["location"]["source"], "config");
    assert_eq!(view["location"]["locator"], "EM48vp");
    assert_eq!(view["location"]["alt_m"], 150.0);
    let two = Source {
        min_fix: MinFix::TwoD,
        ..src
    };
    let view = until(&tracker, &two, "a 2D fix in use", |v| {
        v["location"]["source"] == "gps"
    })
    .await;
    assert_eq!(view["fix"]["good"], true);
    assert_eq!(view["location"]["alt_m"], Value::Null, "no height from 2D");
    assert_eq!(view["location"]["locator"], "CN94ib");
}

#[tokio::test]
async fn no_fix_keeps_the_configured_position() {
    let (addr, _) = fake_gpsd(vec![session(SESSION_NOFIX, 0)]).await;
    let tracker = tracker();
    let view = until(&tracker, &source(addr), "no fix yet", |v| {
        v["fix"]["visible"].as_u64() > Some(0) && v["clock"].is_object()
    })
    .await;
    assert_eq!(view["fix"]["mode"], "none");
    assert_eq!(view["fix"]["used"], 0);
    assert_eq!(view["fix"]["lat"], Value::Null);
    assert_eq!(view["location"]["source"], "config");
    // Without use_location and a configured position there is none.
    let src = Source {
        use_location: false,
        station: None,
        ..source(addr)
    };
    let view = until(&tracker, &src, "nothing", |v| {
        v["connection"]["state"] == "connected"
    })
    .await;
    assert_eq!(view["location"], Value::Null);
}

#[tokio::test]
async fn a_silent_server_is_reported_then_reconnected() {
    let (addr, accepts) = fake_gpsd(vec![connected_then(Step::Hold)]).await;
    let tracker = tracker();
    let src = source(addr);
    tracker.configure(Some(&src));
    let t = Arc::clone(&tracker);
    let s = src.clone();
    let task = tokio::spawn(async move { client::connect_forever(&t, &s, FAST).await });
    let view = wait_view(&tracker, "silent", |v| v["connection"]["state"] == "silent").await;
    assert_eq!(view["fix"]["mode"], "none");
    // Silent long enough with a receiver: a new connection.
    wait_view(&tracker, "reconnected", |_| {
        accepts.load(Ordering::SeqCst) >= 2
    })
    .await;
    task.abort();
}

#[tokio::test]
async fn a_server_that_was_silent_for_a_moment_is_connected_again() {
    let pause = connected_then(Step::Sleep(250));
    let (addr, accepts) =
        fake_gpsd(vec![[pause, session(SESSION_3D, 0)[2..].to_vec()].concat()]).await;
    let tracker = tracker();
    let src = source(addr);
    tracker.configure(Some(&src));
    let t = Arc::clone(&tracker);
    let s = src.clone();
    let task = tokio::spawn(async move { client::connect_forever(&t, &s, FAST).await });
    wait_view(&tracker, "silent", |v| v["connection"]["state"] == "silent").await;
    wait_view(&tracker, "sending again", |v| {
        v["connection"]["state"] == "connected" && v["fix"]["mode"] == "3d"
    })
    .await;
    assert_eq!(accepts.load(Ordering::SeqCst), 1, "the same connection");
    task.abort();
}

#[tokio::test]
async fn repeated_failures_keep_retrying() {
    let tracker = tracker();
    let addr = unused_addr().await;
    let src = source(addr);
    tracker.configure(Some(&src));
    let t = Arc::clone(&tracker);
    let task = tokio::spawn(async move { client::connect_forever(&t, &src, FAST).await });
    // Retries come every 20 to 60 ms, and each starts as `connecting` with
    // no error: a view read at a set time can land in that moment, or before
    // the first failure on a slow runner (the coverage build). Wait for the
    // error instead.
    wait_view(&tracker, "unreachable", |v| {
        v["connection"]["error"] == "unreachable"
    })
    .await;
    // Still retrying: the failures don't end the loop. (Each retry shows
    // `connecting` for a moment, with no error, so look at the task rather
    // than at the view again.)
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(!task.is_finished(), "connect_forever gave up");
    task.abort();
}

#[test]
fn the_clock_is_the_median_of_the_last_fixes() {
    let tracker = tracker();
    let src = Source {
        sky_card: false,
        ..source("127.0.0.1:2947".parse().unwrap())
    };
    tracker.configure(Some(&src));
    tracker.set_conn(Conn::Connected);
    let now = i64::try_from(unix_ms()).unwrap();
    // Old fixes far off, then nine 300 ms behind: only the last nine count.
    for behind in [50_000, 50_000, 50_000].into_iter().chain([300; 9]) {
        tracker.message(Message::Tpv(proto::Tpv {
            mode: 3,
            time_ms: Some(now - behind),
            ..proto::Tpv::default()
        }));
    }
    let view = tracker.view();
    let offset = view["clock"]["offset_ms"].as_i64().unwrap();
    assert!((300..1300).contains(&offset), "{offset}");
    assert_eq!(view["clock"]["warn"], false);
    assert!(view.get("satellites").is_none(), "no sky without the card");
    assert_eq!(view["sky_card"], false);
}

#[test]
fn the_clock_uses_toff_once_gpsd_sends_it() {
    let tracker = tracker();
    let src = Source {
        device: "/dev/ttyACM0".into(),
        ..source("127.0.0.1:2947".parse().unwrap())
    };
    tracker.configure(Some(&src));
    tracker.set_conn(Conn::Connected);
    let now = i64::try_from(unix_ms()).unwrap();
    // Fixes that arrive 1.2 s late, as a QLG2's at 9600 baud do (#7): a
    // warning while there is no TOFF.
    for _ in 0..9 {
        tracker.message(Message::Tpv(proto::Tpv {
            mode: 3,
            time_ms: Some(now - 1200),
            ..proto::Tpv::default()
        }));
    }
    assert_eq!(tracker.view()["clock"]["warn"], true);
    // Another device's TOFF doesn't count.
    tracker.message(Message::Toff(proto::Toff {
        device: Some("/dev/ttyUSB9".into()),
        offset_ms: 9000,
    }));
    assert_eq!(
        tracker.view()["clock"]["offset_ms"].as_i64().unwrap() / 100,
        12
    );
    // gpsd's TOFF, the host clock when the cycle's first data came in: 0.49 s.
    for ms in [480, 490, 495, 9000] {
        tracker.message(Message::Toff(proto::Toff {
            device: Some("/dev/ttyACM0".into()),
            offset_ms: ms,
        }));
    }
    let view = tracker.view();
    assert_eq!(view["clock"]["offset_ms"], 490);
    assert_eq!(view["clock"]["warn"], false);
    // Only the last nine count; a clock off by 2 s warns.
    for _ in 0..9 {
        tracker.message(Message::Toff(proto::Toff {
            device: None,
            offset_ms: -2000,
        }));
    }
    assert_eq!(tracker.view()["clock"]["offset_ms"], -2000);
    assert_eq!(tracker.view()["clock"]["warn"], true);
    // A lost connection forgets both.
    tracker.set_conn(Conn::Error(Problem::Closed));
    tracker.set_conn(Conn::Connected);
    tracker.message(Message::Tpv(proto::Tpv {
        mode: 3,
        time_ms: Some(i64::try_from(unix_ms()).unwrap() - 300),
        ..proto::Tpv::default()
    }));
    let offset = tracker.view()["clock"]["offset_ms"].as_i64().unwrap();
    assert!((300..1300).contains(&offset), "{offset}");
}

#[tokio::test]
async fn without_a_receiver_gpsd_may_stay_quiet() {
    let (addr, accepts) = fake_gpsd(vec![vec![
        Step::Send(r#"{"class":"VERSION","release":"3.25"}"#.into()),
        Step::Watch,
        Step::Send(r#"{"class":"DEVICES","devices":[]}"#.into()),
        Step::Hold,
    ]])
    .await;
    let tracker = tracker();
    let src = Source {
        device: "/dev/ttyACM0".into(),
        ..source(addr)
    };
    tracker.configure(Some(&src));
    let t = Arc::clone(&tracker);
    let s = src.clone();
    let task = tokio::spawn(async move { client::connect_forever(&t, &s, FAST).await });
    let view = wait_view(&tracker, "connected", |v| {
        v["connection"]["state"] == "connected" && v["connection"]["device_missing"] == true
    })
    .await;
    assert_eq!(view["connection"]["devices"], 0);
    assert_eq!(view["connection"]["no_receiver"], true);
    assert_eq!(view["connection"]["error"], Value::Null, "not an error");
    tokio::time::sleep(FAST.silent + FAST.reconnect + Duration::from_millis(200)).await;
    assert_eq!(tracker.view()["connection"]["state"], "connected");
    assert_eq!(accepts.load(Ordering::SeqCst), 1, "no reconnect");
    task.abort();
}

#[tokio::test]
async fn a_dropped_connection_is_retried_with_backoff() {
    let first = [session(SESSION_3D, 0), vec![Step::Close]].concat();
    let (addr, accepts) = fake_gpsd(vec![first, session(SESSION_3D, 0)]).await;
    let tracker = tracker();
    until(&tracker, &source(addr), "two connections and a fix", |v| {
        accepts.load(Ordering::SeqCst) >= 2 && v["fix"]["mode"] == "3d"
    })
    .await;
}

#[tokio::test]
async fn failures_are_codes_for_the_page() {
    let tracker = tracker();
    // Nothing listens.
    let addr = unused_addr().await;
    let view = until(&tracker, &source(addr), "unreachable", |v| {
        v["connection"]["state"] == "error"
    })
    .await;
    assert_eq!(view["connection"]["error"], "unreachable");
    assert!(
        view["connection"]["message"]
            .as_str()
            .unwrap()
            .contains("gpsd -G")
    );
    let version = || Step::Send(r#"{"class":"VERSION","release":"3.25"}"#.into());
    for (script, code) in [
        // Something that isn't gpsd.
        (
            vec![Step::Send("SSH-2.0-OpenSSH_9.6".into()), Step::Hold],
            "not_gpsd",
        ),
        // Says nothing at all.
        (vec![Step::Hold], "not_gpsd"),
        // A greeting too long to be gpsd's.
        (
            vec![Step::Send("x".repeat(client::MAX_LINE + 10)), Step::Hold],
            "not_gpsd",
        ),
        // Hangs up at once, or after the greeting.
        (vec![Step::Close], "closed"),
        (vec![version(), Step::Watch, Step::Close], "closed"),
        // gpsd refusing the watch, after a line too long to read.
        (
            vec![
                version(),
                Step::Watch,
                Step::Send("y".repeat(client::MAX_LINE + 10)),
                Step::Send(r#"{"class":"ERROR","message":"Can't assign device"}"#.into()),
                Step::Hold,
            ],
            "refused",
        ),
    ] {
        let (addr, _) = fake_gpsd(vec![script]).await;
        until(&tracker, &source(addr), code, |v| {
            v["connection"]["error"] == code
        })
        .await;
    }
}

#[tokio::test]
async fn reports_of_other_devices_are_ignored() {
    let other: &'static str = Box::leak(
        SESSION_3D
            .replace("/dev/ttyACM0", "/dev/ttyUSB1")
            .into_boxed_str(),
    );
    let (addr, _) = fake_gpsd(vec![session(other, 0)]).await;
    let tracker = tracker();
    let src = Source {
        device: "/dev/ttyACM0".into(),
        ..source(addr)
    };
    tracker.configure(Some(&src));
    let t = Arc::clone(&tracker);
    let s = src.clone();
    let task = tokio::spawn(async move { client::connect_forever(&t, &s, FAST).await });
    wait_view(&tracker, "connected", |v| v["connection"]["devices"] == 1).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let view = tracker.view();
    assert_eq!(view["fix"]["mode"], "none", "{view}");
    assert_eq!(view["connection"]["device_missing"], true);
    task.abort();
}

#[tokio::test]
async fn the_stream_gets_at_most_one_event_per_interval() {
    let feed = Arc::new(Feed::default());
    let tracker = Arc::new(Tracker::new(Arc::clone(&feed)));
    let mut rx = feed.hub().subscribe();
    let (addr, _) = fake_gpsd(vec![session(SESSION_3D, 0)]).await;
    let src = source(addr);
    tracker.configure(Some(&src));
    let t = Arc::clone(&tracker);
    let task = tokio::spawn(async move { client::connect_forever(&t, &src, FAST).await });
    wait_view(&tracker, "a fix", |v| v["fix"]["mode"] == "3d").await;
    task.abort();
    let mut events = Vec::new();
    while let Ok(e) = rx.try_recv() {
        assert_eq!(e.kind, Kind::Gps);
        events.push(serde_json::from_str::<Value>(&e.data).unwrap());
    }
    // The config, "connecting" and "connected" go out at once; the fixes
    // and satellites within the next 5 s don't.
    let states: Vec<&Value> = events.iter().map(|e| &e["connection"]["state"]).collect();
    assert_eq!(states, ["off", "connecting", "connected"], "{events:#?}");
    assert!(events.iter().all(|e| e["fix"]["mode"] != "3d"));
    // The snapshot has the last one sent.
    let snapshot: Value =
        serde_json::from_str(&feed.snapshot_event(crate::stream::Topics::DEFAULT).1).unwrap();
    assert_eq!(snapshot["gps"]["connection"]["state"], "connected");
    // The same view again is not sent again.
    feed.hub().gps(events.last().unwrap().clone());
    assert!(rx.try_recv().is_err());
}

#[test]
fn the_gps_topic_is_on_by_default_and_can_be_asked_for() {
    let t = crate::stream::Topics::parse(Some("gps")).unwrap();
    assert!(t.has(Kind::Gps) && !t.has(Kind::Call));
    assert!(crate::stream::Topics::DEFAULT.has(Kind::Gps));
    assert!(
        crate::stream::Topics::parse(Some("gps,history"))
            .unwrap()
            .history()
    );
    assert_eq!(Kind::Gps.name(), "gps");
    assert_eq!(Kind::Gps.topic(), "gps");
}

#[tokio::test]
async fn run_follows_the_config() {
    let (addr, _) = fake_gpsd(vec![session(SESSION_3D, 0)]).await;
    let tracker = tracker();
    let (tx, rx) = tokio::sync::watch::channel(None);
    let task = tokio::spawn(run(Arc::clone(&tracker), rx, FAST));
    tokio::task::yield_now().await;
    assert_eq!(tracker.view(), Value::Null, "no config: nothing");
    tx.send(Some(source(addr))).unwrap();
    wait_view(&tracker, "a fix", |v| v["fix"]["mode"] == "3d").await;
    // Off: no connection, the configured position stays.
    tx.send(Some(Source {
        enabled: false,
        ..source(addr)
    }))
    .unwrap();
    let view = wait_view(&tracker, "off", |v| v["enabled"] == false).await;
    assert!(view.get("connection").is_none() && view.get("fix").is_none());
    assert_eq!(view["sky_card"], false);
    assert_eq!(view["location"]["source"], "config");
    // On again; then the config goes away and run ends.
    tx.send(Some(source(addr))).unwrap();
    wait_view(&tracker, "on again", |v| {
        v["connection"]["state"] == "connected"
    })
    .await;
    drop(tx);
    tokio::time::timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap();
    // A run whose config goes away while off ends too.
    let (tx, rx) = tokio::sync::watch::channel(None);
    let task = tokio::spawn(run(self::tracker(), rx, FAST));
    tokio::task::yield_now().await;
    drop(tx);
    tokio::time::timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap();
}

#[test]
fn a_new_config_for_the_same_server_keeps_the_fix() {
    let tracker = tracker();
    let src = source("127.0.0.1:2947".parse().unwrap());
    tracker.configure(Some(&src));
    tracker.set_conn(Conn::Connected);
    tracker.message(Message::Tpv(proto::Tpv {
        mode: 3,
        lat: Some(38.6),
        lon: Some(-90.2),
        alt_m: Some(140.0),
        ..proto::Tpv::default()
    }));
    tracker.configure(Some(&Source {
        precision: LocationPrecision::Exact,
        ..src.clone()
    }));
    let view = tracker.view();
    assert_eq!(view["fix"]["mode"], "3d");
    assert_eq!(view["location_precision"], "exact");
    // Another server: start over.
    tracker.configure(Some(&Source { port: 2948, ..src }));
    assert_eq!(tracker.view()["fix"]["mode"], "none");
    assert_eq!(tracker.view()["connection"]["state"], "off");
    // Device changes; messages the tracker doesn't keep change nothing.
    tracker.set_conn(Conn::Connected);
    tracker.message(Message::Error("x".into()));
    tracker.message(Message::Other);
    for (path, active) in [("/dev/a", true), ("/dev/b", true), ("/dev/a", false)] {
        tracker.message(Message::Device {
            path: path.into(),
            active,
        });
    }
    assert_eq!(tracker.view()["connection"]["device"], "/dev/b");
    assert!(tracker.has_devices());
    // A silent connection comes back; an error forgets the devices.
    tracker.set_conn(Conn::Silent);
    tracker.set_conn(Conn::Silent);
    assert_eq!(tracker.view()["connection"]["state"], "silent");
    tracker.set_conn(Conn::Connected);
    assert_eq!(tracker.view()["connection"]["state"], "connected");
    tracker.set_conn(Conn::Error(Problem::Closed));
    assert!(!tracker.has_devices());
}

#[test]
fn medians_and_names() {
    assert_eq!(median(&VecDeque::new()), None);
    assert_eq!(median(&[5].into()), Some(5));
    assert_eq!(median(&[9, 1, 5].into()), Some(5));
    assert_eq!(median(&[4, 1, 3, 2].into()), Some(2));
    assert_eq!(
        (mode_name(0), mode_name(1), mode_name(2), mode_name(3)),
        ("none", "none", "2d", "3d")
    );
    for p in [
        Problem::Unreachable,
        Problem::Closed,
        Problem::Silent,
        Problem::NotGpsd,
        Problem::Refused,
    ] {
        assert!(!p.code().is_empty() && !p.message().is_empty());
    }
    assert_eq!(Problem::Silent.code(), "silent");
}

#[test]
fn the_source_comes_from_the_config() {
    let mut config = ferrospot_config::load_toml(crate::apply::tests::EXAMPLE).unwrap();
    let s = Source::from_config(&config);
    assert!(!s.enabled && s.use_location && !s.sky_card);
    assert_eq!(s.port, 2947);
    config.station.latitude = 38.627;
    config.station.longitude = -90.199;
    config.station.height_m = 12;
    config.gps.enabled = true;
    config.gps.host = "gpsd.lan".into();
    let s = Source::from_config(&config);
    assert_eq!(s.station, Some((38.627, -90.199, 12.0)));
    assert_eq!(s.host, "gpsd.lan");
}

fn full_view() -> Value {
    json!({
        "enabled": true,
        "sky_card": true,
        "location_precision": "grid6",
        "location": { "source": "gps", "lat": 38.627_123, "lon": -90.199_456, "alt_m": 150.0, "locator": "EM48vp" },
        "connection": { "state": "connected", "device": "/dev/ttyACM0", "devices": 1 },
        "fix": { "mode": "3d", "lat": 38.627_123, "lon": -90.199_456, "alt_m": 150.0, "speed_mps": 0.1, "track_deg": 12.0, "eph_m": 4.0, "used": 9, "visible": 14 },
        "clock": { "offset_ms": 120, "warn": false },
        "satellites": [[1, 0, 90.0, 45.0, 30.0, true]],
    })
}

#[test]
fn viewers_see_the_position_as_the_precision_allows() {
    let mut v = full_view();
    redact(&mut v);
    assert!(v["connection"].get("device").is_none(), "no device path");
    for key in ["lat", "lon", "alt_m", "speed_mps", "track_deg"] {
        assert!(v["fix"].get(key).is_none(), "{key}");
    }
    assert_eq!(v["fix"]["used"], 9);
    assert_eq!(v["location"]["locator"], "EM48vp");
    let (lat, lon) = locator::centre("EM48vp").unwrap();
    assert_eq!(v["location"]["lat"], round(lat, 6));
    assert_eq!(v["location"]["lon"], round(lon, 6));
    assert!(v["location"].get("alt_m").is_none());
    assert_eq!(v["clock"], full_view()["clock"]);
    assert_eq!(v["satellites"], full_view()["satellites"]);

    let mut v = full_view();
    v["location_precision"] = json!("grid4");
    redact(&mut v);
    assert_eq!(v["location"]["locator"], "EM48");

    let mut v = full_view();
    v["location_precision"] = json!("off");
    redact(&mut v);
    assert_eq!(v["location"], Value::Null);

    let mut v = full_view();
    v["location_precision"] = json!("exact");
    redact(&mut v);
    assert_eq!(v["location"], full_view()["location"]);
    assert_eq!(v["fix"], full_view()["fix"]);

    // GPS off, the configured position: the same rule.
    let mut v = json!({ "enabled": false, "location_precision": "grid6", "location": { "source": "config", "lat": 38.627, "lon": -90.199, "alt_m": 3.0 } });
    redact(&mut v);
    assert_eq!(v["location"]["locator"], "EM48vp");
    assert_eq!(v["location"]["source"], "config");
    // Nothing to show, or unreadable: nothing.
    let mut v = json!({ "location_precision": "grid6" });
    redact(&mut v);
    assert!(v.get("location").is_none());
    let mut v = json!({ "location_precision": "bogus", "location": { "lat": "x" } });
    redact(&mut v);
    assert_eq!(v["location"], Value::Null);
    assert_eq!(viewer_data("not json"), "null");
    let viewer: Value = serde_json::from_str(&viewer_data(&full_view().to_string())).unwrap();
    assert!(viewer["fix"].get("lat").is_none());
    // The typed stream's event and snapshot.
    let ev = crate::auth::viewer::event_data(Kind::Gps, &full_view().to_string()).unwrap();
    let ev: Value = serde_json::from_str(&ev).unwrap();
    assert!(ev["fix"].get("lat").is_none());
    let snap = json!({ "status": {}, "gps": full_view() }).to_string();
    let snap: Value = serde_json::from_str(&crate::auth::viewer::snapshot_data(&snap)).unwrap();
    assert!(snap["gps"]["fix"].get("lat").is_none());
}

#[tokio::test]
async fn lines_are_capped_and_split() {
    let data = format!("{}\nshort\r\nlast", "y".repeat(50));
    let mut r = LineReader::new(tokio::io::BufReader::with_capacity(8, data.as_bytes()), 16);
    assert_eq!(r.next().await.unwrap(), Read::TooLong);
    assert_eq!(r.next().await.unwrap(), Read::Line);
    assert_eq!(r.line(), b"short");
    assert_eq!(r.next().await.unwrap(), Read::Eof, "no line end: no line");
}

#[test]
fn backoff_doubles_up_to_the_cap_with_jitter() {
    let t = Timing::default();
    for (failures, base) in [(0u32, 1u64), (1, 2), (2, 4), (5, 32), (6, 60), (40, 60)] {
        let d = client::backoff(&t, failures);
        let base = Duration::from_secs(base);
        assert!(
            d >= base.saturating_sub(base / 5) && d <= base + base / 5,
            "{failures}: {d:?}"
        );
    }
}

#[tokio::test]
async fn the_connection_test_reports_what_gpsd_said() {
    let wait = Duration::from_millis(500);
    let (addr, _) = fake_gpsd(vec![session(SESSION_3D, 0)]).await;
    let host = addr.ip().to_string();
    let p = client::probe(&host, addr.port(), "", wait).await;
    assert!(p.ok, "{p:?}");
    assert_eq!(p.release.as_deref(), Some("3.25"));
    assert_eq!(p.devices, ["/dev/ttyACM0"]);
    assert_eq!(p.fix, Some("2d"), "the capture's first fix");

    let (addr, _) = fake_gpsd(vec![connected_then(Step::Hold)]).await;
    let p = client::probe(
        &host,
        addr.port(),
        "/dev/ttyACM0",
        Duration::from_millis(200),
    )
    .await;
    assert!(p.ok && p.fix.is_none(), "no fix in time: {p:?}");

    let (addr, _) = fake_gpsd(vec![connected_then(Step::Close)]).await;
    let p = client::probe(&host, addr.port(), "", wait).await;
    assert!(p.ok && p.fix.is_none(), "{p:?}");

    let (addr, _) = fake_gpsd(vec![vec![
        Step::Send(r#"{"class":"VERSION","release":"3.25"}"#.into()),
        Step::Watch,
        Step::Send("z".repeat(client::MAX_LINE + 1)),
        Step::Send(r#"{"class":"ERROR","message":"no"}"#.into()),
        Step::Hold,
    ]])
    .await;
    let p = client::probe(&host, addr.port(), "", wait).await;
    assert_eq!(
        (p.ok, p.error, p.release.as_deref()),
        (false, Some("refused"), Some("3.25"))
    );

    for (script, code) in [
        (
            vec![Step::Send("HTTP/1.1 400 Bad Request".into()), Step::Hold],
            "not_gpsd",
        ),
        (
            vec![Step::Send("w".repeat(client::MAX_LINE + 1)), Step::Hold],
            "not_gpsd",
        ),
        (vec![Step::Hold], "not_gpsd"),
        (vec![Step::Close], "closed"),
    ] {
        let (addr, _) = fake_gpsd(vec![script]).await;
        let p = client::probe(&host, addr.port(), "", Duration::from_millis(200)).await;
        assert_eq!((p.ok, p.error), (false, Some(code)), "{p:?}");
        assert!(p.message.is_some());
    }
    let addr = unused_addr().await;
    let p = client::probe(&host, addr.port(), "", wait).await;
    assert_eq!(p.error, Some("unreachable"));
}

// --- Routes ---------------------------------------------------------------

const PW: &str = "correct horse battery";

struct App {
    router: axum::Router,
    gps: Arc<Tracker>,
    t: TempLayout,
}

fn layout(tag: &str, extra: &str) -> TempLayout {
    let t = TempLayout::new(tag);
    std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
    std::fs::write(
        &t.paths.config,
        format!("{}\n{extra}", crate::apply::tests::EXAMPLE),
    )
    .unwrap();
    t
}

/// An app with an admin, so an anonymous request is a viewer's.
fn app(tag: &str) -> App {
    let t = layout(tag, "");
    let auth = Arc::new(crate::auth::Auth::new(Box::new(
        crate::auth::LocalAccounts::in_memory(crate::auth::PasswordParams::TEST),
    )));
    auth.identities.create_admin("admin", PW).unwrap();
    let (_tx, rx) = tokio::sync::watch::channel(false);
    let mut state =
        crate::app::State::with_shutdown(t.paths.clone(), Arc::new(Recorder::default()), rx, auth);
    state.gps_test_wait = Duration::from_millis(300);
    let gps = Arc::clone(&state.gps);
    App {
        router: crate::app::router(state),
        gps,
        t,
    }
}

async fn send(app: &axum::Router, req: Request<Body>) -> (StatusCode, Value) {
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

/// The admin's cookie and CSRF token.
async fn login(app: &axum::Router) -> (String, String) {
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "username": "admin", "password": PW }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let cookie = res.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    (cookie, body["csrf_token"].as_str().unwrap().to_owned())
}

fn req(
    method: &str,
    path: &str,
    session: Option<&(String, String)>,
    body: Option<&Value>,
) -> Request<Body> {
    let mut b = Request::builder().method(method).uri(path);
    if let Some((cookie, csrf)) = session {
        b = b
            .header(header::COOKIE, cookie)
            .header("x-csrf-token", csrf);
    }
    match body {
        Some(v) => b
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(v.to_string())),
        None => b.body(Body::empty()),
    }
    .unwrap()
}

#[tokio::test]
async fn the_gps_route_tells_viewers_less() {
    let a = app("gps-route");
    let src = Source {
        station: None,
        ..source("127.0.0.1:2947".parse().unwrap())
    };
    a.gps.configure(Some(&src));
    a.gps.set_conn(Conn::Connected);
    a.gps.message(Message::Tpv(proto::Tpv {
        mode: 3,
        lat: Some(38.627_123),
        lon: Some(-90.199_456),
        alt_m: Some(140.0),
        ..proto::Tpv::default()
    }));
    let (status, viewer) = send(&a.router, req("GET", "/api/v1/gps", None, None)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(viewer["location"]["locator"], "EM48vp");
    assert!(viewer["fix"].get("lat").is_none(), "{viewer}");
    let session = login(&a.router).await;
    let (_, full) = send(&a.router, req("GET", "/api/v1/gps", Some(&session), None)).await;
    assert_eq!(full["fix"]["lat"], 38.627_123);
    assert_eq!(full["location"]["lat"], 38.627_123);
}

#[tokio::test]
async fn the_settings_are_read_and_changed_in_the_config_file() {
    let a = app("gps-settings");
    let session = login(&a.router).await;
    let get = || req("GET", "/api/v1/gps/settings", Some(&session), None);
    let (status, _) = send(&a.router, req("GET", "/api/v1/gps/settings", None, None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "signed in only");
    let (status, got) = send(&a.router, get()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(got["enabled"], false);
    assert_eq!(got["port"], 2947);
    assert_eq!(got["location_precision"], "grid6");

    let new = json!({ "enabled": true, "host": "gpsd.lan", "port": 2947, "device": "", "use_location": true, "min_fix": "2d", "location_precision": "grid4", "sky_card": true });
    let put = |v: &Value| req("PUT", "/api/v1/gps/settings", Some(&session), Some(v));
    let (status, r) = send(&a.router, put(&new)).await;
    assert_eq!(status, StatusCode::OK, "{r}");
    assert_eq!(r["applied"], true);
    let (_, got) = send(&a.router, get()).await;
    assert_eq!(got, new);
    let text = std::fs::read_to_string(&a.t.paths.config).unwrap();
    assert!(
        text.contains("# Who may look without signing in"),
        "comments stay"
    );

    // Invalid settings are the apply's 422; an unknown key is ours.
    let (status, r) = send(&a.router, put(&json!({ "enabled": true, "host": "" }))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{r}");
    assert_eq!(r["errors"][0]["path"], "gps.host");
    let (status, r) = send(&a.router, put(&json!({ "speed": 1 }))).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, Some("bad_request"))
    );
}

#[tokio::test]
async fn settings_without_a_usable_config_file() {
    let a = app("gps-settings-none");
    let session = login(&a.router).await;
    let get = || req("GET", "/api/v1/gps/settings", Some(&session), None);
    let new = json!({ "enabled": false });
    let put = || req("PUT", "/api/v1/gps/settings", Some(&session), Some(&new));
    std::fs::remove_file(&a.t.paths.config).unwrap();
    let (status, got) = send(&a.router, get()).await;
    assert_eq!(
        (status, got["enabled"].as_bool()),
        (StatusCode::OK, Some(false)),
        "the defaults"
    );
    let (status, r) = send(&a.router, put()).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::CONFLICT, Some("no_config"))
    );

    std::fs::write(&a.t.paths.config, "[gps]\nport = \"x\"\n").unwrap();
    let (status, r) = send(&a.router, get()).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::CONFLICT, Some("config_invalid"))
    );
    std::fs::write(&a.t.paths.config, "not = = toml").unwrap();
    let (status, r) = send(&a.router, put()).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::CONFLICT, Some("config_invalid"))
    );

    // A directory where the file should be: unreadable.
    std::fs::remove_file(&a.t.paths.config).unwrap();
    std::fs::create_dir(&a.t.paths.config).unwrap();
    let (status, r) = send(&a.router, get()).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::INTERNAL_SERVER_ERROR, Some("read_failed"))
    );
    let (status, r) = send(&a.router, put()).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::INTERNAL_SERVER_ERROR, Some("read_failed"))
    );
}

#[tokio::test]
async fn the_connection_test_route() {
    let a = app("gps-test");
    let session = login(&a.router).await;
    let (addr, _) = fake_gpsd(vec![self::session(SESSION_3D, 0)]).await;
    let post =
        |v: &Value, s: Option<&(String, String)>| req("POST", "/api/v1/gps/test", s, Some(v));
    let body = json!({ "host": addr.ip().to_string(), "port": addr.port() });
    let (status, _) = send(&a.router, post(&body, None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "signed in only");
    let (status, r) = send(&a.router, post(&body, Some(&session))).await;
    assert_eq!(status, StatusCode::OK, "{r}");
    assert_eq!(r["ok"], true);
    assert_eq!(r["release"], "3.25");
    assert_eq!(r["devices"], json!(["/dev/ttyACM0"]));

    let (status, r) = send(
        &a.router,
        post(&json!({ "host": "bad host" }), Some(&session)),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(r["errors"][0]["path"], "gps.host");
    let (status, r) = send(&a.router, post(&json!({ "port": 1 }), Some(&session))).await;
    assert_eq!(
        (status, r["code"].as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, Some("bad_request"))
    );
}

#[test]
fn apply_reads_the_gps_source() {
    let t = layout("gps-source", "[gps]\nenabled = true\nhost = \"gpsd.lan\"\n");
    assert!(crate::apply::gps_source(&t.paths).unwrap().enabled);
    std::fs::write(&t.paths.config, "x").unwrap();
    assert!(crate::apply::gps_source(&t.paths).is_none());
}

#[tokio::test]
async fn the_server_starts_the_client_from_its_config() {
    let t = layout("gps-start", "");
    let state = crate::app::State::new(t.paths.clone(), Arc::new(Recorder::default()));
    start(&state);
    // GPS is off in the example: the configured position only.
    wait_view(&state.gps, "configured", |v| v["enabled"] == false).await;
}
