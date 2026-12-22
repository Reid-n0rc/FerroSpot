//! Publish capture records to an MQTT broker in real time.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rumqttc::{AsyncClient, MqttOptions, QoS};
use serde_json::Value;

use crate::capture::{Record, validate_topic, validate_topic_syntax};

/// Minimum allowed playback speed multiplier.
pub const MIN_SPEED: f64 = 1e-3;
/// Maximum allowed playback speed multiplier.
pub const MAX_SPEED: f64 = 1e6;

/// Where and how to publish.
#[derive(Clone)]
pub struct Target {
    pub host: String,
    pub port: u16,
    pub credentials: Option<(String, String)>,
    /// Topic prefix without the trailing `/` (empty for none).
    pub prefix: String,
    /// Playback speed (2.0 = twice as fast).
    pub speed: f64,
    /// Answer MMDVM-Host's `modem` remote command with this body (on
    /// `mmdvm-host/response`), as the real MMDVM-Host does with
    /// `[Remote Control] Enable=1`. `None` = don't answer.
    pub modem_info: Option<Value>,
    /// Allow publishing control topics (`*/command`, `*/display-in`,
    /// `*/qso-info`, `*/dynamic`) in addition to telemetry (`*/json`).
    pub allow_control_topics: bool,
}

impl std::fmt::Debug for Target {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Target")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.credentials.as_ref().map(|c| &c.0))
            .field("prefix", &self.prefix)
            .field("speed", &self.speed)
            .field("allow_control_topics", &self.allow_control_topics)
            .finish_non_exhaustive()
    }
}

/// Full topic for a capture topic.
#[must_use]
pub fn full_topic(prefix: &str, topic: &str) -> String {
    if prefix.is_empty() {
        topic.to_owned()
    } else {
        format!("{prefix}/{topic}")
    }
}

/// Validate playback speed is finite and within `[MIN_SPEED, MAX_SPEED]`.
pub fn validate_speed(speed: f64) -> anyhow::Result<()> {
    anyhow::ensure!(
        speed.is_finite() && (MIN_SPEED..=MAX_SPEED).contains(&speed),
        "speed must be a finite number between {MIN_SPEED} and {MAX_SPEED}"
    );
    Ok(())
}

/// Compute the target [`Instant`] for a record at timestamp `t` (seconds) and
/// playback `speed`, returning an error instead of panicking on overflow or
/// non-finite values.
pub fn compute_due(start: Instant, t: f64, speed: f64) -> anyhow::Result<Instant> {
    anyhow::ensure!(t.is_finite() && t >= 0.0, "record time must be finite >= 0");
    anyhow::ensure!(
        speed.is_finite() && speed > 0.0,
        "speed must be finite and > 0"
    );
    let offset = Duration::try_from_secs_f64(t / speed)
        .map_err(|e| anyhow::anyhow!("invalid record delay (t={t}, speed={speed}): {e}"))?;
    start
        .checked_add(offset)
        .ok_or_else(|| anyhow::anyhow!("record timestamp overflows Instant (t={t}, speed={speed})"))
}

fn random_u64() -> u64 {
    use std::hash::{BuildHasher as _, Hasher as _, RandomState};

    #[cfg(unix)]
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let mut buf = [0_u8; 8];
        if std::io::Read::read_exact(&mut f, &mut buf).is_ok() {
            return u64::from_ne_bytes(buf);
        }
    }
    // Fallback for non-Unix targets (or if /dev/urandom is unavailable):
    // RandomState is seeded from the OS CSPRNG by Rust's stdlib.
    let mut h = RandomState::new().build_hasher();
    h.write_u128(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
    );
    h.finish()
}

/// Generate a random MQTT client ID (`ferrospot-sim-<16 hex chars>`) from OS
/// CSPRNG entropy so concurrent runs and `--loop` iterations do not collide.
#[must_use]
pub fn client_id() -> String {
    format!("ferrospot-sim-{:016x}", random_u64())
}

/// Replace every message-level `timestamp` with `now`, as the real service
/// would have stamped it at publish time.
pub fn restamp(payload: &mut Value, now: &str) {
    if let Some(obj) = payload.as_object_mut() {
        for body in obj.values_mut() {
            if let Some(ts) = body.get_mut("timestamp") {
                *ts = Value::String(now.to_owned());
            }
        }
    }
}

