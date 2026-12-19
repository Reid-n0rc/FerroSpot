//! FerroSpot configuration: the single source-of-truth schema, its
//! validation, and the renderers that turn it into the INI files the
//! G4KLX programs read.

pub mod band_plan;
pub mod diagnostic;
pub mod diff;
pub mod hosts;
pub mod ini;
pub mod model;
pub mod options;
pub mod render;
pub mod secrets;
pub mod source_url;
pub mod validate;

use std::borrow::Cow;

pub use diagnostic::{Diagnostic, ParseError};
pub use diff::{Change, ChangeKind, Changes, diff};
pub use model::Config;
pub use validate::{ValidationError, validate, warnings};

/// Errors raised while loading a configuration file.
#[derive(thiserror::Error)]
pub enum LoadError {
    #[error("config is not valid TOML: {0}")]
    Parse(#[from] ParseError),
    #[error("config failed validation: {}", format_errors(.0))]
    Invalid(Vec<ValidationError>),
}

impl std::fmt::Debug for LoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // `ParseError` keeps no source text and no value from it, unlike
        // `toml::de::Error`'s Debug/Display, which quote raw source lines.
        match self {
            Self::Parse(err) => f.debug_tuple("Parse").field(&err.to_string()).finish(),
            Self::Invalid(errors) => f.debug_tuple("Invalid").field(errors).finish(),
        }
    }
}

/// Without the source text the location is unknown; [`load_toml`] resolves it.
impl From<toml::de::Error> for LoadError {
    fn from(err: toml::de::Error) -> Self {
        Self::Parse(err.into())
    }
}

/// Drop the offending value from serde's "wrong type/value/variant" messages:
/// `password = 12345` would otherwise be quoted back. The part after the last
/// ", expected " describes our own types, never the input.
pub(crate) fn without_value(message: &str) -> Cow<'_, str> {
    const QUOTES_VALUE: [&str; 4] = [
        "invalid type:",
        "invalid value:",
        "invalid length",
        "unknown variant",
    ];
    if !QUOTES_VALUE.iter().any(|start| message.starts_with(start)) {
        return Cow::Borrowed(message);
    }
    match message.rsplit_once(", expected ") {
        Some((_, expected)) => Cow::Owned(format!("invalid value, expected {expected}")),
        None => Cow::Borrowed("invalid value"),
    }
}

fn format_errors(errors: &[ValidationError]) -> String {
    let shown = errors
        .iter()
        .take(diagnostic::MAX_DIAGNOSTICS)
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join("; ");
    match errors.len().saturating_sub(diagnostic::MAX_DIAGNOSTICS) {
        0 => shown,
        1 => format!("{shown}; and 1 more problem"),
        more => format!("{shown}; and {more} more problems"),
    }
}

/// Parse and validate a TOML configuration document.
pub fn load_toml(text: &str) -> Result<Config, LoadError> {
    let config: Config =
        toml::from_str(text).map_err(|e| LoadError::Parse(ParseError::new(&e, text)))?;
    let errors = validate(&config);
    if errors.is_empty() {
        Ok(config)
    } else {
        Err(LoadError::Invalid(errors))
    }
}

/// Whether `[auth] anonymous_view` lets people look without signing in
/// (decision 44), read from a config file's text even when the rest of it has
/// mistakes, so a typo elsewhere can't open a dashboard its owner closed.
/// No file (`None`) or no setting: on, the default. A file that isn't TOML,
/// or an `auth` / `anonymous_view` of the wrong type: off (fails closed).
#[must_use]
pub fn anonymous_view(text: Option<&str>) -> bool {
    let Some(text) = text else { return true };
    let Ok(table) = text.parse::<toml::Table>() else {
        return false;
    };
    match table.get("auth") {
        None => true,
        Some(toml::Value::Table(auth)) => match auth.get("anonymous_view") {
            None => true,
            Some(value) => value.as_bool().unwrap_or(false),
        },
        Some(_) => false,
    }
}

