//! Capture format: JSON Lines, one record per line, ordered by `t`.
//!
//! ```json
//! {"t":1.25,"kind":"mqtt","topic":"mmdvm-host/json","payload":{"MMDVM":{...}}}
//! {"t":1.30,"kind":"serial","dir":"to_modem","frame":"e00301"}
//! ```
//!
//! `t` is seconds since the start of the capture. `topic` has no prefix (the
//! publisher adds one). A `serial` record is one whole MMDVM frame as hex,
//! start byte and length included, and which way it went. Captures from real
//! hardware and generated scenarios share this format, so either can be
//! replayed by the simulator or loaded as test fixtures. A later layer adds
//! a `kind` for audio.

use std::io::{BufRead, Read as _, Write};

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

use crate::modem::frame;

/// Maximum length in bytes of a single capture line (including line ending).
pub const MAX_LINE_BYTES: usize = 64 * 1024;
/// Maximum number of records allowed in a single capture.
pub const MAX_RECORDS: usize = 100_000;

const CONTROL_TOPIC_SUFFIXES: &[&str] = &["/command", "/display-in", "/qso-info", "/dynamic"];

/// One captured event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Record {
    /// Seconds since the start of the capture.
    pub t: f64,
    #[serde(flatten)]
    pub event: Event,
}

/// What happened at `t`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Event {
    /// An MQTT message as published by a service.
    Mqtt { topic: String, payload: Value },
    /// A frame on the serial link between MMDVM-Host and the modem.
    Serial {
        dir: Direction,
        /// The frame as sent on the wire; always exactly one valid frame.
        #[serde(serialize_with = "to_hex", deserialize_with = "from_hex")]
        frame: Vec<u8>,
    },
}

impl Event {
    /// The topic and payload of an MQTT record.
    #[must_use]
    pub fn as_mqtt(&self) -> Option<(&str, &Value)> {
        match self {
            Self::Mqtt { topic, payload } => Some((topic, payload)),
            Self::Serial { .. } => None,
        }
    }

    /// [`as_mqtt`](Self::as_mqtt), by value.
    #[must_use]
    pub fn into_mqtt(self) -> Option<(String, Value)> {
        match self {
            Self::Mqtt { topic, payload } => Some((topic, payload)),
            Self::Serial { .. } => None,
        }
    }
}

/// Which way a serial frame went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    /// From MMDVM-Host to the modem.
    ToModem,
    /// From the modem to MMDVM-Host.
    FromModem,
}

fn to_hex<S: Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> {
    use std::fmt::Write as _;
    let mut hex = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(hex, "{b:02x}");
    }
    s.serialize_str(&hex)
}

fn from_hex<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
    use serde::de::Error as _;
    let hex = String::deserialize(d)?;
    if hex.len() % 2 != 0 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(D::Error::custom("frame must be hex digits, two per byte"));
    }
    let bytes: Vec<u8> = (0..hex.len())
        .step_by(2)
        .filter_map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok())
        .collect();
    frame::Frame::from_wire(&bytes).map_err(D::Error::custom)?;
    Ok(bytes)
}

/// Errors validating an MQTT topic name or prefix.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum TopicError {
    #[error("topic must not be empty")]
    Empty,
    #[error("topic {topic:?} contains a leading, trailing, or empty segment")]
    EmptySegment { topic: String },
    #[error("topic {topic:?} contains an MQTT wildcard ('+' or '#')")]
    Wildcard { topic: String },
    #[error("topic {topic:?} contains a control character")]
    ControlChar { topic: String },
    #[error("control topic {topic:?} is disallowed (pass --allow-control-topics to override)")]
    ControlTopicDisallowed { topic: String },
    #[error("topic {topic:?} is not a telemetry topic (must end in '/json')")]
    NotTelemetryTopic { topic: String },
}

/// Validate that a topic (or topic prefix) is structurally safe for MQTT
/// publishing: non-empty, no control characters, no MQTT wildcards (`+`, `#`),
/// and no leading, trailing, or empty (`//`) segments.
pub fn validate_topic_syntax(topic: &str) -> Result<(), TopicError> {
    if topic.is_empty() {
        return Err(TopicError::Empty);
    }
    if topic.chars().any(char::is_control) {
        return Err(TopicError::ControlChar {
            topic: topic.to_owned(),
        });
    }
    if topic.contains('+') || topic.contains('#') {
        return Err(TopicError::Wildcard {
            topic: topic.to_owned(),
        });
    }
    if topic.split('/').any(str::is_empty) {
        return Err(TopicError::EmptySegment {
            topic: topic.to_owned(),
        });
    }
    Ok(())
}

