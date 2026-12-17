//! Capture format: JSON Lines, one record per line, ordered by `t`.
//!
//! ```json
//! {"t":1.25,"kind":"mqtt","topic":"mmdvm-host/json","payload":{"MMDVM":{...}}}
//! ```
//!
//! `t` is seconds since the start of the capture. `topic` has no prefix (the
//! publisher adds one). Captures from real hardware and generated scenarios
//! share this format, so either can be replayed by the simulator or loaded
//! as test fixtures. Later layers add `kind`s for serial frames and audio.

use std::io::{BufRead, Write};

use serde::{Deserialize, Serialize};
use serde_json::Value;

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
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

/// Read a capture, checking that times are valid and non-decreasing.
/// Blank lines and lines starting with `#` are skipped.
pub fn read(input: impl BufRead) -> Result<Vec<Record>, CaptureError> {
    let mut records = Vec::new();
    let mut last = 0.0_f64;
    for (i, line) in input.lines().enumerate() {
        let line = line?;
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let n = i + 1;
        let rec: Record = serde_json::from_str(trimmed)
            .map_err(|source| CaptureError::Parse { line: n, source })?;
        if !rec.t.is_finite() || rec.t < 0.0 {
            return Err(CaptureError::BadTime { line: n });
        }
        if rec.t < last {
            return Err(CaptureError::OutOfOrder { line: n, t: rec.t });
        }
        last = rec.t;
        records.push(rec);
    }
    Ok(records)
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
}
