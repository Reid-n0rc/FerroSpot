//! m17-gateway's MQTT status (#275, decision 51): M17 calls and the radio's
//! modem and mode, folded into the same snapshot as
//! MMDVM-Host's. Only one of m17-gateway and MMDVM-Host owns the radio at a
//! time, so m17-gateway's `Modem` and `MMDVM` messages fill the same modem
//! and mode fields.
//!
//! Message shapes are those of m17-gateway's `mqttstatus` package (jancona/m17
//! v0.11.7, `mqttstatus/messages.go` and `cmd/m17-gateway/mqttreporter.go`).
//! Each message on `m17-gateway/json` (and the retained
//! `m17-gateway/state/<type>`) is one object keyed by its type:
//! - `M17`: `src_callsign`, `dst_callsign` (start only), `source` (`rf`,
//!   `network`), `action` (`start`, `late_entry`, `end`, `lost`),
//!   `traffic_type`, `can`, `duration` (s), `ber` (%, RF only). An end has
//!   no callsigns: it closes the M17 call in progress. There is no RSSI, so
//!   M17 calls carry none.
//! - `Modem`, `MMDVM`: as MMDVM-Host's (`connection` may be `spi`).
//! - `link`: `action` (`linking`, `relinking`, `unlinked`, `failed`),
//!   `reason`, `reflector`, `module`, `protocol` (`m17`). A link the
//!   reflector accepted is `linking` with reason `established`. Not read
//!   yet (#275 part 2): it counts as the service being seen.
//! - `status`: lifecycle text only; it counts as the service being seen.
//! - `M17Packet` (SMS or data) and `M17GNSS` (position): the call model has
//!   no place for them yet, so they only count as the service being seen.
//!   An `M17GNSS` position is another station's location: if it is ever
//!   surfaced, decision 67's `location_precision` and the viewer rule
//!   (decision 53) apply to it.
//!
//! The config decides which service owns the radio (`owns_radio`): on a
//! station whose radio isn't an SX1255, m17-gateway's messages (retained
//! ones from an earlier setup included) change nothing.

use serde_json::Value;

use super::{Call, Snapshot, raw_str_of, str_of, trimmed_str_of};
use crate::dmrid::Lookup;

/// The mode name of M17 calls.
pub const M17: &str = "M17";

impl Snapshot {
    /// Fold one m17-gateway message of type `kind`. Returns whether
    /// anything changed.
    pub(super) fn m17_gateway(
        &mut self,
        kind: &str,
        body: &Value,
        ts: &str,
        ids: Option<&dyn Lookup>,
    ) -> bool {
        match kind {
            "M17" => self.m17_call(body, ts, ids),
            _ => false,
        }
    }

    fn m17_call(&mut self, body: &Value, ts: &str, ids: Option<&dyn Lookup>) -> bool {
        let Some(action) = raw_str_of(body, "action") else {
            return false;
        };
        match action {
            "start" | "late_entry" => {
                let Some(from) = trimmed_str_of(body, "src_callsign").filter(|s| !s.is_empty())
                else {
                    return false;
                };
                self.start(
                    Call {
                        mode: M17.into(),
                        source: str_of(body, "source").unwrap_or_default(),
                        slot: None,
                        from,
                        from_id: None,
                        name: None,
                        location: None,
                        lookup: None,
                        to: trimmed_str_of(body, "dst_callsign").unwrap_or_default(),
                        started: ts.to_owned(),
                        duration_s: None,
                        ber_pct: None,
                        loss_pct: None,
                        rssi_dbm: None,
                        state: "start".into(),
                        late_entry: action == "late_entry",
                        // m17-gateway's GNSS packets aren't read as positions yet (#176).
                        position: None,
                    },
                    ids,
                );
                true
            }
            "end" | "lost" => self.finish(M17, None, body, action),
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests;
