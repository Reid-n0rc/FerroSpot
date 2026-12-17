//! Minimal INI writer for the G4KLX file format.
//!
//! The G4KLX programs read `Key=Value` lines under `[Section]` headers into a
//! 500-byte `fgets` buffer, split keys with `strtok(..., " \t=\r\n")`, and for
//! unquoted values strip `#` comments and trailing spaces. A value containing a
//! line break or an overlong line could therefore inject extra keys or
//! sections, so the writer rejects control characters, invalid section/key
//! names, and lines exceeding 480 bytes, and wraps values in double quotes when
//! needed to preserve `#`, quotes, or trailing spaces verbatim.

use std::fmt::Write as _;

/// Maximum rendered byte length of any single INI line (including `\n`).
/// Kept safely below G4KLX's `BUFFER_SIZE = 500` `fgets` limit so a single
/// line can never be split across two reads.
const MAX_LINE_BYTES: usize = 480;

/// Errors raised while building an INI document.
///
/// Raw values are never included so secrets cannot leak through error messages.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IniError {
    #[error("invalid section name {section:?}")]
    InvalidSection { section: String },
    #[error("invalid key {key:?} in [{section}]")]
    BadKey { section: String, key: String },
    #[error("[{section}] {key}: value contains a control character")]
    ControlChar { section: String, key: String },
    #[error("[{section}] {key}: rendered line exceeds {MAX_LINE_BYTES} bytes")]
    LineTooLong { section: String, key: String },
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
            if !is_valid_section(&section.name) {
                return Err(IniError::InvalidSection {
                    section: section.name.clone(),
                });
            }
            if i > 0 {
                out.push('\n');
            }
            let _ = writeln!(out, "[{}]", section.name);
            for (key, value) in &section.entries {
                if !is_valid_key(key) {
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
                let quoted = needs_quotes(value);
                // Byte length of `key=value\n` or `key="value"\n`.
                let line_len = key.len() + 1 + value.len() + usize::from(quoted) * 2 + 1;
                if line_len > MAX_LINE_BYTES {
                    return Err(IniError::LineTooLong {
                        section: section.name.clone(),
                        key: key.clone(),
                    });
                }
                if quoted {
                    let _ = writeln!(out, "{key}=\"{value}\"");
                } else {
                    let _ = writeln!(out, "{key}={value}");
                }
            }
        }
        Ok(out)
    }
}

fn is_valid_section(name: &str) -> bool {
    !name.is_empty()
        && !name
            .chars()
            .any(|c| c.is_control() || c == '[' || c == ']')
        // Byte length of `[name]\n`.
        && name.len() + 3 <= MAX_LINE_BYTES
}

fn is_valid_key(key: &str) -> bool {
    !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
}

/// G4KLX `Conf.cpp` strips exactly one outer pair of `"` without escape
/// processing when a value both starts and ends with `"`; otherwise it strips
/// `#` comments and trailing spaces/tabs. Quoting whenever `#`, outer `"`, or
/// trailing `' '` is present preserves the exact value verbatim.
fn needs_quotes(value: &str) -> bool {
    value.contains('#') || value.starts_with('"') || value.ends_with('"') || value.ends_with(' ')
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
        for bad in ["", "Bad=Key", "Has Space", "Has\tTab", "Bad\nKey", "Key#1"] {
            let mut ini = Ini::new();
            ini.section("General").set(bad, "x");
            assert!(
                matches!(ini.render(), Err(IniError::BadKey { .. })),
                "key {bad:?}"
            );
        }
    }

    #[test]
    fn validates_section_names() {
        let too_long = "S".repeat(MAX_LINE_BYTES - 2); // `[` + name + `]\n` = 481 bytes
        for bad in [
            "",
            "Bad\nSection",
            "Bad[Section",
            "Bad]Section",
            "Tab\tHere",
            too_long.as_str(),
        ] {
            let mut ini = Ini::new();
            ini.section(bad).set("Key", "val");
            assert!(
                matches!(ini.render(), Err(IniError::InvalidSection { .. })),
                "section {bad:?}"
            );
        }

        let max_ok = "S".repeat(MAX_LINE_BYTES - 3); // `[` + name + `]\n` = 480 bytes
        let mut ini = Ini::new();
        ini.section(&max_ok).set("Key", "val");
        assert!(ini.render().is_ok());
    }

    #[test]
    fn auto_quotes_hash_quotes_and_trailing_space() {
        let mut ini = Ini::new();
        ini.section("MQTT")
            .set("Plain", "normal value")
            .set("WithHash", "pass#word")
            .set("WrappedQuotes", "\"quoted\"")
            .set("LeadingQuote", "\"lead")
            .set("TrailingQuote", "trail\"")
            .set("TrailingSpace", "padded ");
        assert_eq!(
            ini.render().unwrap(),
            "[MQTT]\n\
             Plain=normal value\n\
             WithHash=\"pass#word\"\n\
             WrappedQuotes=\"\"quoted\"\"\n\
             LeadingQuote=\"\"lead\"\n\
             TrailingQuote=\"trail\"\"\n\
             TrailingSpace=\"padded \"\n"
        );
    }

    #[test]
    fn rejects_overlong_lines_without_leaking_secret() {
        // Key="K" -> `K=` (2 bytes) + `\n` (1 byte) = 3 bytes overhead.
        let exact_ok = "a".repeat(MAX_LINE_BYTES - 3);
        let mut ini = Ini::new();
        ini.section("MQTT").set("K", &exact_ok);
        assert!(ini.render().is_ok());

        // Adding `#` triggers quoting (+2 bytes), pushing the line over 480 bytes.
        let quoted_too_long = format!("{}#", "a".repeat(MAX_LINE_BYTES - 4));
        let mut ini = Ini::new();
        ini.section("MQTT").set("K", &quoted_too_long);
        assert!(matches!(ini.render(), Err(IniError::LineTooLong { .. })));

        // >= 500-byte line (defeats G4KLX fgets 500-byte split) must fail without leaking secret.
        let secret = format!("topsecret-{}", "x".repeat(500));
        let mut ini = Ini::new();
        ini.section("MQTT").set("Password", &secret);
        let err = ini.render().unwrap_err();
        assert!(matches!(err, IniError::LineTooLong { .. }));
        assert!(!err.to_string().contains("topsecret"));
        assert!(!format!("{err:?}").contains("topsecret"));
    }
}
