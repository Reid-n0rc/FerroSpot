//! The Prometheus text exposition format (version 0.0.4), written by hand:
//! `# HELP`, `# TYPE` and one line per sample. It is a few dozen lines, so a
//! client crate (and its registry, which would duplicate the counters the
//! server already keeps) isn't worth the binary size on the floor board
//! (NFR-1, decision 61).
//!
//! Every family the endpoint can export is a [`Family`] in [`FAMILIES`]. The
//! writer only accepts those, with exactly their label names, so the golden
//! list `docs/metrics.txt` (generated from [`FAMILIES`]) is the whole set of
//! names and labels a dashboard (#305) can query.

use std::fmt::Write as _;

/// A family's Prometheus type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Counter,
    Gauge,
    Histogram,
}

impl Kind {
    pub const fn name(self) -> &'static str {
        match self {
            Self::Counter => "counter",
            Self::Gauge => "gauge",
            Self::Histogram => "histogram",
        }
    }
}

/// One metric family: its name, type, label names and help text.
#[derive(Debug, PartialEq, Eq)]
pub struct Family {
    pub name: &'static str,
    pub kind: Kind,
    pub labels: &'static [&'static str],
    pub help: &'static str,
}

const fn family(
    name: &'static str,
    kind: Kind,
    labels: &'static [&'static str],
    help: &'static str,
) -> Family {
    Family {
        name,
        kind,
        labels,
        help,
    }
}

use Kind::{Counter, Gauge, Histogram};

