//! Dashboard feed (FR-9): subscribe to the services' MQTT JSON events and
//! keep a live status snapshot (mode, modem, per-service last seen, last
//! heard). Browsers get the snapshot and then every change over SSE.
//!
//! Event shapes follow the pinned MMDVM-Host and `YSFGateway` sources: each
//! message on `<service>/json` is an object with one top-level key (`DMR`,
//! `YSF`, `MMDVM`, `Modem`, `BER`, `RSSI`, `link`, `status`, …).

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ferrospot_config::model::Mqtt;
use serde::Serialize;
use serde_json::Value;
use tokio::sync::{broadcast, watch};

/// Entries kept in the last-heard list.
pub const LAST_HEARD_MAX: usize = 50;

/// One call, from its start to its end.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Call {
    pub mode: String,
    /// `rf` (heard on the radio) or `network`.
    pub source: String,
    /// DMR slot, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slot: Option<u8>,
    /// Callsign when known (YSF, or DMR ID lookup), else the numeric ID.
    pub from: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_id: Option<u64>,
    /// Talkgroup (`TG 91`), private call target, or YSF DG-ID / reflector.
    pub to: String,
    pub started: String,
    /// `None` while the call is active.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_s: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ber_pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loss_pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rssi_dbm: Option<i64>,
    /// `start`, `end`, `lost`, `timeout`, `rejected`…
    pub state: String,
}

/// Live status of the hotspot.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Snapshot {
    /// Whether the feed is connected to the broker.
    pub connected: bool,
    /// MMDVM-Host mode (`idle`, `DMR`, `YSF`, …).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modem_open: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modem_problem: Option<String>,
    /// Reflector `YSFGateway` is linked to, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ysf_link: Option<String>,
    /// Timestamp of the last message from each service.
    pub services: BTreeMap<String, String>,
    /// Newest first.
    pub last_heard: VecDeque<Call>,
}

fn str_of(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn f64_of(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64)
}

impl Snapshot {
    /// Fold one `<service>/json` message into the snapshot. Returns whether
    /// anything changed.
    pub fn apply(&mut self, service: &str, payload: &[u8], now: &str) -> bool {
        let Ok(Value::Object(top)) = serde_json::from_slice::<Value>(payload) else {
            return false;
        };
        let ts = top
            .values()
            .find_map(|v| str_of(v, "timestamp"))
            .unwrap_or_else(|| now.to_owned());
        self.services.insert(service.to_owned(), ts.clone());
        for (kind, body) in &top {
            match kind.as_str() {
                "MMDVM" => {
                    if let Some(mode) = str_of(body, "mode") {
                        self.mode = Some(mode);
                    }
                }
                "Modem" => {
                    if let Some(open) = body.get("open").and_then(Value::as_bool) {
                        self.modem_open = Some(open);
                        self.modem_problem = str_of(body, "problem");
                    }
                }
                "DMR" => self.dmr(body, &ts),
                "YSF" => self.ysf(body, &ts),
                // YSFGateway's link actions (schema.json): linking, relinking,
                // unlinked, failed. There is no separate "linked" event.
                "link" if service == "ysf-gateway" => match str_of(body, "action").as_deref() {
                    Some("linking" | "relinking") => self.ysf_link = str_of(body, "reflector"),
                    Some("unlinked" | "failed") => self.ysf_link = None,
                    _ => {}
                },
                _ => {}
            }
        }
        true
    }

    fn start(&mut self, call: Call) {
        // A new start on the same mode/slot ends any call still marked active.
        for c in &mut self.last_heard {
            if c.duration_s.is_none() && c.mode == call.mode && c.slot == call.slot {
                c.state = "superseded".into();
            }
        }
        self.last_heard.push_front(call);
        self.last_heard.truncate(LAST_HEARD_MAX);
    }

    fn active(&mut self, mode: &str, slot: Option<u8>) -> Option<&mut Call> {
        self.last_heard
            .iter_mut()
            .find(|c| c.mode == mode && c.slot == slot && c.state == "start")
    }

