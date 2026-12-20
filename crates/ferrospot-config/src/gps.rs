//! `[gps]`: position and a clock check from a gpsd server (#284).
//!
//! FerroSpot is a client of gpsd's JSON protocol over TCP. The GPS receiver
//! stays with gpsd, on this host or another one; the container needs no
//! device and no extra rights.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::ValidationError;

/// gpsd's standard port.
pub const DEFAULT_GPSD_PORT: u16 = 2947;

/// Longest `device` path, as for the modem port.
const MAX_DEVICE_BYTES: usize = 256;

/// A gpsd server to read the position and the time from (`[gps]`, #284).
/// Off by default.
///
/// The position replaces `[station]` latitude and longitude for the
/// dashboard (and later the map and APRS) while gpsd has a good enough fix.
/// The time is only compared with the host clock and shown in System health:
/// FerroSpot never sets the clock (see docs/host-prep.md for chrony).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Gps {
    /// Connect to gpsd. Off by default.
    #[serde(default)]
    pub enabled: bool,
    /// gpsd's host name or IP address, without a port, e.g. `gpsd.lan` or
    /// `192.168.1.20` (`127.0.0.1` when gpsd runs on this host). Needed when
    /// `enabled` is on.
    #[serde(default)]
    pub host: String,
    /// gpsd's TCP port, 2947 by default.
    #[serde(default = "default_port")]
    pub port: u16,
    /// Only use this gpsd device, e.g. `/dev/ttyACM0`, when gpsd serves more
    /// than one receiver. Empty (the default): any.
    #[serde(default)]
    pub device: String,
    /// Use the GPS position as the station position, instead of `[station]`
    /// `latitude` and `longitude`, while gpsd has a fix of at least
    /// `min_fix`. On by default.
    #[serde(default = "default_true")]
    pub use_location: bool,
    /// The fix the position needs before it is used: `3d` (the default) or
    /// `2d`.
    #[serde(default)]
    pub min_fix: MinFix,
    /// How precisely people who aren't signed in see the station position
    /// (and later APRS and exports): `grid6` (the default, a Maidenhead
    /// square about 5 × 2.5 km), `grid4` (about 200 × 100 km), `exact` or
    /// `off` (not shown). Signed-in users always see it exactly. Applies to
    /// the `[station]` position too.
    #[serde(default)]
    pub location_precision: LocationPrecision,
    /// Offer the optional Satellites card on the dashboard (a sky plot of
    /// the satellites in view). Off by default.
    #[serde(default)]
    pub sky_card: bool,
}

/// The fix the GPS position needs before it is used.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum MinFix {
    /// Latitude and longitude, no height.
    #[serde(rename = "2d")]
    TwoD,
    /// Latitude, longitude and height.
    #[default]
    #[serde(rename = "3d")]
    ThreeD,
}

impl MinFix {
    /// gpsd's TPV `mode` this needs: 2 or 3.
    #[must_use]
    pub const fn mode(self) -> u8 {
        match self {
            Self::TwoD => 2,
            Self::ThreeD => 3,
        }
    }
}

/// How precisely others may see the station position.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LocationPrecision {
    /// The position as measured.
    Exact,
    /// The 6-character Maidenhead locator, e.g. `EM48sp`: its centre.
    #[default]
    Grid6,
    /// The 4-character Maidenhead locator, e.g. `EM48`: its centre.
    Grid4,
    /// Not shown at all.
    Off,
}

const fn default_port() -> u16 {
    DEFAULT_GPSD_PORT
}

const fn default_true() -> bool {
    true
}

impl Default for Gps {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::new(),
            port: DEFAULT_GPSD_PORT,
            device: String::new(),
            use_location: true,
            min_fix: MinFix::default(),
            location_precision: LocationPrecision::default(),
            sky_card: false,
        }
    }
}

/// A gpsd device path: under `/dev/`, at most 256 bytes, each part letters,
/// digits and `-`, `_`, `.`, `:`, `+`, no `.` or `..` parts.
fn is_device(path: &str) -> bool {
    path.len() <= MAX_DEVICE_BYTES
        && path.strip_prefix("/dev/").is_some_and(|rest| {
            rest.split('/').all(|part| {
                !part.is_empty()
                    && part != "."
                    && part != ".."
                    && part.chars().all(|c| {
                        c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '+')
                    })
            })
        })
}