pub const BUILD_INFO: Family = family(
    "ferrospot_build_info",
    Gauge,
    &["version", "revision", "arch"],
    "Always 1; the labels name the build.",
);
pub const CPU: Family = family(
    "process_cpu_seconds_total",
    Counter,
    &[],
    "CPU time the ferrospot server used, user and system.",
);
pub const RSS: Family = family(
    "process_resident_memory_bytes",
    Gauge,
    &[],
    "Resident memory of the ferrospot server.",
);
pub const FDS: Family = family(
    "process_open_fds",
    Gauge,
    &[],
    "Open file descriptors of the ferrospot server.",
);
pub const START: Family = family(
    "process_start_time_seconds",
    Gauge,
    &[],
    "When the ferrospot server started (Unix time).",
);
pub const UPTIME: Family = family(
    "ferrospot_uptime_seconds",
    Gauge,
    &[],
    "How long the ferrospot server has been running.",
);
pub const SERVICE_UP: Family = family(
    "ferrospot_service_up",
    Gauge,
    &["service"],
    "1 while the supervised service's process runs.",
);
pub const SERVICE_STATE: Family = family(
    "ferrospot_service_state",
    Gauge,
    &["service", "state"],
    "1 for the service's current state (running, starting, off, restarting, stopped, ...).",
);
pub const SERVICE_STATE_SECONDS: Family = family(
    "ferrospot_service_state_seconds",
    Gauge,
    &["service"],
    "Seconds since the service last went up or down.",
);
pub const SERVICE_RESTARTS: Family = family(
    "ferrospot_service_restarts_total",
    Counter,
    &["service"],
    "Times the service came up with a new process, seen since the first scrape (sampled every 5 s).",
);
pub const SERVICE_EXIT: Family = family(
    "ferrospot_service_last_exit_code",
    Gauge,
    &["service"],
    "Exit code of the service's last exit; 128 + N when signal N ended it.",
);
pub const FEED_CONNECTED: Family = family(
    "ferrospot_feed_connected",
    Gauge,
    &[],
    "1 while the server is connected to the MQTT broker.",
);
pub const FEED_CONNECTS: Family = family(
    "ferrospot_feed_connects_total",
    Counter,
    &[],
    "Connections to the MQTT broker made.",
);
pub const FEED_MESSAGES: Family = family(
    "ferrospot_feed_messages_total",
    Counter,
    &["service"],
    "Status messages received from each radio service.",
);
pub const MODEM_CONNECTED: Family = family(
    "ferrospot_modem_connected",
    Gauge,
    &[],
    "1 while MMDVM-Host has the modem open.",
);
pub const MODEM_MODE: Family = family(
    "ferrospot_modem_mode",
    Gauge,
    &["mode"],
    "1 for MMDVM-Host's current mode (idle, DMR, YSF, ...).",
);
pub const MODEM_TX: Family = family(
    "ferrospot_modem_transmitting",
    Gauge,
    &[],
    "1 while the hotspot transmits: a network call on air, or an RF call in duplex.",
);
pub const MODEM_RX: Family = family(
    "ferrospot_modem_receiving",
    Gauge,
    &[],
    "1 while an RF call is on air.",
);
pub const MODE_ENABLED: Family = family(
    "ferrospot_mode_enabled",
    Gauge,
    &["mode"],
    "1 when the mode is switched on in the config.",
);
pub const MODE_FAULT: Family = family(
    "ferrospot_mode_fault",
    Gauge,
    &["mode"],
    "1 when an enabled mode can't work (modem closed or failed, mode unsupported).",
);
pub const CALLS: Family = family(
    "ferrospot_calls_total",
    Counter,
    &["mode", "source"],
    "Calls started, by mode and source (rf or net).",
);
pub const CALL_ENDS: Family = family(
    "ferrospot_call_ends_total",
    Counter,
    &["mode", "source", "reason"],
    "Calls ended, by reason (end, lost, timeout, rejected, superseded).",
);
pub const AIRTIME: Family = family(
    "ferrospot_call_seconds_total",
    Counter,
    &["mode", "source"],
    "Airtime of the calls that ended, as MMDVM-Host measured it.",
);
pub const CALLS_ACTIVE: Family = family(
    "ferrospot_calls_active",
    Gauge,
    &["mode", "source"],
    "Calls on air now.",
);
pub const LAST_CALL: Family = family(
    "ferrospot_last_call_end_timestamp_seconds",
    Gauge,
    &["mode", "source"],
    "When the last call ended (Unix time).",
);
pub const LAST_BER: Family = family(
    "ferrospot_last_call_ber_percent",
    Gauge,
    &["mode", "source"],
    "Bit error rate of the last call, where MMDVM-Host reports one.",
);
pub const LAST_RSSI: Family = family(
    "ferrospot_last_call_rssi_dbm",
    Gauge,
    &["mode"],
    "Average RSSI of the last RF call, where the modem reports one.",
);
pub const DMR_LOGGED_IN: Family = family(
    "ferrospot_dmr_network_logged_in",
    Gauge,
    &["network"],
    "1 while DMRGateway is logged in to the configured DMR network.",
);
pub const DMR_LOGINS: Family = family(
    "ferrospot_dmr_network_logins_total",
    Counter,
    &["network"],
    "Logins to the DMR network; more than one means it reconnected.",
);
pub const DMR_FAILURES: Family = family(
    "ferrospot_dmr_network_failures_total",
    Counter,
    &["network"],
    "Times the DMR network refused or lost the login.",
);
pub const YSF_LINKED: Family = family(
    "ferrospot_ysf_linked",
    Gauge,
    &[],
    "1 while YSFGateway is linked to a reflector.",
);
pub const YSF_LINKS: Family = family(
    "ferrospot_ysf_links_total",
    Counter,
    &[],
    "Links and relinks YSFGateway made.",
);
pub const YSF_FAILURES: Family = family(
    "ferrospot_ysf_link_failures_total",
    Counter,
    &[],
    "Links that failed.",
);
pub const STREAM_EVENTS: Family = family(
    "ferrospot_stream_events_total",
    Counter,
    &[],
    "Events published on the live stream.",
);
pub const SSE_CLIENTS: Family = family(
    "ferrospot_sse_clients",
    Gauge,
    &[],
    "Live stream (SSE) clients connected now.",
);
pub const SSE_MAX: Family = family(
    "ferrospot_sse_clients_max",
    Gauge,
    &[],
    "Most live stream clients served at once.",
);
pub const SSE_REJECTED: Family = family(
    "ferrospot_sse_rejected_total",
    Counter,
    &[],
    "Live stream clients turned away because the limit was reached.",
);
pub const SSE_DROPPED: Family = family(
    "ferrospot_sse_dropped_events_total",
    Counter,
    &[],
    "Events a slow live stream client missed (it got a fresh snapshot instead).",
);
pub const HTTP_REQUESTS: Family = family(
    "ferrospot_http_requests_total",
    Counter,
    &["route", "code"],
    "HTTP requests by route class and status class (2xx, 3xx, 4xx, 5xx).",
);
pub const HTTP_DURATION: Family = family(
    "ferrospot_http_request_duration_seconds",
    Histogram,
    &["route"],
    "Time to the response headers, by route class.",
);
pub const LOGIN_FAILURES: Family = family(
    "ferrospot_login_failures_total",
    Counter,
    &["reason"],
    "Failed sign-ins: wrong password, wrong setup code, or refused by the rate limit.",
);
pub const HOSTFILE_UPDATED: Family = family(
    "ferrospot_hostfile_updated_timestamp_seconds",
    Gauge,
    &["file"],
    "When the copy in use was downloaded (Unix time).",
);
pub const HOSTFILE_CHECKED: Family = family(
    "ferrospot_hostfile_checked_timestamp_seconds",
    Gauge,
    &["file"],
    "When the upstream last confirmed or replaced the copy (Unix time).",
);
pub const HOSTFILE_ENTRIES: Family = family(
    "ferrospot_hostfile_entries",
    Gauge,
    &["file"],
    "Entries in the copy in use.",
);
pub const HOSTFILE_FETCHES: Family = family(
    "ferrospot_hostfile_fetches_total",
    Counter,
    &["file", "result"],
    "Download attempts by result (updated, not_modified, failed).",
);
pub const HOSTFILE_OK: Family = family(
    "ferrospot_hostfile_last_fetch_success",
    Gauge,
    &["file"],
    "1 when the last download attempt worked, 0 when it failed.",
);