    fn finish(&mut self, mode: &str, slot: Option<u8>, body: &Value, action: &str) {
        if let Some(c) = self.active(mode, slot) {
            action.clone_into(&mut c.state);
            c.duration_s = f64_of(body, "duration");
            c.ber_pct = f64_of(body, "ber");
            c.loss_pct = f64_of(body, "loss");
            c.rssi_dbm = body
                .get("rssi")
                .and_then(|r| r.get("ave"))
                .and_then(Value::as_i64);
        }
    }

    fn dmr(&mut self, body: &Value, ts: &str) {
        let slot = body
            .get("slot")
            .and_then(Value::as_u64)
            .and_then(|s| u8::try_from(s).ok());
        let Some(action) = str_of(body, "action") else {
            return;
        };
        match action.as_str() {
            "start" | "late_entry" => {
                let src = body.get("src_id").and_then(Value::as_u64);
                let info = str_of(body, "src_info").filter(|s| !s.trim().is_empty());
                let dst = body
                    .get("dst_id")
                    .and_then(Value::as_u64)
                    .unwrap_or_default();
                let group = str_of(body, "group").as_deref() == Some("yes");
                self.start(Call {
                    mode: "DMR".into(),
                    source: str_of(body, "source").unwrap_or_default(),
                    slot,
                    from: info.unwrap_or_else(|| src.map_or_else(String::new, |s| s.to_string())),
                    from_id: src,
                    to: if group {
                        format!("TG {dst}")
                    } else {
                        dst.to_string()
                    },
                    started: ts.to_owned(),
                    duration_s: None,
                    ber_pct: None,
                    loss_pct: None,
                    rssi_dbm: None,
                    state: "start".into(),
                });
            }
            "end" | "lost" | "timeout" | "rejected" => self.finish("DMR", slot, body, &action),
            _ => {}
        }
    }

    fn ysf(&mut self, body: &Value, ts: &str) {
        let Some(action) = str_of(body, "action") else {
            return;
        };
        match action.as_str() {
            "start" | "late_entry" => {
                let dgid = body
                    .get("dg-id")
                    .and_then(Value::as_u64)
                    .unwrap_or_default();
                let reflector = str_of(body, "reflector").filter(|r| !r.trim().is_empty());
                self.start(Call {
                    mode: "YSF".into(),
                    source: str_of(body, "source").unwrap_or_default(),
                    slot: None,
                    from: str_of(body, "src_callsign")
                        .unwrap_or_default()
                        .trim()
                        .to_owned(),
                    from_id: None,
                    to: reflector.map_or_else(|| format!("DG-ID {dgid}"), |r| r.trim().to_owned()),
                    started: ts.to_owned(),
                    duration_s: None,
                    ber_pct: None,
                    loss_pct: None,
                    rssi_dbm: None,
                    state: "start".into(),
                });
            }
            "end" | "lost" | "timeout" | "rejected" => self.finish("YSF", None, body, &action),
            _ => {}
        }
    }
}

/// Shared feed state: the snapshot and a channel announcing changes.
#[derive(Debug)]
pub struct Feed {
    snapshot: Mutex<Snapshot>,
    changes: broadcast::Sender<()>,
}

impl Default for Feed {
    fn default() -> Self {
        Self {
            snapshot: Mutex::new(Snapshot::default()),
            changes: broadcast::channel(64).0,
        }
    }
}

impl Feed {
    pub fn snapshot(&self) -> Snapshot {
        self.snapshot
            .lock()
            .map_or_else(|_| Snapshot::default(), |s| s.clone())
    }

    pub fn subscribe(&self) -> broadcast::Receiver<()> {
        self.changes.subscribe()
    }

    fn update(&self, f: impl FnOnce(&mut Snapshot) -> bool) {
        let changed = self.snapshot.lock().is_ok_and(|mut s| f(&mut s));
        if changed {
            let _ = self.changes.send(());
        }
    }
}

/// How to reach the broker, derived from the config.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrokerTarget {
    pub host: String,
    pub port: u16,
    pub credentials: Option<(String, String)>,
    /// Topic prefix including the trailing `/`, or empty.
    pub prefix: String,
    /// MMDVM-Host has remote commands enabled (embedded broker only, see
    /// decision 11), so the feed may ask it for the modem info.
    pub remote_commands: bool,
}

