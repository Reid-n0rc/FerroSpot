//! `ysf.startup` against the reflector list `YSFGateway` reads
//! (`YSFHosts.json`, #192).
//!
//! At start `YSFGateway` links only by name (`CYSFReflectors::findByName`):
//! it builds each reflector's name as `<country>-<name>` (`XX-<name>` when
//! `use_xx_prefix` is set), upper-cases it and pads or cuts it to 16
//! characters, and compares the startup the same way. So `us-kcwide` links
//! to `US-KCWide`, but `KCWide` alone or the reflector's 5-digit ID never
//! does: IDs are only looked up when the radio asks for a reflector.
//!
//! The Settings picker for `ysf.startup` (#353) lists these names and the FCS
//! rooms of `FCSRooms.txt` ([`parse_fcs_rooms`]), so it stores exactly what
//! the gateway matches.

use serde::Deserialize;

use crate::model::Config;
use crate::validate::ValidationError;

/// The host file's name in the host-file directory.
pub const YSF_HOSTS_FILE: &str = "YSFHosts.json";

/// `YSFGateway` compares names in a 16-character field.
const NAME_LEN: usize = 16;

/// Most names offered in one "did you mean" suggestion.
const MAX_SUGGESTIONS: usize = 3;

/// One reflector, as `YSFGateway` names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct YsfReflector {
    /// 5-digit ID (`designator`).
    pub id: String,
    /// `<country>-<name>`, or `XX-<name>`: what `ysf.startup` must say.
    pub name: String,
    /// The host file's description (often the place), empty without one.
    pub description: String,
    /// The name without the country.
    short: String,
}

/// The reflectors in a `YSFHosts.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct YsfHosts {
    reflectors: Vec<YsfReflector>,
}

#[derive(Deserialize)]
struct File {
    reflectors: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    designator: String,
    country: String,
    name: String,
    #[serde(default)]
    use_xx_prefix: bool,
    #[serde(default)]
    description: Option<String>,
}

/// How `YSFGateway` compares a name: ASCII upper case (`::toupper`), cut or
/// padded with spaces to 16 bytes (`std::string::resize`).
fn key(name: &str) -> Vec<u8> {
    let mut k = name.as_bytes().to_ascii_uppercase();
    k.resize(NAME_LEN, b' ');
    k
}

impl YsfHosts {
    /// Parse a `YSFHosts.json` document.
    pub fn parse(json: &str) -> Result<Self, serde_json::Error> {
        let file: File = serde_json::from_str(json)?;
        let reflectors = file
            .reflectors
            .into_iter()
            .map(|e| {
                let prefix = if e.use_xx_prefix { "XX" } else { &e.country };
                YsfReflector {
                    id: e.designator,
                    name: format!("{prefix}-{}", e.name),
                    description: e.description.unwrap_or_default().trim().to_owned(),
                    short: e.name,
                }
            })
            .collect();
        Ok(Self { reflectors })
    }

    /// Every reflector, in the file's order.
    #[must_use]
    pub fn reflectors(&self) -> &[YsfReflector] {
        &self.reflectors
    }

    /// The reflector `YSFGateway` links to for `startup`, if any.
    #[must_use]
    pub fn find(&self, startup: &str) -> Option<&YsfReflector> {
        let k = key(startup);
        self.reflectors.iter().find(|r| key(&r.name) == k)
    }

    /// What to say about a startup that matches no name.
    fn suggestion(&self, startup: &str) -> String {
        let wanted = startup.trim();
        if let Some(r) = self.reflectors.iter().find(|r| r.id == wanted) {
            return format!(
                "must be the reflector's name, not its ID: YSFGateway links at start only by name. Use {}",
                r.name
            );
        }
        let k = key(wanted);
        let mut names: Vec<&str> = self
            .reflectors
            .iter()
            .filter(|r| key(&r.short) == k)
            .map(|r| r.name.as_str())
            .collect();
        let needle = wanted.to_ascii_uppercase();
        if names.is_empty() && !needle.is_empty() {
            names = self
                .reflectors
                .iter()
                .filter(|r| r.name.to_ascii_uppercase().contains(&needle))
                .map(|r| r.name.as_str())
                .collect();
        }
        let base = "must be a reflector from YSFHosts.json, named <country>-<name> as listed there, e.g. US-KCWide";
        match names.len() {
            0 => base.to_owned(),
            n => {
                let shown = names[..n.min(MAX_SUGGESTIONS)].join(" or ");
                format!("{base}. Did you mean {shown}?")
            }
        }
    }
}

/// One room of `FCSRooms.txt`: `ysf.startup` is its `id` (`FCS00290`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FcsRoom {
    /// `FCS`, the 3-digit server and the 2-digit room.
    pub id: String,
    /// The room's name.
    pub name: String,
}