/// Playing faster than real time compresses the gaps between messages, so
/// call durations must shrink by the same factor or calls would overlap.
pub fn scale_durations(payload: &mut Value, speed: f64) {
    if !speed.is_finite() || speed <= 0.0 || (speed - 1.0).abs() < f64::EPSILON {
        return;
    }
    if let Some(obj) = payload.as_object_mut() {
        for body in obj.values_mut() {
            if let Some(d) = body.get_mut("duration")
                && let Some(x) = d.as_f64()
            {
                let scaled = ((x / speed) * 10.0).round() / 10.0;
                if scaled.is_finite() {
                    *d = Value::from(scaled);
                }
            }
        }
    }
}

fn is_gateway_link_topic(topic: &str) -> bool {
    matches!(topic, "ysf-gateway/json" | "dmr-gateway/json")
        || topic.ends_with("/ysf-gateway/json")
        || topic.ends_with("/dmr-gateway/json")
}

/// YSFGateway/DMRGateway publish link state retained (`WriteJSON(.., true)`).
/// Restrict `retain = true` strictly to gateway link topics so arbitrary
/// replayed records cannot poison retained broker state on other topics.
fn retained(topic: &str, payload: &Value) -> bool {
    is_gateway_link_topic(topic) && payload.get("link").is_some()
}

/// Aborts a spawned background task if dropped before explicit shutdown
/// (including early `?` returns or future cancellation).
struct AbortOnDrop(Option<tokio::task::JoinHandle<()>>);

impl AbortOnDrop {
    fn new(handle: tokio::task::JoinHandle<()>) -> Self {
        Self(Some(handle))
    }

    async fn shutdown_graceful(mut self) {
        if let Some(mut handle) = self.0.take()
            && tokio::time::timeout(Duration::from_millis(200), &mut handle)
                .await
                .is_err()
        {
            handle.abort();
            let _ = handle.await;
        }
    }

    async fn abort(mut self) {
        if let Some(handle) = self.0.take() {
            handle.abort();
            let _ = handle.await;
        }
    }
}

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        if let Some(handle) = self.0.take() {
            handle.abort();
        }
    }
}

/// `YYYY-MM-DDTHH:MM:SS.mmmZ`, the format of MMDVM-Host's `createTimestamp`.
#[must_use]
pub fn timestamp(t: SystemTime) -> String {
    let d = t.duration_since(UNIX_EPOCH).unwrap_or_default();
    let secs = d.as_secs();
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = i64::try_from(days).unwrap_or(0) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        (rem / 60) % 60,
        rem % 60,
        d.subsec_millis()
    )
}