impl BrokerTarget {
    pub fn from_config(mqtt: &Mqtt, embedded_port: u16, internal_password: Option<String>) -> Self {
        match mqtt {
            Mqtt::Embedded => Self {
                host: "127.0.0.1".into(),
                port: embedded_port,
                credentials: internal_password
                    .map(|p| (ferrospot_config::render::INTERNAL_MQTT_USER.to_owned(), p)),
                prefix: String::new(),
                remote_commands: true,
            },
            Mqtt::External {
                host,
                port,
                username,
                password,
                topic_prefix,
            } => Self {
                host: host.clone(),
                port: *port,
                credentials: username.clone().zip(password.clone()),
                prefix: topic_prefix
                    .as_ref()
                    .map_or_else(String::new, |p| format!("{p}/")),
                remote_commands: false,
            },
        }
    }

    /// Topic MMDVM-Host answers remote commands on.
    fn response_topic(&self) -> String {
        format!("{}mmdvm-host/response", self.prefix)
    }

    /// Service name from a topic like `<prefix>mmdvm-host/json`.
    fn service_of<'a>(&self, topic: &'a str) -> Option<&'a str> {
        topic
            .strip_prefix(self.prefix.as_str())?
            .strip_suffix("/json")
    }
}

/// Run the feed forever. Reconnects with backoff; switches broker when
/// `target` changes (after a config apply).
pub async fn run(feed: Arc<Feed>, mut target: watch::Receiver<Option<BrokerTarget>>) {
    use rumqttc::{AsyncClient, Event, MqttOptions, Packet, QoS};
    loop {
        let Some(t) = target.borrow_and_update().clone() else {
            feed.update(|s| std::mem::replace(&mut s.connected, false));
            if target.changed().await.is_err() {
                return;
            }
            continue;
        };
        let mut opts = MqttOptions::new(
            format!("ferrospot-feed-{}", std::process::id()),
            t.host.clone(),
            t.port,
        );
        opts.set_keep_alive(Duration::from_secs(30));
        if let Some((user, pass)) = &t.credentials {
            opts.set_credentials(user, pass);
        }
        let (client, mut events) = AsyncClient::new(opts, 32);
        let topic = format!("{}+/json", t.prefix);
        let mut backoff = Duration::from_secs(1);
        loop {
            tokio::select! {
                changed = target.changed() => {
                    let _ = client.disconnect().await;
                    if changed.is_err() {
                        return;
                    }
                    break;
                }
                ev = events.poll() => match ev {
                    Ok(Event::Incoming(Packet::ConnAck(_))) => {
                        backoff = Duration::from_secs(1);
                        if let Err(e) = client.subscribe(&topic, QoS::AtMostOnce).await {
                            tracing::warn!(error = %e, "feed: subscribe failed");
                        }
                        if t.remote_commands {
                            // MMDVM-Host publishes "Modem" only when it opens the
                            // modem; ask again so a reconnect doesn't lose it.
                            let reply = t.response_topic();
                            let command = format!("{}mmdvm-host/command", t.prefix);
                            if let Err(e) = client.subscribe(&reply, QoS::AtMostOnce).await {
                                tracing::warn!(error = %e, "feed: subscribe failed");
                            } else if let Err(e) =
                                client.publish(&command, QoS::AtMostOnce, false, "modem").await
                            {
                                tracing::warn!(error = %e, "feed: modem info request failed");
                            }
                        }
                        tracing::info!(host = %t.host, port = t.port, %topic, "feed: connected");
                        feed.update(|s| !std::mem::replace(&mut s.connected, true));
                    }
                    Ok(Event::Incoming(Packet::Publish(p))) => {
                        if p.topic == t.response_topic() {
                            if let Some(modem) = modem_reply(&p.payload) {
                                let now = now_rfc3339();
                                feed.update(|s| s.apply("mmdvm-host", &modem, &now));
                            }
                        } else if let Some(service) = t.service_of(&p.topic) {
                            let now = now_rfc3339();
                            feed.update(|s| s.apply(service, &p.payload, &now));
                        }
                    }
                    Ok(_) => {}
                    Err(e) => {
                        tracing::debug!(error = %e, "feed: connection error");
                        feed.update(|s| std::mem::replace(&mut s.connected, false));
                        tokio::time::sleep(backoff).await;
                        backoff = (backoff * 2).min(Duration::from_secs(30));
                    }
                }
            }
        }
    }
}