/// JSON Schema for the configuration file, for editors and the web UI.
#[must_use]
pub fn json_schema() -> serde_json::Value {
    serde_json::to_value(schemars::schema_for!(Config)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unknown_fields() {
        let text =
            include_str!("../../../examples/ferrospot.toml").to_owned() + "\n[extra]\nfoo = 1\n";
        assert!(matches!(load_toml(&text), Err(LoadError::Parse(_))));
    }

    #[test]
    fn anonymous_view_is_on_by_default_and_fails_closed() {
        let base = include_str!("../../../examples/ferrospot.toml");
        assert!(anonymous_view(None), "no config file yet");
        assert!(anonymous_view(Some(base)), "no [auth] section");
        assert!(anonymous_view(Some("[auth]\n")), "no setting");
        assert!(anonymous_view(Some("[auth]\nanonymous_view = true\n")));
        assert!(!anonymous_view(Some("[auth]\nanonymous_view = false\n")));
        // A mistake elsewhere keeps the owner's choice.
        assert!(!anonymous_view(Some(
            "[auth]\nanonymous_view = false\n[station]\ncallsign = 5\n"
        )));
        for closed in [
            "[auth\nanonymous_view = true\n",
            "auth = true\n",
            "[auth]\nanonymous_view = \"yes\"\n",
        ] {
            assert!(!anonymous_view(Some(closed)), "{closed}");
        }
        let config = load_toml(base).unwrap();
        assert!(config.auth.anonymous_view, "the model's default agrees");
        let off = load_toml(&format!("{base}\n[auth]\nanonymous_view = false\n")).unwrap();
        assert!(!off.auth.anonymous_view);
    }

    #[test]
    fn schema_describes_station() {
        let schema = json_schema();
        assert!(schema.to_string().contains("callsign"));
    }

    #[test]
    fn parse_error_never_echoes_secret_source_lines() {
        let secret = "fixture-secret-value-99";
        let base = include_str!("../../../examples/ferrospot.toml");
        let cases = [
            // Unterminated string on a password line
            format!(
                "{base}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\npassword = \"{secret}\n"
            ),
            // Trailing syntax error on the same line as a password
            format!(
                "{base}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\npassword = \"{secret}\" junk\n"
            ),
            // Unknown field next to a password line
            format!(
                "{base}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\npassword = \"{secret}\"\nextra = 1\n"
            ),
        ];
        for text in cases {
            let err = load_toml(&text).unwrap_err();
            assert!(matches!(err, LoadError::Parse(_)));
            assert!(
                !err.to_string().contains(secret),
                "Display leaked secret: {err}"
            );
            assert!(
                !format!("{err:?}").contains(secret),
                "Debug leaked secret: {err:?}"
            );
        }
    }

    #[test]
    fn parse_error_never_echoes_a_mistyped_password() {
        let base = include_str!("../../../examples/ferrospot.toml");
        let external = "[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\n";
        for (password, secret) in [
            ("98765432", "98765432"),
            ("98765.25", "98765.25"),
            ("[\"fixture-secret\"]", "fixture-secret"),
            ("{ a = \"fixture-secret\" }", "fixture-secret"),
            ("2026-12-17", "2026-12-17"),
        ] {
            for text in [
                format!("{base}\n{external}password = {password}\n"),
                format!(
                    "{base}\n[[dmr.networks]]\nname = \"X\"\naddress = \"x.example\"\npassword = {password}\n"
                ),
            ] {
                let err = load_toml(&text).unwrap_err();
                assert!(matches!(err, LoadError::Parse(_)), "{password}: {err:?}");
                for shown in [err.to_string(), format!("{err:?}")] {
                    assert!(!shown.contains(secret), "leaked {password}: {shown}");
                }
            }
        }
        // The message still says what was expected.
        let err = load_toml(&format!("{base}\n{external}password = 98765432\n")).unwrap_err();
        assert!(err.to_string().contains("expected a string"), "{err}");
    }

    #[test]
    fn values_are_dropped_from_serde_messages() {
        for (message, want) in [
            (
                "invalid type: string \"a, expected b\", expected u16",
                "invalid value, expected u16",
            ),
            ("invalid value: integer `5`", "invalid value"),
            (
                "unknown variant `s3cret`, expected `embedded` or `external`",
                "invalid value, expected `embedded` or `external`",
            ),
            ("missing field `callsign`", "missing field `callsign`"),
        ] {
            assert_eq!(without_value(message), want);
        }
    }

    #[test]
    fn schema_documents_the_limits() {
        let schema = json_schema().to_string();
        for limit in [
            "64 ASCII bytes",
            "256 bytes",
            "291 bytes",
            "bytes, not characters",
            "36 bytes",
            "16 networks",
            "128 entries",
            "2 GHz",
            "RFC 1123",
        ] {
            assert!(schema.contains(limit), "schema doesn't mention {limit:?}");
        }
    }

    #[test]
    fn config_debug_redacts_dmr_and_mqtt_passwords() {
        let mut config = load_toml(include_str!("../tests/fixtures/full.toml")).unwrap();
        let mqtt_pw = "fixture-mqtt-password";
        config.mqtt = model::Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some(mqtt_pw.into()),
            topic_prefix: Some("ferrospot/N0CALL".into()),
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        config.dmr.networks[1].options = Some("TS2=31672;PASS=fixture-options-pass".into());
        let debug = format!("{config:?}");
        assert!(!debug.contains("fixture-options-pass"));
        assert!(debug.contains("TS2=31672;PASS=[hidden]"), "{debug}");
        assert!(!debug.contains("fixture-bm-password"));
        assert!(!debug.contains("fixture-tgif-password"));
        assert!(!debug.contains(mqtt_pw));
        assert!(debug.contains("<redacted>"));
    }
}
