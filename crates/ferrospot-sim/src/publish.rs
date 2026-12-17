//! Publish capture records to an MQTT broker in real time.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rumqttc::{AsyncClient, MqttOptions, QoS};
use serde_json::Value;

use crate::capture::{Event, Record};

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
}

impl std::fmt::Debug for Target {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Target")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.credentials.as_ref().map(|c| &c.0))
            .field("prefix", &self.prefix)
            .field("speed", &self.speed)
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
    if (speed - 1.0).abs() < f64::EPSILON {
        return;
    }
    if let Some(obj) = payload.as_object_mut() {
        for body in obj.values_mut() {
            if let Some(d) = body.get_mut("duration")
                && let Some(x) = d.as_f64()
            {
                *d = Value::from(((x / speed) * 10.0).round() / 10.0);
            }
        }
    }
}

/// YSFGateway/DMRGateway publish link state retained (`WriteJSON(.., true)`).
fn retained(payload: &Value) -> bool {
    payload.get("link").is_some()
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
    anyhow::ensure!(
        target.speed.is_finite() && target.speed > 0.0,
        "speed must be > 0"
    );
    let mut opts = MqttOptions::new(
        format!("ferrospot-sim-{}", std::process::id()),
        target.host.clone(),
        target.port,
    );
    opts.set_keep_alive(Duration::from_secs(30));
    if let Some((user, pass)) = &target.credentials {
        opts.set_credentials(user, pass);
    }
    let (client, mut events) = AsyncClient::new(opts, 256);
    // The event loop must be polled for anything to be sent; it reconnects
    // on its own after errors.
    let responder = target.modem_info.clone().map(|info| {
        (
            full_topic(&target.prefix, "mmdvm-host/command"),
            full_topic(&target.prefix, "mmdvm-host/response"),
            info,
        )
    });
    let replies = client.clone();
    tokio::spawn(async move {
        use rumqttc::{Event, Packet};
        loop {
            match events.poll().await {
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
    });

    let start = Instant::now();
    let mut sent = 0_u64;
    for rec in records {
        let due = start + Duration::from_secs_f64(rec.t / target.speed);
        tokio::time::sleep_until(due.into()).await;
        match rec.event {
            Event::Mqtt { topic, mut payload } => {
                restamp(&mut payload, &timestamp(SystemTime::now()));
                scale_durations(&mut payload, target.speed);
                let retain = retained(&payload);
                client
                    .publish(
                        full_topic(&target.prefix, &topic),
                        QoS::AtLeastOnce,
                        retain,
                        serde_json::to_vec(&payload)?,
                    )
                    .await?;
            }
        }
        sent += 1;
        if sent.is_multiple_of(100) {
            tracing::info!(sent, "published");
        }
    }
    // Let the last messages go out before the client is dropped.
    tokio::time::sleep(Duration::from_millis(500)).await;
    client.disconnect().await.ok();
    tracing::info!(sent, "done");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert!(retained(&json!({"link": {}})));
        let mut d = json!({"DMR": {"duration": 10.0, "slot": 2}});
        scale_durations(&mut d, 4.0);
        assert_eq!(d["DMR"]["duration"], 2.5);
        scale_durations(&mut d, 1.0);
        assert_eq!(d["DMR"]["duration"], 2.5);
        assert!(!retained(&json!({"DMR": {}})));
    }
}