/// Every family, in the order the endpoint writes them (checked by the
/// tests, which also make the golden list from it).
#[cfg(test)]
pub const FAMILIES: &[&Family] = &[
    &BUILD_INFO,
    &CPU,
    &RSS,
    &FDS,
    &START,
    &UPTIME,
    &SERVICE_UP,
    &SERVICE_STATE,
    &SERVICE_STATE_SECONDS,
    &SERVICE_RESTARTS,
    &SERVICE_EXIT,
    &FEED_CONNECTED,
    &FEED_CONNECTS,
    &FEED_MESSAGES,
    &MODEM_CONNECTED,
    &MODEM_MODE,
    &MODEM_TX,
    &MODEM_RX,
    &MODE_ENABLED,
    &MODE_FAULT,
    &CALLS,
    &CALL_ENDS,
    &AIRTIME,
    &CALLS_ACTIVE,
    &LAST_CALL,
    &LAST_BER,
    &LAST_RSSI,
    &DMR_LOGGED_IN,
    &DMR_LOGINS,
    &DMR_FAILURES,
    &YSF_LINKED,
    &YSF_LINKS,
    &YSF_FAILURES,
    &STREAM_EVENTS,
    &SSE_CLIENTS,
    &SSE_MAX,
    &SSE_REJECTED,
    &SSE_DROPPED,
    &HTTP_REQUESTS,
    &HTTP_DURATION,
    &LOGIN_FAILURES,
    &HOSTFILE_UPDATED,
    &HOSTFILE_CHECKED,
    &HOSTFILE_ENTRIES,
    &HOSTFILE_FETCHES,
    &HOSTFILE_OK,
];

/// The golden list (`docs/metrics.txt`): one `name type label,label` line
/// per family, for the dashboards' CI (#305).
#[cfg(test)]
pub fn golden() -> String {
    let mut out = String::from(
        "# FerroSpot /metrics families: name, type, labels. Generated from\n\
         # crates/ferrospot/src/metrics/text.rs (UPDATE_GOLDEN=1 cargo test); don't edit.\n",
    );
    for f in FAMILIES {
        let labels = if f.labels.is_empty() {
            "-".to_owned()
        } else {
            f.labels.join(",")
        };
        let _ = writeln!(out, "{} {} {labels}", f.name, f.kind.name());
    }
    out
}

/// Escape a label value: backslash, double quote and line feed.
fn escape(value: &str, out: &mut String) {
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            c => out.push(c),
        }
    }
}

/// A sample value as Prometheus reads it.
fn number(value: f64, out: &mut String) {
    if value.is_nan() {
        out.push_str("NaN");
    } else if value.is_infinite() {
        out.push_str(if value > 0.0 { "+Inf" } else { "-Inf" });
    } else {
        let _ = write!(out, "{value}");
    }
}

/// Builds one exposition.
#[derive(Debug, Default)]
pub struct Writer {
    out: String,
}

impl Writer {
    /// Start `family`: its `# HELP` and `# TYPE` lines.
    pub fn family(&mut self, family: &Family) {
        let _ = writeln!(self.out, "# HELP {} {}", family.name, family.help);
        let _ = writeln!(self.out, "# TYPE {} {}", family.name, family.kind.name());
    }

    /// One sample of `family` with these label values (one per label name).
    pub fn sample(&mut self, family: &Family, values: &[&str], value: f64) {
        self.line(family.name, "", family.labels, values, None, value);
    }

    /// A histogram's buckets (upper bounds and cumulative counts), sum and
    /// count.
    pub fn histogram(
        &mut self,
        family: &Family,
        values: &[&str],
        buckets: &[(f64, u64)],
        sum: f64,
        count: u64,
    ) {
        for &(le, n) in buckets {
            let mut bound = String::new();
            number(le, &mut bound);
            #[allow(clippy::cast_precision_loss)]
            self.line(
                family.name,
                "_bucket",
                family.labels,
                values,
                Some(&bound),
                n as f64,
            );
        }
        #[allow(clippy::cast_precision_loss)]
        self.line(
            family.name,
            "_bucket",
            family.labels,
            values,
            Some("+Inf"),
            count as f64,
        );
        self.line(family.name, "_sum", family.labels, values, None, sum);
        #[allow(clippy::cast_precision_loss)]
        self.line(
            family.name,
            "_count",
            family.labels,
            values,
            None,
            count as f64,
        );
    }