/// The rooms in an `FCSRooms.txt` (`FCS00100;Repeater;FCS001 - Repeater;;;`),
/// read as `CYSFGateway::readFCSRoomsFile` reads it: lines starting with `#`
/// are skipped, the first two `;`-separated fields that aren't empty
/// (`strtok`) are the room and its name. A line whose room isn't `FCS` and 5
/// digits (the only form [`crate::validate`] accepts) or that has no name is
/// left out; so is a room listed twice after its first line.
#[must_use]
pub fn parse_fcs_rooms(text: &str) -> Vec<FcsRoom> {
    let mut seen = std::collections::BTreeSet::new();
    text.lines()
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| {
            let mut fields = line.split(';').filter(|f| !f.is_empty());
            let id = fields.next()?.trim();
            let name = fields.next()?.trim();
            (crate::validate::is_fcs_room(id) && !name.is_empty()).then(|| FcsRoom {
                id: id.to_owned(),
                name: name.to_owned(),
            })
        })
        .filter(|room| seen.insert(room.id.clone()))
        .collect()
}

/// The startup `YSFGateway` would look up in `YSFHosts.json`: YSF on, a
/// startup set, and not an FCS room (those are checked by [`crate::validate`]
/// and linked through `FCSRooms.txt`).
fn ysf_startup(config: &Config) -> Option<&str> {
    let ysf = &config.ysf;
    let startup = ysf.startup.as_deref()?;
    let fcs = startup
        .as_bytes()
        .get(..3)
        .is_some_and(|p| p.eq_ignore_ascii_case(b"FCS"));
    (ysf.enabled && !fcs).then_some(startup)
}

/// `ysf.startup` checked against the host file. `hosts` is `None` when the
/// file is missing or unreadable: then the startup can't be checked, which is
/// a warning, not an error (a first start may come before the host files).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct StartupCheck {
    /// The startup matches no reflector: it would never link.
    pub error: Option<ValidationError>,
    /// The startup couldn't be checked.
    pub warning: Option<ValidationError>,
}

