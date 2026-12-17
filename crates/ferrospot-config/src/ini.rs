//! Minimal INI writer for the G4KLX file format.
//!
//! The G4KLX programs read `Key=Value` lines under `[Section]` headers and
//! have no escaping. A value containing a line break could therefore inject
//! extra keys or sections, so the writer refuses control characters outright.

use std::fmt::Write as _;

/// Errors raised while building an INI document.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IniError {
    #[error("[{section}] {key}: value contains a control character")]
    ControlChar { section: String, key: String },
    #[error("invalid key {key:?} in [{section}]")]
    BadKey { section: String, key: String },
}

/// An ordered INI document.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Ini {
    sections: Vec<Section>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Section {
    name: String,
    entries: Vec<(String, String)>,
}

impl Ini {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Start a new section; following `set` calls add to it.
    pub fn section(&mut self, name: &str) -> &mut Self {
        self.sections.push(Section {
            name: name.to_owned(),
            entries: Vec::new(),
        });
        self
    }

    /// Add `key=value` to the current section.
    ///
    /// # Panics
    /// If called before any `section`, which is a programming error.
    #[allow(clippy::needless_pass_by_value)] // by value so literals and numbers read naturally
    #[allow(clippy::expect_used)] // documented programmer-error panic when called before section()
    pub fn set(&mut self, key: &str, value: impl ToString) -> &mut Self {
        let section = self
            .sections
            .last_mut()
            .expect("Ini::set called before Ini::section");
        section.entries.push((key.to_owned(), value.to_string()));
        self
    }

    /// Serialise, rejecting anything that could break the line format.
    pub fn render(&self) -> Result<String, IniError> {
        let mut out = String::new();
        for (i, section) in self.sections.iter().enumerate() {
            if i > 0 {
                out.push('\n');
            }
            let _ = writeln!(out, "[{}]", section.name);
            for (key, value) in &section.entries {
                if key.is_empty()
                    || !key
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == ' ')
                {
                    return Err(IniError::BadKey {
                        section: section.name.clone(),
                        key: key.clone(),
                    });
                }
                if value.chars().any(char::is_control) {
                    return Err(IniError::ControlChar {
                        section: section.name.clone(),
                        key: key.clone(),
                    });
                }
                let _ = writeln!(out, "{key}={value}");
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_sections_in_order() {
        let mut ini = Ini::new();
        ini.section("General")
            .set("Callsign", "N0CALL")
            .set("Id", 1);
        ini.section("Log").set("MQTTLevel", 1);
        assert_eq!(
            ini.render().unwrap(),
            "[General]\nCallsign=N0CALL\nId=1\n\n[Log]\nMQTTLevel=1\n"
        );
    }

    #[test]
    fn rejects_newline_injection() {
        let mut ini = Ini::new();
        ini.section("Modem")
            .set("UARTPort", "/dev/x\n[DMR]\nEnable=1");
        assert!(matches!(ini.render(), Err(IniError::ControlChar { .. })));
    }

    #[test]
    fn rejects_bad_keys() {
        let mut ini = Ini::new();
        ini.section("General").set("Bad=Key", "x");
        assert!(matches!(ini.render(), Err(IniError::BadKey { .. })));
    }
}