/// Publish `records` (any iterator, possibly endless) in real time.
pub async fn run(target: &Target, records: impl Iterator<Item = Record>) -> anyhow::Result<()> {
    validate_speed(target.speed)?;
    if !target.prefix.is_empty() {
        validate_topic_syntax(&target.prefix)?;
    }
    let mut opts = MqttOptions::new(client_id(), target.host.clone(), target.port);
    opts.set_keep_alive(Duration::from_secs(30));
    if let Some((user, pass)) = &target.credentials {
        opts.set_credentials(user, pass);
    }
    let (client, mut events) = AsyncClient::new(opts, 256);
    // The event loop must be polled for anything to be sent; it reconnects
    // on its own after errors. Guarded by AbortOnDrop so early returns, errors,
    // cancellation, and `--loop` iterations never leak detached tasks.
    let responder = target.modem_info.clone().map(|info| {
        (
            full_topic(&target.prefix, "mmdvm-host/command"),
            full_topic(&target.prefix, "mmdvm-host/response"),
            info,
        )
    });
    let replies = client.clone();
    let event_loop = AbortOnDrop::new(tokio::spawn(async move {
        use rumqttc::{Event, Outgoing, Packet};
        loop {
            match events.poll().await {
                Ok(Event::Outgoing(Outgoing::Disconnect)) => break,
                // Subscriptions don't survive a reconnect: (re)subscribe on every ConnAck.
                Ok(Event::Incoming(Packet::ConnAck(_))) => {
                    if let Some((command, _, _)) = &responder
                        && let Err(e) = replies.subscribe(command, QoS::AtMostOnce).await
                    {
                        tracing::warn!(error = %e, "subscribe failed");
                    }
                }
                Ok(Event::Incoming(Packet::Publish(p))) => {
                    if let Some((command, response, info)) = &responder
                        && p.topic == *command
                        && p.payload.as_ref() == b"modem"
                    {
                        let mut body = info.clone();
                        if let Some(ts) = body.get_mut("timestamp") {
                            *ts = Value::String(timestamp(SystemTime::now()));
                        }
                        let bytes = serde_json::to_vec(&body).unwrap_or_default();
                        if let Err(e) = replies
                            .publish(response, QoS::AtMostOnce, false, bytes)
                            .await
                        {
                            tracing::warn!(error = %e, "modem reply failed");
                        }
                        tracing::info!("answered the modem command");
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    tracing::warn!(error = %e, "mqtt connection error; retrying");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            }
        }
    }));

    let result: anyhow::Result<u64> = async {
        let start = Instant::now();
        let mut sent = 0_u64;
        // Serial records are for `modem --replay`, not the broker.
        let mqtt = records.filter_map(|rec| Some((rec.t, rec.event.into_mqtt()?)));
        for (t, (topic, mut payload)) in mqtt {
            validate_topic(&topic, target.allow_control_topics)?;
            let due = compute_due(start, t, target.speed)?;
            tokio::time::sleep_until(due.into()).await;
            restamp(&mut payload, &timestamp(SystemTime::now()));
            scale_durations(&mut payload, target.speed);
            let full = full_topic(&target.prefix, &topic);
            let retain = retained(&full, &payload);
            client
                .publish(
                    full,
                    QoS::AtLeastOnce,
                    retain,
                    serde_json::to_vec(&payload)?,
                )
                .await?;
            sent += 1;
            if sent.is_multiple_of(100) {
                tracing::info!(sent, "published");
            }
        }
        // Let the last messages go out before the client is dropped.
        tokio::time::sleep(Duration::from_millis(500)).await;
        Ok(sent)
    }
    .await;

    if result.is_ok() {
        client.disconnect().await.ok();
        event_loop.shutdown_graceful().await;
    } else {
        event_loop.abort().await;
    }

    let sent = result?;
    tracing::info!(sent, "done");
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::capture::Event;
    use serde_json::json;

    #[test]
    fn timestamps_match_mmdvm_format() {
        assert_eq!(timestamp(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
        let t = UNIX_EPOCH + Duration::from_millis(1_797_430_728_123);
        assert_eq!(timestamp(t), "2026-12-16T14:18:48.123Z");
        let leap = UNIX_EPOCH + Duration::from_hours(264_384); // 2000-02-29
        assert_eq!(timestamp(leap), "2000-02-29T00:00:00.000Z");
    }

    #[test]
    fn restamps_and_prefixes() {
        let mut p = json!({"DMR": {"timestamp": "old", "slot": 2}});
        restamp(&mut p, "new");
        assert_eq!(p["DMR"]["timestamp"], "new");
        assert_eq!(full_topic("", "mmdvm-host/json"), "mmdvm-host/json");
        assert_eq!(
            full_topic("fsp/N0CALL", "mmdvm-host/json"),
            "fsp/N0CALL/mmdvm-host/json"
        );
        let mut d = json!({"DMR": {"duration": 10.0, "slot": 2}});
        scale_durations(&mut d, 4.0);
        assert_eq!(d["DMR"]["duration"], 2.5);
        scale_durations(&mut d, 1.0);
        assert_eq!(d["DMR"]["duration"], 2.5);
    }

    #[test]
    fn retained_only_on_gateway_link_topics() {
        let link = json!({"link": {"action": "linking"}});
        let status = json!({"status": {"message": "ok"}});

        assert!(retained("ysf-gateway/json", &link));
        assert!(retained("dmr-gateway/json", &link));
        assert!(retained("fsp/N0CALL/ysf-gateway/json", &link));
        assert!(retained("fsp/N0CALL/dmr-gateway/json", &link));

        assert!(!retained("ysf-gateway/json", &status));
        assert!(!retained("dmr-gateway/json", &status));
        assert!(!retained("mmdvm-host/json", &link));
        assert!(!retained("evil-ysf-gateway/json", &link));
        assert!(!retained("evil-dmr-gateway/json", &link));
        assert!(!retained("ysf-gateway/command", &link));
        assert!(!retained("other/json", &link));
    }

    #[test]
    fn compute_due_rejects_extreme_floats_without_panicking() {
        let start = Instant::now();
        assert!(compute_due(start, 0.0, 1.0).is_ok());
        assert!(compute_due(start, 10.5, 2.0).is_ok());

        for (t, speed) in [
            (f64::MAX, 1.0),
            (f64::INFINITY, 1.0),
            (f64::NEG_INFINITY, 1.0),
            (f64::NAN, 1.0),
            (-1.0, 1.0),
            (1e19, 1.0), // fits in Duration, overflows Instant::checked_add
            (1e20, 1.0), // overflows Duration::try_from_secs_f64
            (1.0, 1e-308),
            (1.0, 0.0),
            (1.0, -1.0),
            (1.0, f64::NAN),
            (1.0, f64::INFINITY),
        ] {
            assert!(
                compute_due(start, t, speed).is_err(),
                "expected Err for t={t}, speed={speed}"
            );
        }
    }

    #[test]
    fn client_id_is_random_and_well_formed() {
        let ids: HashSet<String> = (0..64).map(|_| client_id()).collect();
        assert_eq!(ids.len(), 64, "64 generated client IDs should be distinct");
        for id in &ids {
            let suffix = id.strip_prefix("ferrospot-sim-").expect("client ID prefix");
            assert_eq!(suffix.len(), 16);
            assert!(suffix.chars().all(|c| c.is_ascii_hexdigit()));
        }
    }

    #[tokio::test]
    async fn run_rejects_disallowed_topic_and_aborts_event_loop() {
        let target = Target {
            host: "127.0.0.1".into(),
            port: 1,
            credentials: None,
            prefix: String::new(),
            speed: 1.0,
            modem_info: None,
            allow_control_topics: false,
        };
        let recs = vec![Record {
            t: 0.0,
            event: Event::Mqtt {
                topic: "mmdvm-host/command".into(),
                payload: json!({}),
            },
        }];
        let err = run(&target, recs.into_iter()).await.unwrap_err();
        assert!(err.to_string().contains("--allow-control-topics"));
    }

    #[tokio::test]
    async fn run_rejects_extreme_timestamp_and_tiny_speed() {
        let mut target = Target {
            host: "127.0.0.1".into(),
            port: 1,
            credentials: None,
            prefix: String::new(),
            speed: 1.0,
            modem_info: None,
            allow_control_topics: false,
        };
        let recs = vec![Record {
            t: f64::MAX,
            event: Event::Mqtt {
                topic: "mmdvm-host/json".into(),
                payload: json!({}),
            },
        }];
        assert!(run(&target, recs.into_iter()).await.is_err());

        target.speed = 1e-308;
        let recs = vec![Record {
            t: 1.0,
            event: Event::Mqtt {
                topic: "mmdvm-host/json".into(),
                payload: json!({}),
            },
        }];
        assert!(run(&target, recs.into_iter()).await.is_err());
    }

    #[tokio::test]
    async fn abort_on_drop_terminates_spawned_task() {
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, Ordering};

        struct FlagOnDrop(Arc<AtomicBool>);
        impl Drop for FlagOnDrop {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }

        let dropped = Arc::new(AtomicBool::new(false));
        let flag = FlagOnDrop(Arc::clone(&dropped));
        let handle = tokio::spawn(async move {
            let _guard = flag;
            std::future::pending::<()>().await;
        });
        // Ensure the task has started polling before aborting.
        tokio::task::yield_now().await;
        let guard = AbortOnDrop::new(handle);
        guard.abort().await;
        assert!(dropped.load(Ordering::SeqCst));
    }
}