/// MMDVM-Host's reply to the `modem` remote command is the body of a
/// `Modem` message (its other replies are plain text such as `OK`/`KO`).
/// Returns it wrapped as a `Modem` message, or `None` for anything else.
fn modem_reply(payload: &[u8]) -> Option<Vec<u8>> {
    let body: Value = serde_json::from_slice(payload).ok()?;
    body.get("open")?.as_bool()?;
    serde_json::to_vec(&serde_json::json!({ "Modem": body })).ok()
}

fn now_rfc3339() -> String {
    let d = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    // Seconds since the epoch; the UI only needs ordering for this fallback.
    format!("@{}", d.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;

    const DMR_START: &str = r#"{"DMR":{"timestamp":"2026-12-16T16:40:00.000Z","source":"rf","action":"start","slot":2,"src_id":1234567,"dst_id":91,"group":"yes","src_info":"N0CALL"}}"#;
    const DMR_END: &str = r#"{"DMR":{"timestamp":"2026-12-16T16:40:05.000Z","action":"end","slot":2,"duration":5.1,"ber":0.4,"rssi":{"min":-60,"max":-50,"ave":-55}}}"#;

    #[test]
    fn modem_reply_is_wrapped_and_applied() {
        let reply = br#"{"timestamp":"t","open":true,"protocol":2,"description":"MMDVM_HS_Hat","modes":["DMR"]}"#;
        let wrapped = modem_reply(reply).unwrap();
        let mut s = Snapshot::default();
        s.apply("mmdvm-host", &wrapped, "now");
        assert_eq!(s.modem_open, Some(true));
        assert_eq!(modem_reply(b"OK"), None);
        assert_eq!(modem_reply(br#"{"timestamp":"t"}"#), None);
    }

    #[test]
    fn remote_commands_only_on_the_embedded_broker() {
        let embedded = BrokerTarget::from_config(&Mqtt::Embedded, 1883, None);
        assert!(embedded.remote_commands);
        assert_eq!(embedded.response_topic(), "mmdvm-host/response");
        let external = BrokerTarget::from_config(
            &Mqtt::External {
                host: "broker".into(),
                port: 1883,
                username: None,
                password: None,
                topic_prefix: Some("fsp/N0CALL".into()),
            },
            1883,
            None,
        );
        assert!(!external.remote_commands);
        assert_eq!(external.response_topic(), "fsp/N0CALL/mmdvm-host/response");
    }

    #[test]
    fn dmr_call_start_and_end() {
        let mut s = Snapshot::default();
        assert!(s.apply("mmdvm-host", DMR_START.as_bytes(), "now"));
        assert_eq!(s.last_heard[0].state, "start");
        assert_eq!(s.last_heard[0].to, "TG 91");
        assert_eq!(s.last_heard[0].from, "N0CALL");
        s.apply("mmdvm-host", DMR_END.as_bytes(), "now");
        let c = &s.last_heard[0];
        assert_eq!(c.state, "end");
        assert_eq!(c.duration_s, Some(5.1));
        assert_eq!(c.ber_pct, Some(0.4));
        assert_eq!(c.rssi_dbm, Some(-55));
        assert_eq!(s.services["mmdvm-host"], "2026-12-16T16:40:05.000Z");
    }

    #[test]
    fn dmr_without_src_info_uses_id_and_private_calls_have_no_tg() {
        let mut s = Snapshot::default();
        let msg = DMR_START
            .replace(r#""N0CALL""#, r#""""#)
            .replace(r#""yes""#, r#""no""#);
        s.apply("mmdvm-host", msg.as_bytes(), "now");
        assert_eq!(s.last_heard[0].from, "1234567");
        assert_eq!(s.last_heard[0].to, "91");
    }

    #[test]
    fn ysf_call_mode_modem_and_link() {
        let mut s = Snapshot::default();
        s.apply(
            "mmdvm-host",
            br#"{"MMDVM":{"mode":"YSF","timestamp":"t1"}}"#,
            "now",
        );
        s.apply(
            "mmdvm-host",
            br#"{"Modem":{"open":false,"problem":"no reply","timestamp":"t1"}}"#,
            "now",
        );
        s.apply(
            "mmdvm-host",
            br#"{"YSF":{"timestamp":"t2","src_callsign":"N0CALL    ","source":"rf","action":"start","dg-id":0,"reflector":""}}"#,
            "now",
        );
        s.apply(
            "ysf-gateway",
            br#"{"link":{"action":"linking","protocol":"fcs","reason":"startup","reflector":"FCS00120","timestamp":"t3"}}"#,
            "now",
        );
        assert_eq!(s.mode.as_deref(), Some("YSF"));
        assert_eq!(s.modem_open, Some(false));
        assert_eq!(s.modem_problem.as_deref(), Some("no reply"));
        assert_eq!(s.last_heard[0].from, "N0CALL");
        assert_eq!(s.last_heard[0].to, "DG-ID 0");
        assert_eq!(s.ysf_link.as_deref(), Some("FCS00120"));
        s.apply(
            "ysf-gateway",
            br#"{"link":{"action":"failed","reflector":"FCS00120","timestamp":"t4"}}"#,
            "now",
        );
        assert_eq!(s.ysf_link, None, "a failed link is not shown as linked");
        s.apply(
            "ysf-gateway",
            br#"{"link":{"action":"relinking","protocol":"fcs","reflector":"FCS00290","timestamp":"t5"}}"#,
            "now",
        );
        assert_eq!(s.ysf_link.as_deref(), Some("FCS00290"));
    }

    #[test]
    fn last_heard_is_bounded_and_newest_first() {
        let mut s = Snapshot::default();
        for i in 0..(LAST_HEARD_MAX + 5) {
            let msg = DMR_START
                .replace("1234567", &i.to_string())
                .replace("N0CALL", "");
            s.apply("mmdvm-host", msg.as_bytes(), "now");
        }
        assert_eq!(s.last_heard.len(), LAST_HEARD_MAX);
        assert_eq!(s.last_heard[0].from_id, Some((LAST_HEARD_MAX + 4) as u64));
        // Only the newest call on the slot is still active.
        assert_eq!(
            s.last_heard.iter().filter(|c| c.state == "start").count(),
            1
        );
    }

    #[test]
    fn ignores_garbage() {
        let mut s = Snapshot::default();
        assert!(!s.apply("mmdvm-host", b"not json", "now"));
        assert!(!s.apply("mmdvm-host", b"[1,2]", "now"));
        assert!(s.services.is_empty());
    }

    #[test]
    fn broker_target_and_topics() {
        let ext = Mqtt::External {
            host: "broker.lan".into(),
            port: 1884,
            username: Some("u".into()),
            password: Some("p".into()),
            topic_prefix: Some("fsp/N0CALL".into()),
        };
        let t = BrokerTarget::from_config(&ext, 1883, None);
        assert_eq!(t.prefix, "fsp/N0CALL/");
        assert_eq!(t.credentials, Some(("u".into(), "p".into())));
        assert_eq!(
            t.service_of("fsp/N0CALL/mmdvm-host/json"),
            Some("mmdvm-host")
        );
        assert_eq!(t.service_of("other/mmdvm-host/json"), None);
        let emb = BrokerTarget::from_config(&Mqtt::Embedded, 18831, Some("pw".into()));
        assert_eq!(emb.port, 18831);
        assert_eq!(emb.service_of("ysf-gateway/json"), Some("ysf-gateway"));
        assert_eq!(emb.credentials.unwrap().0, "fsp-internal");
    }
}