    fn line(
        &mut self,
        name: &str,
        suffix: &str,
        labels: &[&str],
        values: &[&str],
        le: Option<&str>,
        value: f64,
    ) {
        debug_assert_eq!(labels.len(), values.len(), "{name}: label values");
        self.out.push_str(name);
        self.out.push_str(suffix);
        let pairs = labels.iter().zip(values);
        if !labels.is_empty() || le.is_some() {
            self.out.push('{');
            let mut first = true;
            for (label, v) in pairs {
                if !first {
                    self.out.push(',');
                }
                first = false;
                self.out.push_str(label);
                self.out.push_str("=\"");
                escape(v, &mut self.out);
                self.out.push('"');
            }
            if let Some(le) = le {
                if !first {
                    self.out.push(',');
                }
                self.out.push_str("le=\"");
                self.out.push_str(le);
                self.out.push('"');
            }
            self.out.push('}');
        }
        self.out.push(' ');
        number(value, &mut self.out);
        self.out.push('\n');
    }

    pub fn finish(self) -> String {
        self.out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_family_is_its_four_parts() {
        // The table is built at compile time; this runs `family` itself.
        let f = family("x_total", Counter, &["a"], "help");
        assert_eq!(
            (f.name, f.kind, f.labels, f.help),
            ("x_total", Counter, &["a"][..], "help")
        );
    }

    #[test]
    fn lines_follow_the_text_format() {
        let mut w = Writer::default();
        w.family(&CALLS);
        w.sample(&CALLS, &["DMR", "rf"], 3.0);
        w.sample(&UPTIME, &[], 1.5);
        w.sample(&BUILD_INFO, &["0.1.0", "a\"b\\c\nd", "arm64"], 1.0);
        w.sample(&UPTIME, &[], f64::NAN);
        w.sample(&UPTIME, &[], f64::INFINITY);
        w.sample(&UPTIME, &[], f64::NEG_INFINITY);
        w.histogram(&HTTP_DURATION, &["api"], &[(0.005, 1), (0.1, 2)], 0.25, 3);
        w.histogram(
            &Family {
                labels: &[],
                ..HTTP_DURATION
            },
            &[],
            &[],
            0.0,
            0,
        );
        assert_eq!(
            w.finish(),
            "# HELP ferrospot_calls_total Calls started, by mode and source (rf or net).\n\
             # TYPE ferrospot_calls_total counter\n\
             ferrospot_calls_total{mode=\"DMR\",source=\"rf\"} 3\n\
             ferrospot_uptime_seconds 1.5\n\
             ferrospot_build_info{version=\"0.1.0\",revision=\"a\\\"b\\\\c\\nd\",arch=\"arm64\"} 1\n\
             ferrospot_uptime_seconds NaN\n\
             ferrospot_uptime_seconds +Inf\n\
             ferrospot_uptime_seconds -Inf\n\
             ferrospot_http_request_duration_seconds_bucket{route=\"api\",le=\"0.005\"} 1\n\
             ferrospot_http_request_duration_seconds_bucket{route=\"api\",le=\"0.1\"} 2\n\
             ferrospot_http_request_duration_seconds_bucket{route=\"api\",le=\"+Inf\"} 3\n\
             ferrospot_http_request_duration_seconds_sum{route=\"api\"} 0.25\n\
             ferrospot_http_request_duration_seconds_count{route=\"api\"} 3\n\
             ferrospot_http_request_duration_seconds_bucket{le=\"+Inf\"} 0\n\
             ferrospot_http_request_duration_seconds_sum 0\n\
             ferrospot_http_request_duration_seconds_count 0\n"
        );
    }

    /// Names follow Prometheus's conventions and never repeat; no label
    /// could carry a callsign, an ID or an address (#299).
    #[test]
    fn families_are_well_named_and_private() {
        let mut names: Vec<&str> = FAMILIES.iter().map(|f| f.name).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), FAMILIES.len(), "duplicate family");
        for f in FAMILIES {
            assert!(
                f.name
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'),
                "{}",
                f.name
            );
            assert_eq!(
                f.kind == Kind::Counter,
                f.name.ends_with("_total"),
                "{}: counters and only counters end in _total",
                f.name
            );
            for label in f.labels {
                for banned in [
                    "call",
                    "id",
                    "ip",
                    "addr",
                    "user",
                    "from",
                    "to",
                    "tg",
                    "talkgroup",
                ] {
                    assert_ne!(*label, banned, "{}", f.name);
                }
            }
        }
    }
}
