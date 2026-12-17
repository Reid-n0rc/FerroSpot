//! FerroSpot configuration: the single source-of-truth schema, its
//! validation, and the renderers that turn it into the INI files the
//! G4KLX programs read.

pub mod ini;
pub mod model;
pub mod render;
pub mod validate;

pub use model::Config;
pub use validate::{ValidationError, validate};

/// Errors raised while loading a configuration file.
#[derive(thiserror::Error)]
pub enum LoadError {
    #[error("config is not valid TOML: {}", format_parse_error(.0))]
    Parse(#[from] toml::de::Error),
    #[error("config failed validation: {}", format_errors(.0))]
    Invalid(Vec<ValidationError>),
}

impl std::fmt::Debug for LoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never delegate to `toml::de::Error`'s Debug/Display, which include
        // raw TOML source lines that may contain passwords.
        match self {
            Self::Parse(err) => f
                .debug_tuple("Parse")
                .field(&format_parse_error(err))
                .finish(),
            Self::Invalid(errors) => f.debug_tuple("Invalid").field(errors).finish(),
        }
    }
}

fn format_parse_error(err: &toml::de::Error) -> String {
    match err.span() {
        Some(span) => format!("{} (at bytes {}..{})", err.message(), span.start, span.end),
        None => err.message().to_owned(),
    }
}

fn format_errors(errors: &[ValidationError]) -> String {
    errors
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join("; ")
}

/// Parse and validate a TOML configuration document.
pub fn load_toml(text: &str) -> Result<Config, LoadError> {
    let config: Config = toml::from_str(text)?;
    let errors = validate(&config);
    if errors.is_empty() {
        Ok(config)
    } else {
        Err(LoadError::Invalid(errors))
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
    fn config_debug_redacts_dmr_and_mqtt_passwords() {
        let mut config = load_toml(include_str!("../tests/fixtures/full.toml")).unwrap();
        let mqtt_pw = "fixture-mqtt-password";
        config.mqtt = model::Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some(mqtt_pw.into()),
            topic_prefix: Some("ferrospot/N0CALL".into()),
        };
        let debug = format!("{config:?}");
        assert!(!debug.contains("fixture-bm-password"));
        assert!(!debug.contains("fixture-tgif-password"));
        assert!(!debug.contains(mqtt_pw));
        assert!(debug.contains("<redacted>"));
    }
}