/// Check `ysf.startup` against `hosts` (see [`StartupCheck`]).
#[must_use]
pub fn check_ysf_startup(config: &Config, hosts: Option<&YsfHosts>) -> StartupCheck {
    let Some(startup) = ysf_startup(config) else {
        return StartupCheck::default();
    };
    match hosts {
        None => StartupCheck {
            error: None,
            warning: Some(ValidationError::new(
                "ysf.startup",
                "The YSF startup reflector can't be checked: the reflector list YSFHosts.json is missing or unreadable.",
            )),
        },
        Some(hosts) if hosts.find(startup).is_some() => StartupCheck::default(),
        Some(hosts) => StartupCheck {
            error: Some(ValidationError::new(
                "ysf.startup",
                hosts.suggestion(startup),
            )),
            warning: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOSTS: &str = r#"{"_attribution":"x","reflectors":[
        {"designator":"32453","country":"US","name":"KCWide","use_xx_prefix":false,
         "description":"KansasCityWide","ipv4":"192.0.2.1","ipv6":null,"port":42000,"user_count":"000"},
        {"designator":"42430","country":"US","name":"KCWIDE-CW","use_xx_prefix":false},
        {"designator":"00006","country":"GR","name":"HELLAS Zone A","use_xx_prefix":false},
        {"designator":"11111","country":"US","name":"HUBNET"},
        {"designator":"22222","country":"GB","name":"HUBNET"},
        {"designator":"33333","country":"DE","name":"Germany","use_xx_prefix":true},
        {"designator":"44444","country":"US","name":"A-very-long-reflector"}
    ]}"#;

    fn hosts() -> YsfHosts {
        YsfHosts::parse(HOSTS).unwrap()
    }

    fn config(startup: Option<&str>) -> Config {
        let mut c = crate::load_toml(include_str!("../../../examples/ferrospot.toml")).unwrap();
        c.ysf.startup = startup.map(Into::into);
        c
    }

    fn error(startup: &str) -> Option<String> {
        check_ysf_startup(&config(Some(startup)), Some(&hosts()))
            .error
            .map(|e| e.message)
    }

    #[test]
    fn matches_like_ysf_gateway() {
        let h = hosts();
        for startup in [
            "US-KCWide",
            "us-kcwide",
            "US-KCWIDE ",
            "GR-HELLAS Zone A",
            "XX-Germany",
            // Cut to 16 characters on both sides.
            "US-A-very-long-r",
            "US-A-very-long-rXYZ",
        ] {
            assert!(h.find(startup).is_some(), "{startup}");
            assert_eq!(error(startup), None, "{startup}");
        }
        assert_eq!(h.find("US-KCWide").unwrap().id, "32453");
        // The country of an XX entry is not part of its name.
        assert!(h.find("DE-Germany").is_none());
        assert!(h.find(" US-KCWide").is_none());
    }

    #[test]
    fn suggests_the_full_name() {
        assert_eq!(
            error("KCWide").unwrap(),
            "must be a reflector from YSFHosts.json, named <country>-<name> as listed there, e.g. US-KCWide. Did you mean US-KCWide?"
        );
        assert!(
            error("hubnet")
                .unwrap()
                .ends_with("Did you mean US-HUBNET or GB-HUBNET?")
        );
        // No name matches exactly: names that contain it.
        assert!(
            error("HELLAS")
                .unwrap()
                .ends_with("Did you mean GR-HELLAS Zone A?")
        );
        assert!(error("Nowhere").unwrap().ends_with("e.g. US-KCWide"));
        assert!(error("  ").unwrap().ends_with("e.g. US-KCWide"));
    }

    #[test]
    fn caps_the_suggestions() {
        let many: Vec<String> = (0..5)
            .map(|i| format!(r#"{{"designator":"1000{i}","country":"C{i}","name":"Same"}}"#))
            .collect();
        let h = YsfHosts::parse(&format!(r#"{{"reflectors":[{}]}}"#, many.join(","))).unwrap();
        let check = check_ysf_startup(&config(Some("Same")), Some(&h));
        let message = check.error.unwrap().message;
        assert!(
            message.ends_with("Did you mean C0-Same or C1-Same or C2-Same?"),
            "{message}"
        );
    }

    #[test]
    fn an_id_is_refused_with_the_name_to_use() {
        assert_eq!(
            error("32453").unwrap(),
            "must be the reflector's name, not its ID: YSFGateway links at start only by name. Use US-KCWide"
        );
    }

    #[test]
    fn a_missing_host_file_is_a_warning() {
        let check = check_ysf_startup(&config(Some("KCWide")), None);
        assert_eq!(check.error, None);
        assert_eq!(check.warning.unwrap().path, "ysf.startup");
    }

    #[test]
    fn only_a_ysf_startup_with_ysf_on_is_checked() {
        let none = StartupCheck::default();
        assert_eq!(check_ysf_startup(&config(None), None), none);
        assert_eq!(check_ysf_startup(&config(Some("FCS00290")), None), none);
        let mut off = config(Some("KCWide"));
        off.ysf.enabled = false;
        assert_eq!(check_ysf_startup(&off, Some(&hosts())), none);
    }

    #[test]
    fn keeps_each_reflector_with_its_description() {
        let h = hosts();
        let all = h.reflectors();
        assert_eq!(all.len(), 7);
        assert_eq!(
            (
                all[0].id.as_str(),
                all[0].name.as_str(),
                all[0].description.as_str()
            ),
            ("32453", "US-KCWide", "KansasCityWide")
        );
        // No description, or `null`: empty.
        assert_eq!(all[1].description, "");
        let null = YsfHosts::parse(
            r#"{"reflectors":[{"designator":"1","country":"US","name":"N","description":null}]}"#,
        )
        .unwrap();
        assert_eq!(null.reflectors()[0].description, "");
        assert_eq!(all[5].name, "XX-Germany");
    }

    #[test]
    fn reads_fcs_rooms_like_ysf_gateway() {
        let text = "# xreflector.net - FCS_Hosts.txt\n\
            #\n\
            FCS00100;Repeater;FCS001 - Repeater;;;\n\
            FCS00290;  Room 90 ;;;\r\n\
            ;;FCS00291;Empty fields first;\n\
            FCS00292\n\
            FCS00293;;\n\
            FCS0029;Too short;\n\
            fcs00294;Lower case;\n\
            FCS0029X;Not digits;\n\
            FCS00100;Listed again;\n\
            FCS00295; ;\n\
            \n\
            garbage line without separators\n";
        let rooms = parse_fcs_rooms(text);
        let got: Vec<(&str, &str)> = rooms
            .iter()
            .map(|r| (r.id.as_str(), r.name.as_str()))
            .collect();
        assert_eq!(
            got,
            [
                ("FCS00100", "Repeater"),
                ("FCS00290", "Room 90"),
                ("FCS00291", "Empty fields first"),
            ]
        );
        assert_eq!(parse_fcs_rooms(""), Vec::<FcsRoom>::new());
    }

    #[test]
    fn a_broken_host_file_does_not_parse() {
        assert!(YsfHosts::parse("{").is_err());
        assert!(YsfHosts::parse(r#"{"reflectors":{}}"#).is_err());
    }
}