/// Check `[gps]`.
pub(crate) fn validate(gps: &Gps, is_host: fn(&str) -> bool, errors: &mut Vec<ValidationError>) {
    if gps.host.is_empty() {
        if gps.enabled {
            errors.push(ValidationError::new(
                "gps.host",
                "is needed when gps is enabled: gpsd's host name or IP address",
            ));
        }
    } else if !is_host(&gps.host) {
        errors.push(ValidationError::new(
            "gps.host",
            "must be a hostname or IP address, without a port",
        ));
    }
    if gps.port == 0 {
        errors.push(ValidationError::new(
            "gps.port",
            "must be greater than zero",
        ));
    }
    if !gps.device.is_empty() && !is_device(&gps.device) {
        errors.push(ValidationError::new(
            "gps.device",
            "must be empty or a device path under /dev/, such as /dev/ttyACM0 (at most 256 bytes)",
        ));
    }
}

/// `text` with its `[gps]` table set to `gps` (Settings → GPS). The old
/// `[gps]` section is replaced where it is, or a new one appended, so
/// comments and the rest of the file stay as they are; a layout that edit
/// can't handle (an inline `gps` table, dotted keys) gets the file written
/// out again instead. `None` if `text` isn't TOML.
#[must_use]
pub fn with_gps(text: &str, gps: &Gps) -> Option<String> {
    let mut want = text.parse::<toml::Table>().ok()?;
    let table = toml::Table::try_from(gps).ok()?;
    // In the order of the struct, which the docs follow.
    let section = format!("[gps]\n{}", toml::to_string(gps).ok()?);
    want.insert("gps".into(), toml::Value::Table(table));
    let edited = replace_section(text, &section);
    if edited.parse::<toml::Table>().ok().as_ref() == Some(&want) {
        return Some(edited);
    }
    toml::to_string(&want).ok()
}

/// Whether a line is the header of the table `name` (`[name]`, maybe with
/// a comment after it).
fn is_header(line: &str, name: &str) -> bool {
    line.trim()
        .strip_prefix('[')
        .and_then(|r| r.strip_prefix(name))
        .and_then(|r| r.strip_prefix(']'))
        .is_some_and(|r| r.trim().is_empty() || r.trim_start().starts_with('#'))
}

/// The line edit behind [`with_gps`]; its caller checks the result.
fn replace_section(text: &str, section: &str) -> String {
    let mut out = String::with_capacity(text.len() + section.len());
    let mut inside = false;
    let mut placed = false;
    for raw in text.split_inclusive('\n') {
        if raw.trim_start().starts_with('[') {
            // A second `[gps]` is kept: a TOML error the caller's check
            // catches.
            inside = !placed && is_header(raw, "gps");
            if inside {
                out.push_str(section);
                out.push('\n');
                placed = true;
            }
        }
        if !inside {
            out.push_str(raw);
        }
    }
    if !placed {
        if !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(section);
    }
    out
}

