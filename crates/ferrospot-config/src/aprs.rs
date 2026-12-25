//! `[aprs]`: FerroSpot's own APRS-IS client (#236, decision 110).
//!
//! One connection from `ferrospot` to an APRS-IS server of the user's
//! choice, never through a FerroSpot server. The G4KLX gateways' own APRS
//! output stays off whatever this section says (see `render`).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::ValidationError;

/// The APRS-IS server pool FerroSpot connects to unless the config names
/// another one.
pub const DEFAULT_APRS_SERVER: &str = "rotate.aprs2.net";

/// The APRS-IS user-defined filter port.
pub const DEFAULT_APRS_PORT: u16 = 14580;

/// Longest `filter`, well under the 512-byte APRS-IS line limit with the
/// rest of the login line.
pub const MAX_FILTER_BYTES: usize = 256;

/// The highest APRS-IS passcode (15 bits).
pub const MAX_PASSCODE: u16 = 32767;

/// The APRS-IS connection (`[aprs]`, #236). **Off by default.**
///
/// APRS-IS is public and archived (aprs.fi and others keep what it carries).
/// Without a `passcode` FerroSpot logs in receive-only and sends nothing but
/// its login line and keepalive comments. With one the server can verify
/// the login; nothing sends packets yet (the station beacon comes next).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Aprs {
    /// Connect to APRS-IS. Off by default.
    #[serde(default)]
    pub enabled: bool,
    /// The APRS-IS passcode that goes with `station.callsign`: a number
    /// from 0 to 32767. Unset (the default): a receive-only login. Stored
    /// in plain text here; never logged, sent back or exported.
    #[serde(default)]
    #[schemars(extend("writeOnly" = true))]
    pub passcode: Option<String>,
    /// The APRS-IS server's host name or IP address, without a port.
    /// `rotate.aprs2.net` (the Tier 2 pool) by default.
    #[serde(default = "default_server")]
    pub server: String,
    /// The server's TCP port: 14580 (the filter port) by default.
    #[serde(default = "default_port")]
    pub port: u16,
    /// Connect with TLS, checked against the system's CA certificates. Only
    /// for a server that offers TLS on `port`; the public pool's 14580 is
    /// plain TCP. Off by default.
    #[serde(default)]
    pub tls: bool,
    /// The APRS-IS server filter sent at login, e.g. `r/38.6/-90.2/50`
    /// (what the server sends back). Empty (the default): none. Printable
    /// ASCII, at most 256 bytes.
    #[serde(default)]
    pub filter: String,
}

/// The passcode is a secret: never in `{:?}` output.
impl std::fmt::Debug for Aprs {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Aprs")
            .field("enabled", &self.enabled)
            .field("passcode", &self.passcode.as_ref().map(|_| "[redacted]"))
            .field("server", &self.server)
            .field("port", &self.port)
            .field("tls", &self.tls)
            .field("filter", &self.filter)
            .finish()
    }
}

impl Aprs {
    /// The passcode as the number the login line takes; `None` when unset
    /// or not a passcode.
    #[must_use]
    pub fn passcode_number(&self) -> Option<u16> {
        let p = self.passcode.as_deref()?;
        let digits = !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit());
        p.parse().ok().filter(|n| digits && *n <= MAX_PASSCODE)
    }
}

fn default_server() -> String {
    DEFAULT_APRS_SERVER.into()
}

const fn default_port() -> u16 {
    DEFAULT_APRS_PORT
}

impl Default for Aprs {
    fn default() -> Self {
        Self {
            enabled: false,
            passcode: None,
            server: default_server(),
            port: DEFAULT_APRS_PORT,
            tls: false,
            filter: String::new(),
        }
    }
}

/// Check `[aprs]`.
pub(crate) fn validate(aprs: &Aprs, is_host: fn(&str) -> bool, errors: &mut Vec<ValidationError>) {
    if !is_host(&aprs.server) {
        errors.push(ValidationError::new(
            "aprs.server",
            "must be a hostname or IP address, without a port",
        ));
    }
    if aprs.port == 0 {
        errors.push(ValidationError::new(
            "aprs.port",
            "must be greater than zero",
        ));
    }
    if aprs.filter.len() > MAX_FILTER_BYTES
        || !aprs.filter.bytes().all(|b| (b' '..=b'~').contains(&b))
    {
        errors.push(ValidationError::new(
            "aprs.filter",
            "must be printable ASCII, at most 256 bytes",
        ));
    }
    // Never quote the value: it is a secret.
    if aprs.passcode.is_some() && aprs.passcode_number().is_none() {
        errors.push(ValidationError::new(
            "aprs.passcode",
            "must be a number from 0 to 32767",
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn errors(aprs: &Aprs) -> Vec<String> {
        let mut errors = Vec::new();
        validate(aprs, crate::validate::is_host, &mut errors);
        errors.into_iter().map(|e| e.path).collect()
    }

    #[test]
    fn off_by_default_on_the_public_pool() {
        let aprs: Aprs = toml::from_str("").unwrap();
        assert_eq!(aprs, Aprs::default());
        assert!(!aprs.enabled);
        assert!(!aprs.tls);
        assert_eq!(
            (aprs.server.as_str(), aprs.port),
            ("rotate.aprs2.net", 14580)
        );
        assert_eq!(errors(&aprs), Vec::<String>::new());
    }

    #[test]
    fn refuses_a_bad_server_port_or_filter() {
        let bad = Aprs {
            server: "rotate.aprs2.net:14580".into(),
            port: 0,
            filter: "r/1/2/3\r\nuser X".into(),
            ..Aprs::default()
        };
        assert_eq!(errors(&bad), ["aprs.server", "aprs.port", "aprs.filter"]);
        let long = Aprs {
            filter: "b".repeat(MAX_FILTER_BYTES + 1),
            ..Aprs::default()
        };
        assert_eq!(errors(&long), ["aprs.filter"]);
        let ok = Aprs {
            server: "192.0.2.1".into(),
            filter: "r/38.6/-90.2/50 b/N0CALL*".into(),
            ..Aprs::default()
        };
        assert_eq!(errors(&ok), Vec::<String>::new());
    }

    /// The passcode is write-only in the schema (decision 36), is a number
    /// from 0 to 32767, and never shows in `{:?}` or in an error.
    #[test]
    fn the_passcode_is_a_checked_secret() {
        let schema = serde_json::to_string(&crate::json_schema()).unwrap();
        assert!(
            crate::secrets::is_secret_setting("aprs.passcode"),
            "{schema}"
        );
        let with = |p: &str| Aprs {
            passcode: Some(p.into()),
            ..Aprs::default()
        };
        for (text, number) in [
            ("13023", Some(13023)),
            ("0", Some(0)),
            ("32767", Some(32767)),
        ] {
            assert_eq!(with(text).passcode_number(), number);
            assert_eq!(errors(&with(text)), Vec::<String>::new());
        }
        for bad in [
            "",
            "-1",
            "32768",
            "+1234",
            "12 34",
            "1234\r\nuser X",
            "123456",
        ] {
            let aprs = with(bad);
            assert_eq!(aprs.passcode_number(), None, "{bad:?}");
            let mut errs = Vec::new();
            validate(&aprs, crate::validate::is_host, &mut errs);
            assert_eq!(errs.len(), 1, "{bad:?}");
            assert_eq!(errs[0].path, "aprs.passcode");
            assert!(bad.is_empty() || !errs[0].message.contains(bad));
        }
        let debug = format!("{:?}", with("13023"));
        assert!(!debug.contains("13023"), "{debug}");
        assert!(debug.contains("[redacted]"), "{debug}");
    }
}