/// Validate a publish topic against the telemetry allowlist (`*/json`).
///
/// Control topics (`*/command`, `*/display-in`, `*/qso-info`, `*/dynamic`)
/// are rejected unless `allow_control_topics` is `true`. Structurally invalid
/// topics (wildcards, control characters, empty segments) are always rejected.
pub fn validate_topic(topic: &str, allow_control_topics: bool) -> Result<(), TopicError> {
    validate_topic_syntax(topic)?;
    if topic.ends_with("/json") {
        return Ok(());
    }
    if CONTROL_TOPIC_SUFFIXES
        .iter()
        .any(|suffix| topic.ends_with(suffix))
    {
        if allow_control_topics {
            return Ok(());
        }
        return Err(TopicError::ControlTopicDisallowed {
            topic: topic.to_owned(),
        });
    }
    Err(TopicError::NotTelemetryTopic {
        topic: topic.to_owned(),
    })
}

/// Errors reading a capture.
#[derive(Debug, thiserror::Error)]
pub enum CaptureError {
    #[error("line {line}: {source}")]
    Parse {
        line: usize,
        source: serde_json::Error,
    },
    #[error("line {line}: time {t} is before the previous record")]
    OutOfOrder { line: usize, t: f64 },
    #[error("line {line}: time must be a finite number >= 0")]
    BadTime { line: usize },
    #[error("line {line}: exceeds maximum line length of {max} bytes")]
    LineTooLong { line: usize, max: usize },
    #[error("capture exceeds maximum of {max} records")]
    TooManyRecords { max: usize },
    #[error("line {line}: {source}")]
    InvalidTopic { line: usize, source: TopicError },
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

fn read_bounded_line(
    input: &mut impl BufRead,
    buf: &mut Vec<u8>,
    max_bytes: usize,
    line: usize,
) -> Result<bool, CaptureError> {
    buf.clear();
    let limit = u64::try_from(max_bytes)
        .unwrap_or(u64::MAX)
        .saturating_add(1);
    let n = input.take(limit).read_until(b'\n', buf)?;
    if n == 0 {
        return Ok(false);
    }
    if buf.len() > max_bytes {
        return Err(CaptureError::LineTooLong {
            line,
            max: max_bytes,
        });
    }
    Ok(true)
}

fn read_with_limits(
    mut input: impl BufRead,
    max_line_bytes: usize,
    max_records: usize,
) -> Result<Vec<Record>, CaptureError> {
    let mut records = Vec::new();
    let mut last = 0.0_f64;
    let mut buf = Vec::new();
    let mut line_num = 0_usize;
    loop {
        line_num += 1;
        if !read_bounded_line(&mut input, &mut buf, max_line_bytes, line_num)? {
            break;
        }
        let line = std::str::from_utf8(&buf)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if records.len() >= max_records {
            return Err(CaptureError::TooManyRecords { max: max_records });
        }
        let rec: Record = serde_json::from_str(trimmed).map_err(|source| CaptureError::Parse {
            line: line_num,
            source,
        })?;
        if !rec.t.is_finite() || rec.t < 0.0 {
            return Err(CaptureError::BadTime { line: line_num });
        }
        if rec.t < last {
            return Err(CaptureError::OutOfOrder {
                line: line_num,
                t: rec.t,
            });
        }
        if let Some((topic, _)) = rec.event.as_mqtt() {
            validate_topic_syntax(topic).map_err(|source| CaptureError::InvalidTopic {
                line: line_num,
                source,
            })?;
        }
        last = rec.t;
        records.push(rec);
    }
    Ok(records)
}

/// Read a capture, checking that times are valid and non-decreasing, topics
/// are structurally valid, and line length and record count stay within safe
/// limits ([`MAX_LINE_BYTES`], [`MAX_RECORDS`]).
/// Blank lines and lines starting with `#` are skipped.
pub fn read(input: impl BufRead) -> Result<Vec<Record>, CaptureError> {
    read_with_limits(input, MAX_LINE_BYTES, MAX_RECORDS)
}

/// Write records as JSON Lines.
pub fn write(mut out: impl Write, records: &[Record]) -> std::io::Result<()> {
    for rec in records {
        serde_json::to_writer(&mut out, rec)?;
        out.write_all(b"\n")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trips() {
        let recs = vec![Record {
            t: 1.5,
            event: Event::Mqtt {
                topic: "mmdvm-host/json".into(),
                payload: json!({"MMDVM": {"timestamp": "x", "mode": "idle"}}),
            },
        }];
        let mut buf = Vec::new();
        write(&mut buf, &recs).unwrap();
        let text = String::from_utf8(buf.clone()).unwrap();
        assert!(text.starts_with(r#"{"t":1.5,"kind":"mqtt","topic":"mmdvm-host/json""#));
        assert_eq!(read(buf.as_slice()).unwrap(), recs);
    }

    #[test]
    fn skips_comments_and_rejects_bad_input() {
        let ok = "# header\n\n{\"t\":0,\"kind\":\"mqtt\",\"topic\":\"a/json\",\"payload\":{}}\n";
        assert_eq!(read(ok.as_bytes()).unwrap().len(), 1);
        let out_of_order = "{\"t\":2,\"kind\":\"mqtt\",\"topic\":\"a\",\"payload\":{}}\n{\"t\":1,\"kind\":\"mqtt\",\"topic\":\"a\",\"payload\":{}}";
        assert!(matches!(
            read(out_of_order.as_bytes()),
            Err(CaptureError::OutOfOrder { line: 2, .. })
        ));
        let negative = "{\"t\":-1,\"kind\":\"mqtt\",\"topic\":\"a\",\"payload\":{}}";
        assert!(matches!(
            read(negative.as_bytes()),
            Err(CaptureError::BadTime { line: 1 })
        ));
        let unknown_kind = "{\"t\":0,\"kind\":\"telepathy\"}";
        assert!(matches!(
            read(unknown_kind.as_bytes()),
            Err(CaptureError::Parse { line: 1, .. })
        ));
    }

    #[test]
    fn serial_records_round_trip_as_hex() {
        let recs = vec![
            Record {
                t: 0.5,
                event: Event::Serial {
                    dir: Direction::ToModem,
                    frame: vec![0xE0, 3, 0x01],
                },
            },
            Record {
                t: 0.5,
                event: Event::Serial {
                    dir: Direction::FromModem,
                    frame: vec![0xE0, 4, 0x70, 0x02],
                },
            },
        ];
        let mut buf = Vec::new();
        write(&mut buf, &recs).unwrap();
        let text = String::from_utf8(buf.clone()).unwrap();
        assert_eq!(
            text,
            "{\"t\":0.5,\"kind\":\"serial\",\"dir\":\"to_modem\",\"frame\":\"e00301\"}\n\
             {\"t\":0.5,\"kind\":\"serial\",\"dir\":\"from_modem\",\"frame\":\"e0047002\"}\n"
        );
        assert_eq!(read(buf.as_slice()).unwrap(), recs);
        assert_eq!(recs[0].event.as_mqtt(), None);
        assert_eq!(recs[0].event.clone().into_mqtt(), None);
        // Upper-case hex reads too.
        let upper = r#"{"t":0,"kind":"serial","dir":"from_modem","frame":"E00301"}"#;
        assert_eq!(read(upper.as_bytes()).unwrap().len(), 1);
    }

    #[test]
    fn malformed_serial_lines_are_refused_with_their_line_number() {
        let ok = r#"{"t":0,"kind":"serial","dir":"to_modem","frame":"e00300"}"#;
        for bad in [
            // Truncated: the length byte says 4 bytes, three are there.
            r#"{"t":1,"kind":"serial","dir":"to_modem","frame":"e00470"}"#,
            // Two frames on one line.
            r#"{"t":1,"kind":"serial","dir":"to_modem","frame":"e00300e00300"}"#,
            r#"{"t":1,"kind":"serial","dir":"to_modem","frame":"550300"}"#,
            r#"{"t":1,"kind":"serial","dir":"to_modem","frame":"e003z0"}"#,
            r#"{"t":1,"kind":"serial","dir":"to_modem","frame":"e0030"}"#,
            r#"{"t":1,"kind":"serial","dir":"to_modem","frame":""}"#,
            r#"{"t":1,"kind":"serial","dir":"sideways","frame":"e00300"}"#,
            r#"{"t":1,"kind":"serial","dir":"to_modem"}"#,
            // The JSON itself cut off.
            r#"{"t":1,"kind":"serial","dir":"to_modem","fra"#,
        ] {
            let text = format!("{ok}\n{bad}\n");
            let err = read(text.as_bytes()).unwrap_err();
            assert!(
                matches!(err, CaptureError::Parse { line: 2, .. }),
                "{bad}: {err}"
            );
            assert!(err.to_string().starts_with("line 2: "), "{err}");
        }
    }

    #[test]
    fn validates_telemetry_and_control_topics() {
        for ok in [
            "mmdvm-host/json",
            "ysf-gateway/json",
            "dmr-gateway/json",
            "fsp/N0CALL/mmdvm-host/json",
        ] {
            assert_eq!(validate_topic(ok, false), Ok(()), "telemetry {ok}");
            assert_eq!(validate_topic(ok, true), Ok(()), "telemetry opt-in {ok}");
        }

        for control in [
            "mmdvm-host/command",
            "mmdvm-host/display-in",
            "mmdvm-host/qso-info",
            "dmr-gateway/dynamic",
            "fsp/N0CALL/mmdvm-host/command",
        ] {
            assert!(
                matches!(
                    validate_topic(control, false),
                    Err(TopicError::ControlTopicDisallowed { .. })
                ),
                "control topic {control} must be rejected by default"
            );
            assert_eq!(
                validate_topic(control, true),
                Ok(()),
                "control topic {control} must be allowed with opt-in"
            );
        }

        for non_telemetry in ["mmdvm-host/response", "json", "command", "other/topic"] {
            assert!(
                matches!(
                    validate_topic(non_telemetry, false),
                    Err(TopicError::NotTelemetryTopic { .. })
                ),
                "non-telemetry {non_telemetry} must be rejected"
            );
            assert!(
                matches!(
                    validate_topic(non_telemetry, true),
                    Err(TopicError::NotTelemetryTopic { .. })
                ),
                "non-telemetry {non_telemetry} must remain rejected even with opt-in"
            );
        }

        for bad_syntax in [
            "",
            "/mmdvm-host/json",
            "mmdvm-host/json/",
            "mmdvm-host//json",
            "+/json",
            "#",
            "mmdvm-host/#",
            "+/command",
            "mmdvm-host\0/json",
            "mmdvm-host\n/json",
            "mmdvm-host\t/command",
        ] {
            assert!(
                validate_topic(bad_syntax, false).is_err(),
                "invalid syntax {bad_syntax:?} must be rejected"
            );
            assert!(
                validate_topic(bad_syntax, true).is_err(),
                "invalid syntax {bad_syntax:?} must be rejected even with opt-in"
            );
        }
    }

    #[test]
    fn enforces_line_length_and_record_count_bounds() {
        // Oversized line (without newline) hits LineTooLong without unbounded allocation.
        let huge = vec![b'x'; MAX_LINE_BYTES + 1];
        assert!(matches!(
            read(huge.as_slice()),
            Err(CaptureError::LineTooLong {
                line: 1,
                max: MAX_LINE_BYTES
            })
        ));

        // Oversized valid JSON line on line 2 reports line 2.
        let mut two_lines =
            b"{\"t\":0,\"kind\":\"mqtt\",\"topic\":\"mmdvm-host/json\",\"payload\":{}}\n".to_vec();
        two_lines.extend(std::iter::repeat_n(b'a', MAX_LINE_BYTES + 1));
        assert!(matches!(
            read(two_lines.as_slice()),
            Err(CaptureError::LineTooLong {
                line: 2,
                max: MAX_LINE_BYTES
            })
        ));

        // Exact line-length limit succeeds.
        let prefix = r#"{"t":0,"kind":"mqtt","topic":"a/json","payload":{"s":""#;
        let suffix = "\"}}\n";
        let pad = MAX_LINE_BYTES - prefix.len() - suffix.len();
        let exact = format!("{prefix}{}{suffix}", "x".repeat(pad));
        assert_eq!(exact.len(), MAX_LINE_BYTES);
        assert_eq!(read(exact.as_bytes()).unwrap().len(), 1);

        // Record count limit via helper (fast exact boundary check).
        let three_records = "{\"t\":0,\"kind\":\"mqtt\",\"topic\":\"a/json\",\"payload\":{}}\n\
                             {\"t\":1,\"kind\":\"mqtt\",\"topic\":\"a/json\",\"payload\":{}}\n\
                             {\"t\":2,\"kind\":\"mqtt\",\"topic\":\"a/json\",\"payload\":{}}\n";
        assert_eq!(
            read_with_limits(three_records.as_bytes(), MAX_LINE_BYTES, 3)
                .unwrap()
                .len(),
            3
        );
        assert!(matches!(
            read_with_limits(three_records.as_bytes(), MAX_LINE_BYTES, 2),
            Err(CaptureError::TooManyRecords { max: 2 })
        ));

        // Structurally invalid topic in capture file is rejected.
        let wildcard = "{\"t\":0,\"kind\":\"mqtt\",\"topic\":\"mmdvm-host/#\",\"payload\":{}}\n";
        assert!(matches!(
            read(wildcard.as_bytes()),
            Err(CaptureError::InvalidTopic {
                line: 1,
                source: TopicError::Wildcard { .. }
            })
        ));
    }
}