/// `[gps]` of a config file's text, even when the rest of it has mistakes;
/// the defaults without one. `None` if `text` isn't TOML or its `[gps]`
/// doesn't parse.
#[must_use]
pub fn gps_of(text: &str) -> Option<Gps> {
    let mut table = text.parse::<toml::Table>().ok()?;
    match table.remove("gps") {
        None => Some(Gps::default()),
        Some(v) => v.try_into().ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_gps_section_is_replaced_in_place() {
        let text = "# my hotspot\n[station]\ncallsign = \"N0CALL\" # me\n\n[gps] # gpsd\nenabled = false\n# old note\n\n[web]\n";
        let gps = Gps {
            enabled: true,
            host: "gpsd.lan".into(),
            ..Gps::default()
        };
        let out = with_gps(text, &gps).unwrap();
        assert!(
            out.starts_with(
                "# my hotspot\n[station]\ncallsign = \"N0CALL\" # me\n\n[gps]\nenabled = true\n"
            ),
            "{out}"
        );
        assert!(out.ends_with("[web]\n"), "{out}");
        assert!(!out.contains("old note"));
        assert_eq!(gps_of(&out), Some(gps.clone()));
        // Appended when missing, also to a file without a final newline.
        let out = with_gps("[station]\ncallsign = \"N0CALL\"", &gps).unwrap();
        assert!(
            out.starts_with("[station]\ncallsign = \"N0CALL\"\n\n[gps]\n"),
            "{out}"
        );
        assert_eq!(gps_of(&out), Some(gps.clone()));
        assert!(with_gps("", &gps).unwrap().starts_with("[gps]\n"));
        // Layouts the line edit can't handle are written out again.
        for odd in [
            "gps = { enabled = false }\n",
            "gps.enabled = false\n[station]\n",
            "[gps]\nport = 1\n[gps]\n",
        ] {
            let out = with_gps(odd, &gps);
            if let Some(out) = out {
                assert_eq!(gps_of(&out), Some(gps.clone()), "{odd}");
            }
        }
        assert_eq!(with_gps("not = = toml", &gps), None);
    }

    #[test]
    fn gps_of_reads_only_the_gps_table() {
        assert_eq!(gps_of("[station]\nbad = 1\n"), Some(Gps::default()));
        assert_eq!(gps_of("[gps]\nport = 1234\n").map(|g| g.port), Some(1234));
        assert_eq!(gps_of("[gps]\nport = \"x\"\n"), None);
        assert_eq!(gps_of("[[["), None);
        assert!(is_header("[gps] # c", "gps"));
        assert!(!is_header("[gpsx]", "gps"));
        assert!(!is_header("[gps] x", "gps"));
    }

    fn errors(gps: &Gps) -> Vec<String> {
        let mut out = Vec::new();
        validate(gps, |h| !h.contains(' ') && !h.contains(':'), &mut out);
        out.into_iter().map(|e| e.path).collect()
    }

    #[test]
    fn defaults_are_off_grid6_and_3d() {
        let g = Gps::default();
        assert!(!g.enabled && g.use_location && !g.sky_card);
        assert_eq!(g.port, 2947);
        assert_eq!(g.min_fix, MinFix::ThreeD);
        assert_eq!(g.location_precision, LocationPrecision::Grid6);
        assert_eq!(errors(&g), Vec::<String>::new(), "the default is valid");
        let parsed: Gps = toml::from_str("").unwrap();
        assert_eq!(parsed, g);
    }

    #[test]
    fn values_parse_by_their_documented_names() {
        let g: Gps = toml::from_str(
            "enabled = true\nhost = \"gpsd.lan\"\nmin_fix = \"2d\"\nlocation_precision = \"grid4\"\nsky_card = true",
        )
        .unwrap();
        assert_eq!(g.min_fix, MinFix::TwoD);
        assert_eq!(g.min_fix.mode(), 2);
        assert_eq!(MinFix::ThreeD.mode(), 3);
        assert_eq!(g.location_precision, LocationPrecision::Grid4);
        for (text, want) in [
            ("exact", LocationPrecision::Exact),
            ("grid6", LocationPrecision::Grid6),
            ("off", LocationPrecision::Off),
        ] {
            let g: Gps = toml::from_str(&format!("location_precision = \"{text}\"")).unwrap();
            assert_eq!(g.location_precision, want);
        }
        assert!(toml::from_str::<Gps>("min_fix = \"1d\"").is_err());
        assert!(
            toml::from_str::<Gps>("speed = 1").is_err(),
            "unknown keys are refused"
        );
    }

    #[test]
    fn enabled_needs_a_host_and_values_are_checked() {
        let mut g = Gps {
            enabled: true,
            ..Gps::default()
        };
        assert_eq!(errors(&g), ["gps.host"]);
        g.host = "gpsd.lan:2947".into();
        assert_eq!(errors(&g), ["gps.host"]);
        g.host = "gpsd.lan".into();
        assert_eq!(errors(&g), Vec::<String>::new());
        g.port = 0;
        g.device = "ttyACM0".into();
        assert_eq!(errors(&g), ["gps.port", "gps.device"]);
        g.port = 2947;
        for bad in [
            "/dev/../etc/passwd",
            "/dev/",
            "/dev/a b",
            "/dev//x",
            &format!("/dev/{}", "a".repeat(260)),
        ] {
            g.device = bad.to_owned();
            assert_eq!(errors(&g), ["gps.device"], "{bad}");
        }
        for good in [
            "/dev/ttyACM0",
            "/dev/serial/by-id/usb-u-blox_GNSS-if00",
            "/dev/gps0",
        ] {
            g.device = good.into();
            assert_eq!(errors(&g), Vec::<String>::new(), "{good}");
        }
        // Off with a host that is still checked.
        let off = Gps {
            host: "bad host".into(),
            ..Gps::default()
        };
        assert_eq!(errors(&off), ["gps.host"]);
    }
}
