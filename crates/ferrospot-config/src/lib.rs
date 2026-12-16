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
#[derive(Debug, thiserror::Error)]
pub enum LoadError {
    #[error("config is not valid TOML: {0}")]
    Parse(#[from] toml::de::Error),
    #[error("config failed validation: {}", format_errors(.0))]
    Invalid(Vec<ValidationError>),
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
}
