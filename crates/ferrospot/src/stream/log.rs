//! The `log` topic: FerroSpot's own warnings and errors, for a client that
//! asks for them (`?topics=log`). A `tracing` layer copies each one into a
//! small ring and a channel; nothing goes to disk. The G4KLX programs' logs
//! are not here (#146 leaves them to the logs work).
//!
//! FerroSpot never logs secrets (AGENTS.md, security rule). As a second line
//! of defence, a field whose name says it holds one is replaced by
//! `<redacted>`, and every line is cut to [`LINE_MAX`] characters without
//! control characters.

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::{Value, json};
use tokio::sync::broadcast;
use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::layer::{Context, Layer};

/// Lines kept for a new subscriber's snapshot.
pub const RECENT_MAX: usize = 50;
/// Longest line, in characters.
pub const LINE_MAX: usize = 512;

/// Log targets that never reach the `log` topic: the setup and recovery
/// codes (`auth::code`) are printed to the container log only, for whoever
/// can read it. A stream subscriber must not get them: a recovery code
/// signs in as a local admin (decision 35).
const CONSOLE_ONLY: [&str; 1] = ["ferrospot::auth::code"];

#[derive(Debug)]
struct Sink {
    recent: Mutex<VecDeque<Arc<str>>>,
    tx: broadcast::Sender<Arc<str>>,
}

fn sink() -> &'static Sink {
    static SINK: OnceLock<Sink> = OnceLock::new();
    SINK.get_or_init(|| Sink {
        recent: Mutex::new(VecDeque::with_capacity(RECENT_MAX)),
        tx: broadcast::channel(64).0,
    })
}

/// New log lines, as JSON.
pub fn subscribe() -> broadcast::Receiver<Arc<str>> {
    sink().tx.subscribe()
}

/// The last [`RECENT_MAX`] lines, oldest first, as a JSON array.
pub fn recent() -> Value {
    let recent = sink()
        .recent
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    Value::Array(
        recent
            .iter()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect(),
    )
}

/// Record one line.
pub fn publish(line: &Value) {
    let line: Arc<str> = line.to_string().into();
    let sink = sink();
    {
        let mut recent = sink
            .recent
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if recent.len() == RECENT_MAX {
            recent.pop_front();
        }
        recent.push_back(Arc::clone(&line));
    }
    let _ = sink.tx.send(line);
}

/// Whether a field name says it holds a secret.
fn is_secret(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["pass", "secret", "token", "key", "credential", "cookie"]
        .iter()
        .any(|s| name.contains(s))
}

fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control())
        .take(LINE_MAX)
        .collect()
}

#[derive(Default)]
struct Fields {
    message: String,
    rest: String,
}

impl Visit for Fields {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            let _ = write!(self.message, "{value:?}");
        } else if is_secret(field.name()) {
            let _ = write!(self.rest, " {}=<redacted>", field.name());
        } else {
            let _ = write!(self.rest, " {}={value:?}", field.name());
        }
    }

    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "message" {
            self.message.push_str(value);
        } else if is_secret(field.name()) {
            let _ = write!(self.rest, " {}=<redacted>", field.name());
        } else {
            let _ = write!(self.rest, " {}={value}", field.name());
        }
    }
}

/// The `tracing` layer that feeds the `log` topic: warnings and errors only.
#[derive(Debug, Clone, Copy, Default)]
pub struct LogLayer;

impl<S: Subscriber> Layer<S> for LogLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let level = *event.metadata().level();
        if level > Level::WARN || CONSOLE_ONLY.contains(&event.metadata().target()) {
            return;
        }
        let mut fields = Fields::default();
        event.record(&mut fields);
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        publish(&json!({
            "t": t,
            "level": level.as_str(),
            "target": clean(event.metadata().target()),
            "message": clean(&format!("{}{}", fields.message, fields.rest)),
        }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracing_subscriber::layer::SubscriberExt as _;

    #[test]
    fn warnings_and_errors_are_kept_without_secrets() {
        let subscriber = tracing_subscriber::registry().with(LogLayer);
        let mut rx = subscribe();
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!("not kept");
            tracing::warn!(password = "fixture-secret-1", api_key = %"fixture-secret-2", host = "b", "broker \x1b[31mfailed");
            tracing::error!(attempt = 3, "gave up");
        });
        let mut lines = Vec::new();
        while let Ok(line) = rx.try_recv() {
            lines.push(serde_json::from_str::<Value>(&line).unwrap());
        }
        // Other tests may log too; find ours.
        let warn = lines
            .iter()
            .find(|l| {
                l["message"]
                    .as_str()
                    .is_some_and(|m| m.starts_with("broker"))
            })
            .unwrap();
        assert_eq!(warn["level"], "WARN");
        let text = warn["message"].as_str().unwrap();
        assert!(!text.contains("fixture-secret"), "{text}");
        assert!(text.contains("password=<redacted>"), "{text}");
        assert!(text.contains("api_key=<redacted>"), "{text}");
        assert!(
            text.contains("host=b") || text.contains("host=\"b\""),
            "{text}"
        );
        assert!(!text.chars().any(char::is_control), "{text}");
        assert!(lines.iter().any(|l| l["level"] == "ERROR"));
        assert!(!lines.iter().any(|l| l["message"] == "not kept"));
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
    fn recent_is_capped_and_lines_are_cut() {
        for i in 0..RECENT_MAX + 3 {
            publish(&json!({ "message": i }));
        }
        assert_eq!(recent().as_array().unwrap().len(), RECENT_MAX);
        assert_eq!(clean(&"x".repeat(LINE_MAX + 9)).len(), LINE_MAX);
    }
}
