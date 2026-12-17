//! Semantic validation that the type system and serde can't express.

use std::fmt;

use serde::Serialize;

use crate::model::{Config, DEFAULT_MQTT_TLS_PORT, DmrNetwork, Modem, Mqtt, Ysf};

const DMR_ID_MAX: u32 = 16_777_215;
const MAX_FREQUENCY_HZ: u64 = 2_000_000_000;
const MAX_MODEM_PORT_BYTES: usize = 256;
const MAX_MQTT_TOPIC_PREFIX_BYTES: usize = 64;
const MAX_CREDENTIAL_BYTES: usize = 256;
const MAX_YSF_OPTIONS_BYTES: usize = 256;
const MAX_DMR_NETWORKS: usize = 16;
const MAX_REWRITE_RULES: usize = 128;
/// Maximum elements in a `tg_dyn_rewrite` entry (6 required + up to 36
/// excluded TGs). Even with `u32::MAX` (10 digits) for every element,
/// `TGDynRewrite=<42 numbers>\n` is at most 475 bytes, below the 480-byte INI
/// line limit.
const MAX_TG_DYN_REWRITE_ELEMENTS: usize = 42;

/// One validation failure, addressed by a dotted path into the config.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ValidationError {
    pub path: String,
    pub message: String,
}

impl ValidationError {
    fn new(path: &str, message: impl Into<String>) -> Self {
        Self {
            path: path.to_owned(),
            message: message.into(),
        }
    }
}

impl fmt::Display for ValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

/// Validate a parsed config. An empty result means it is valid.
#[must_use]
pub fn validate(config: &Config) -> Vec<ValidationError> {
    let mut errors = Vec::new();

    if !is_valid_callsign(&config.station.callsign) {
        errors.push(ValidationError::new(
            "station.callsign",
            "must be 3-8 uppercase letters and digits, containing at least one digit and one letter",
        ));
    }
    if !(1..=DMR_ID_MAX).contains(&config.station.dmr_id) {
        errors.push(ValidationError::new(
            "station.dmr_id",
            format!("must be between 1 and {DMR_ID_MAX}"),
        ));
    }

    if let Modem::Serial { port, speed } = &config.modem {
        if !is_valid_device_port(port) {
            errors.push(ValidationError::new(
                "modem.port",
                "must be a clean device path under /dev/ (at most 256 bytes)",
            ));
        }
        if *speed == 0 {
            errors.push(ValidationError::new(
                "modem.speed",
                "must be greater than zero",
            ));
        }
    }

    for (path, hz) in [
        ("rf.rx_frequency_hz", config.rf.rx_frequency_hz),
        ("rf.tx_frequency_hz", config.rf.tx_frequency_hz),
    ] {
        if !(1..=MAX_FREQUENCY_HZ).contains(&hz) {
            errors.push(ValidationError::new(
                path,
                format!("must be between 1 and {MAX_FREQUENCY_HZ}"),
            ));
        }
    }
    if !config.station.duplex && config.rf.rx_frequency_hz != config.rf.tx_frequency_hz {
        errors.push(ValidationError::new(
            "rf.tx_frequency_hz",
            "must equal rx_frequency_hz on a simplex (non-duplex) hotspot",
        ));
    }

    if config.dmr.color_code > 15 {
        errors.push(ValidationError::new(
            "dmr.color_code",
            "must be between 0 and 15",
        ));
    }
    if !config.dmr.enabled && !config.ysf.enabled {
        errors.push(ValidationError::new("", "enable at least one mode"));
    }

    validate_station_info(config, &mut errors);
    if config.dmr.networks.len() > MAX_DMR_NETWORKS {
        errors.push(ValidationError::new(
            "dmr.networks",
            format!("must have at most {MAX_DMR_NETWORKS} networks"),
        ));
    }
    let mut names = std::collections::HashSet::new();
    for (i, net) in config.dmr.networks.iter().enumerate() {
        validate_dmr_network(i, net, &mut errors);
        if !names.insert(net.name.as_str()) {
            errors.push(ValidationError::new(
                &format!("dmr.networks[{i}].name"),
                "must be unique",
            ));
        }
    }
    validate_ysf(&config.ysf, &mut errors);
    validate_mqtt(&config.mqtt, &mut errors);

    errors
}

/// Free text the networks display; it ends up in INI values.
fn is_valid_text(s: &str) -> bool {
    s.chars().count() <= 64 && !has_control_chars(s)
}

fn validate_station_info(config: &Config, errors: &mut Vec<ValidationError>) {
    let st = &config.station;
    for (path, value) in [
        ("station.location", &st.location),
        ("station.description", &st.description),
    ] {
        if !is_valid_text(value) {
            errors.push(ValidationError::new(
                path,
                "must be at most 64 characters without control characters",
            ));
        }
    }
    if !is_valid_text(&st.url) {
        errors.push(ValidationError::new(
            "station.url",
            "must be at most 64 characters without control characters",
        ));
    } else if has_script_scheme(&st.url) {
        errors.push(ValidationError::new(
            "station.url",
            "must not use the javascript: or data: scheme",
        ));
    }
    if !(st.latitude.is_finite() && (-90.0..=90.0).contains(&st.latitude)) {
        errors.push(ValidationError::new(
            "station.latitude",
            "must be between -90 and 90",
        ));
    }
    if !(st.longitude.is_finite() && (-180.0..=180.0).contains(&st.longitude)) {
        errors.push(ValidationError::new(
            "station.longitude",
            "must be between -180 and 180",
        ));
    }
}

/// Schemes that run or embed content when a page shows the URL as a link.
/// Anything else is accepted, including a bare `www.example.com`: the G4KLX
/// programs pass the text on unchanged.
fn has_script_scheme(url: &str) -> bool {
    let url = url.trim_start();
    ["javascript:", "data:"].iter().any(|scheme| {
        url.get(..scheme.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(scheme))
    })
}

fn is_valid_device_port(port: &str) -> bool {
    let Some(rest) = port.strip_prefix("/dev/") else {
        return false;
    };
    !rest.is_empty()
        && port.len() <= MAX_MODEM_PORT_BYTES
        && rest.split('/').all(|component| {
            !component.is_empty()
                && component != "."
                && component != ".."
                && component
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '+'))
        })
}

fn is_host(s: &str) -> bool {
    if s.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    // One trailing dot marks a fully qualified name; it isn't a label.
    let name = s.strip_suffix('.').unwrap_or(s);
    name.len() <= 253 && is_hostname(name)
}

/// RFC 1123, plus `_`: names such as `my_broker` are common on home networks
/// and resolve fine, so refusing them would stop working hotspots on upgrade.
fn is_hostname(s: &str) -> bool {
    let word = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    s.split('.').all(|label| {
        let bytes = label.as_bytes();
        (1..=63).contains(&bytes.len())
            && word(bytes[0])
            && word(bytes[bytes.len() - 1])
            && bytes.iter().all(|b| word(*b) || *b == b'-')
    })
}

fn validate_dmr_network(i: usize, net: &DmrNetwork, errors: &mut Vec<ValidationError>) {
    let p = |field: &str| format!("dmr.networks[{i}].{field}");
    if net.name.is_empty()
        || net.name.len() > 32
        || !net
            .name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '+' | '.' | ' '))
    {
        errors.push(ValidationError::new(
            &p("name"),
            "must be 1-32 characters: letters, digits, space, - _ + .",
        ));
    }
    if !is_host(&net.address) {
        errors.push(ValidationError::new(
            &p("address"),
            "must be a hostname or IP address",
        ));
    }
    if net.port == 0 {
        errors.push(ValidationError::new(
            &p("port"),
            "must be greater than zero",
        ));
    }
    if net
        .password
        .as_deref()
        .is_some_and(|v| v.is_empty() || v.len() > MAX_CREDENTIAL_BYTES || has_control_chars(v))
    {
        errors.push(ValidationError::new(
            &p("password"),
            "must be 1-256 bytes without control characters",
        ));
    }
    if let Some(id) = net.id
        && !(1..=999_999_999).contains(&id)
    {
        errors.push(ValidationError::new(
            &p("id"),
            "must be between 1 and 999999999",
        ));
    }
    if net
        .options
        .as_deref()
        .is_some_and(|v| v.is_empty() || v.len() > 300 || has_control_chars(v))
    {
        errors.push(ValidationError::new(
            &p("options"),
            "must be 1-300 characters without control characters",
        ));
    }
    validate_dmr_rewrites(i, net, errors);
}

fn validate_dmr_rewrites(i: usize, net: &DmrNetwork, errors: &mut Vec<ValidationError>) {
    let p = |field: &str| format!("dmr.networks[{i}].{field}");
    let slot_ok = |s: u32| s == 1 || s == 2;

    for (field, len) in [
        ("pass_all_tg", net.pass_all_tg.len()),
        ("pass_all_pc", net.pass_all_pc.len()),
        ("tg_rewrite", net.tg_rewrite.len()),
        ("pc_rewrite", net.pc_rewrite.len()),
        ("type_rewrite", net.type_rewrite.len()),
        ("src_rewrite", net.src_rewrite.len()),
        ("tg_dyn_rewrite", net.tg_dyn_rewrite.len()),
        ("id_rewrite", net.id_rewrite.len()),
    ] {
        if len > MAX_REWRITE_RULES {
            errors.push(ValidationError::new(
                &p(field),
                format!("must have at most {MAX_REWRITE_RULES} entries"),
            ));
        }
    }

    for (field, slots) in [
        ("pass_all_tg", &net.pass_all_tg),
        ("pass_all_pc", &net.pass_all_pc),
    ] {
        if slots.iter().any(|s| !slot_ok(u32::from(*s))) {
            errors.push(ValidationError::new(&p(field), "slots must be 1 or 2"));
        }
    }
    // Slot positions per rule kind (0-based), checked so a typo can't route
    // traffic to a slot that doesn't exist.
    for (field, rules) in [
        ("tg_rewrite", &net.tg_rewrite),
        ("pc_rewrite", &net.pc_rewrite),
        ("type_rewrite", &net.type_rewrite),
        ("src_rewrite", &net.src_rewrite),
    ] {
        for (j, r) in rules.iter().enumerate() {
            if !slot_ok(r[0]) || !slot_ok(r[2]) {
                errors.push(ValidationError::new(
                    &format!("{}[{j}]", p(field)),
                    "from and to slots must be 1 or 2",
                ));
            }
            if r[4] == 0 {
                errors.push(ValidationError::new(
                    &format!("{}[{j}]", p(field)),
                    "range must be at least 1",
                ));
            }
        }
    }
    for (j, r) in net.tg_dyn_rewrite.iter().enumerate() {
        let rule_path = format!("{}[{j}]", p("tg_dyn_rewrite"));
        if r.len() < 6 || !slot_ok(r[0]) {
            errors.push(ValidationError::new(
                &rule_path,
                "needs slot (1 or 2), from TG, disconnect PC, status PC, to TG, range, then optional excluded TGs",
            ));
        } else {
            if r[5] == 0 {
                errors.push(ValidationError::new(&rule_path, "range must be at least 1"));
            }
            if r.len() > MAX_TG_DYN_REWRITE_ELEMENTS {
                errors.push(ValidationError::new(
                    &rule_path,
                    format!("must have at most {MAX_TG_DYN_REWRITE_ELEMENTS} entries"),
                ));
            }
        }
    }
}

fn validate_ysf(ysf: &Ysf, errors: &mut Vec<ValidationError>) {
    if let Some(startup) = &ysf.startup
        && (startup.is_empty() || !is_valid_text(startup))
    {
        errors.push(ValidationError::new(
            "ysf.startup",
            "must be a reflector name or ID without control characters",
        ));
    }
    if !matches!(ysf.suffix.as_str(), "RPT" | "ND") {
        errors.push(ValidationError::new("ysf.suffix", "must be RPT or ND"));
    }
    if ysf.options.as_deref().is_some_and(|o| {
        o.is_empty()
            || o.len() > MAX_YSF_OPTIONS_BYTES
            || !o.chars().all(|c| c.is_ascii_digit() || c == ';')
    }) {
        errors.push(ValidationError::new(
            "ysf.options",
            "must be at most 256 bytes of DG-IDs separated by semicolons, e.g. 20;21;",
        ));
    }
}

fn validate_mqtt(mqtt: &Mqtt, errors: &mut Vec<ValidationError>) {
    let Mqtt::External {
        host,
        port,
        username,
        password,
        topic_prefix,
        tls,
        tls_port,
        ca_file,
    } = mqtt
    else {
        return;
    };
    if !is_host(host) {
        errors.push(ValidationError::new(
            "mqtt.host",
            "must be a hostname or IP address",
        ));
    }
    if *port == 0 {
        errors.push(ValidationError::new(
            "mqtt.port",
            "must be greater than zero",
        ));
    }
    if username.is_some() != password.is_some() {
        errors.push(ValidationError::new(
            "mqtt.password",
            "username and password must be set together",
        ));
    }
    for (path, value) in [("mqtt.username", username), ("mqtt.password", password)] {
        if value
            .as_deref()
            .is_some_and(|v| v.is_empty() || v.len() > MAX_CREDENTIAL_BYTES || has_control_chars(v))
        {
            errors.push(ValidationError::new(
                path,
                "must be 1-256 bytes without control characters",
            ));
        }
    }
    if let Some(prefix) = topic_prefix
        && !is_valid_topic_prefix(prefix)
    {
        errors.push(ValidationError::new(
            "mqtt.topic_prefix",
            "must be at most 64 ASCII bytes of topic levels separated by '/', without wildcards, spaces or empty levels",
        ));
    }
    validate_mqtt_tls(*port, *tls, *tls_port, ca_file.as_deref(), errors);
}

fn validate_mqtt_tls(
    port: u16,
    tls: bool,
    tls_port: Option<u16>,
    ca_file: Option<&str>,
    errors: &mut Vec<ValidationError>,
) {
    if !tls {
        // Otherwise the connection would silently stay unencrypted.
        for (path, set) in [
            ("mqtt.tls_port", tls_port.is_some()),
            ("mqtt.ca_file", ca_file.is_some()),
        ] {
            if set {
                errors.push(ValidationError::new(path, "needs tls = true"));
            }
        }
        return;
    }
    let tls_port_or_default = tls_port.unwrap_or(DEFAULT_MQTT_TLS_PORT);
    if tls_port_or_default == 0 {
        errors.push(ValidationError::new(
            "mqtt.tls_port",
            "must be greater than zero",
        ));
    } else if tls_port_or_default == port {
        errors.push(ValidationError::new(
            "mqtt.tls_port",
            "must differ from port: the G4KLX programs can't use TLS and need an unencrypted port",
        ));
    }
    if ca_file.is_some_and(|f| !f.starts_with('/') || has_control_chars(f)) {
        errors.push(ValidationError::new(
            "mqtt.ca_file",
            "must be an absolute path, e.g. /config/broker-ca.pem",
        ));
    }
}

/// An MQTT topic prefix: one or more non-empty ASCII levels, no wildcards,
/// capped at 64 bytes so G4KLX's `char topicEx[100U]` `sprintf` buffer cannot
/// overflow.
fn is_valid_topic_prefix(prefix: &str) -> bool {
    !prefix.is_empty()
        && prefix.len() <= MAX_MQTT_TOPIC_PREFIX_BYTES
        && prefix.is_ascii()
        && prefix.split('/').all(|level| {
            !level.is_empty()
                && level
                    .chars()
                    .all(|c| !(c == '#' || c == '+' || c.is_whitespace() || c.is_control()))
        })
}

fn is_valid_callsign(callsign: &str) -> bool {
    (3..=8).contains(&callsign.len())
        && callsign
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && callsign.chars().any(|c| c.is_ascii_digit())
        && callsign.chars().any(|c| c.is_ascii_uppercase())
}

fn has_control_chars(value: &str) -> bool {
    value.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Dmr, DmrNetwork, Mqtt, Rf, Station, Ysf};

    fn valid() -> Config {
        Config {
            station: Station {
                callsign: "N0CALL".into(),
                dmr_id: 1_234_567,
                duplex: false,
                location: String::new(),
                description: String::new(),
                url: String::new(),
                latitude: 0.0,
                longitude: 0.0,
                height_m: 0,
            },
            modem: Modem::Serial {
                port: "/dev/ttyAMA0".into(),
                speed: 115_200,
            },
            rf: Rf {
                rx_frequency_hz: 438_800_000,
                tx_frequency_hz: 438_800_000,
            },
            dmr: Dmr {
                enabled: true,
                color_code: 1,
                networks: vec![network("BM")],
            },
            ysf: Ysf::default(),
            mqtt: Mqtt::Embedded,
        }
    }

    fn network(name: &str) -> DmrNetwork {
        DmrNetwork {
            name: name.into(),
            enabled: true,
            address: "bm.example.net".into(),
            port: 62031,
            password: Some("pw".into()),
            id: None,
            options: None,
            location: false,
            pass_all_tg: vec![2],
            pass_all_pc: vec![2],
            tg_rewrite: vec![],
            pc_rewrite: vec![],
            type_rewrite: vec![],
            src_rewrite: vec![],
            tg_dyn_rewrite: vec![],
            id_rewrite: vec![],
        }
    }

    fn paths(c: &Config) -> Vec<String> {
        validate(c).into_iter().map(|e| e.path).collect()
    }

    #[test]
    fn dmr_network_names_must_be_unique() {
        let mut c = valid();
        c.dmr.networks.push(network("BM"));
        assert_eq!(paths(&c), ["dmr.networks[1].name"]);
    }

    #[test]
    fn dmr_network_fields_are_checked() {
        let mut c = valid();
        let n = &mut c.dmr.networks[0];
        n.address = "has space".into();
        n.port = 0;
        n.password = Some("x\n[General]".into());
        n.id = Some(0);
        n.pass_all_tg = vec![3];
        n.tg_rewrite = vec![[3, 9, 2, 9, 0]];
        n.tg_dyn_rewrite = vec![vec![2, 90, 4000]];
        assert_eq!(
            paths(&c),
            [
                "dmr.networks[0].address",
                "dmr.networks[0].port",
                "dmr.networks[0].password",
                "dmr.networks[0].id",
                "dmr.networks[0].pass_all_tg",
                "dmr.networks[0].tg_rewrite[0]",
                "dmr.networks[0].tg_rewrite[0]",
                "dmr.networks[0].tg_dyn_rewrite[0]",
            ]
        );
    }

    #[test]
    fn station_info_is_checked() {
        let mut c = valid();
        c.station.location = "a\nb".into();
        c.station.latitude = 91.0;
        c.station.longitude = f64::NAN;
        assert_eq!(
            paths(&c),
            ["station.location", "station.latitude", "station.longitude"]
        );
    }

    #[test]
    fn ysf_fields_are_checked() {
        let mut c = valid();
        c.ysf.enabled = true;
        c.ysf.suffix = "XX".into();
        c.ysf.options = Some("20,21".into());
        c.ysf.startup = Some(String::new());
        assert_eq!(paths(&c), ["ysf.startup", "ysf.suffix", "ysf.options"]);
    }

    fn external(prefix: Option<&str>) -> Mqtt {
        Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some("secret".into()),
            topic_prefix: prefix.map(Into::into),
            tls: false,
            tls_port: None,
            ca_file: None,
        }
    }

    #[test]
    fn external_mqtt_is_valid() {
        let mut c = valid();
        c.mqtt = external(Some("ferrospot/N0CALL"));
        assert_eq!(validate(&c), Vec::new());
    }

    /// Error paths for an external broker with these extra `[mqtt]` lines.
    fn tls_errors(extra: &str) -> Vec<String> {
        let mqtt = format!("[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\n{extra}");
        let toml = include_str!("../../../examples/ferrospot.toml").to_owned() + "\n" + &mqtt;
        match crate::load_toml(&toml) {
            Ok(_) => Vec::new(),
            Err(crate::LoadError::Invalid(errors)) => errors.into_iter().map(|e| e.path).collect(),
            Err(e) => panic!("{e}"),
        }
    }

    #[test]
    fn mqtt_tls_is_optional() {
        for ok in [
            "",
            "port = 8883",
            "tls = false",
            "tls = true",
            "tls = true\ntls_port = 8884\nca_file = \"/config/broker-ca.pem\"",
        ] {
            assert_eq!(tls_errors(ok), Vec::<String>::new(), "{ok}");
        }
    }

    #[test]
    fn rejects_bad_mqtt_tls_settings() {
        for (bad, path) in [
            ("tls_port = 8883", "mqtt.tls_port"),
            ("ca_file = \"/config/ca.pem\"", "mqtt.ca_file"),
            ("tls = true\ntls_port = 0", "mqtt.tls_port"),
            ("tls = true\ntls_port = 1883", "mqtt.tls_port"),
            // The default tls_port counts too.
            ("tls = true\nport = 8883", "mqtt.tls_port"),
            ("tls = true\nca_file = \"\"", "mqtt.ca_file"),
            ("tls = true\nca_file = \"ca.pem\"", "mqtt.ca_file"),
            ("tls = true\nca_file = \"/config/a\\nb\"", "mqtt.ca_file"),
        ] {
            assert_eq!(tls_errors(bad), [path], "{bad}");
        }
    }

    #[test]
    fn rejects_bad_topic_prefixes() {
        for bad in ["", "/lead", "trail/", "a//b", "a/#", "a/+/b", "has space"] {
            let mut c = valid();
            c.mqtt = external(Some(bad));
            assert_eq!(validate(&c)[0].path, "mqtt.topic_prefix", "prefix {bad:?}");
        }
    }

    #[test]
    fn mqtt_credentials_must_be_paired() {
        let mut c = valid();
        c.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: None,
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        assert_eq!(validate(&c)[0].path, "mqtt.password");
    }

    #[test]
    fn rejects_password_injection() {
        let mut c = valid();
        c.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some("x\n[Modem]".into()),
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        assert_eq!(validate(&c)[0].path, "mqtt.password");
    }

    #[test]
    fn valid_config_has_no_errors() {
        assert_eq!(validate(&valid()), Vec::new());
    }

    #[test]
    fn rejects_bad_callsigns() {
        for bad in ["", "AB", "n0call", "NOCALL", "1234", "N0CALL123", "N0-CALL"] {
            let mut c = valid();
            c.station.callsign = bad.into();
            let errors = validate(&c);
            assert_eq!(errors.len(), 1, "callsign {bad:?}");
            assert_eq!(errors[0].path, "station.callsign");
        }
    }

    #[test]
    fn rejects_out_of_range_dmr_id() {
        for bad in [0, DMR_ID_MAX + 1] {
            let mut c = valid();
            c.station.dmr_id = bad;
            assert_eq!(validate(&c)[0].path, "station.dmr_id");
        }
    }

    #[test]
    fn rejects_non_device_port_and_injection() {
        for bad in ["ttyAMA0", "/dev/ttyAMA0\n[Modem]"] {
            let mut c = valid();
            c.modem = Modem::Serial {
                port: bad.into(),
                speed: 115_200,
            };
            assert_eq!(validate(&c)[0].path, "modem.port", "port {bad:?}");
        }
    }

    #[test]
    fn simplex_requires_equal_frequencies() {
        let mut c = valid();
        c.rf.tx_frequency_hz = 433_000_000;
        assert_eq!(validate(&c)[0].path, "rf.tx_frequency_hz");
        c.station.duplex = true;
        assert_eq!(validate(&c), Vec::new());
    }

    #[test]
    fn rejects_color_code_above_15() {
        let mut c = valid();
        c.dmr.color_code = 16;
        assert_eq!(validate(&c)[0].path, "dmr.color_code");
    }

    #[test]
    fn requires_a_mode() {
        let mut c = valid();
        c.dmr.enabled = false;
        assert_eq!(validate(&c)[0].message, "enable at least one mode");
    }

    #[test]
    fn topic_prefix_enforces_64_ascii_byte_cap() {
        let mut c = valid();
        c.mqtt = external(Some(&"a".repeat(64)));
        assert_eq!(validate(&c), Vec::new());

        c.mqtt = external(Some(&"a".repeat(65)));
        assert_eq!(paths(&c), ["mqtt.topic_prefix"]);

        c.mqtt = external(Some("ferrospot/café"));
        assert_eq!(paths(&c), ["mqtt.topic_prefix"]);
    }

    #[test]
    fn modem_port_rejects_traversal_and_accepts_valid_dev_paths() {
        for good in [
            "/dev/ttyAMA0",
            "/dev/serial/by-id/usb-Foo_Bar:01-if00",
            "/dev/serial/by-path/platform-3f980000.usb-usb-0:1+2",
        ] {
            let mut c = valid();
            c.modem = Modem::Serial {
                port: good.into(),
                speed: 115_200,
            };
            assert_eq!(validate(&c), Vec::new(), "port {good:?}");
        }

        let too_long = format!("/dev/{}", "a".repeat(252)); // 257 bytes
        for bad in [
            "/dev/",
            "/dev/../config/ferrospot.toml",
            "/dev/./ttyAMA0",
            "/dev/ttyAMA0/",
            "/dev//ttyAMA0",
            "/dev/tty with space",
            "/dev/tty#comment",
            too_long.as_str(),
        ] {
            let mut c = valid();
            c.modem = Modem::Serial {
                port: bad.into(),
                speed: 115_200,
            };
            assert_eq!(paths(&c), ["modem.port"], "port {bad:?}");
        }
    }

    #[test]
    fn host_validation_for_mqtt_and_dmr_networks() {
        for good in [
            "127.0.0.1",
            "10.0.0.5",
            "::1",
            "2001:db8::1",
            "broker.lan",
            "3102.master.brandmeister.network",
            "a-b.c1.example",
            "broker.example.net.",
            "my_broker",
            "_mqtt.home_server.lan",
        ] {
            let mut c = valid();
            c.dmr.networks[0].address = good.into();
            c.mqtt = Mqtt::External {
                host: good.into(),
                port: 1883,
                username: None,
                password: None,
                topic_prefix: None,
                tls: false,
                tls_port: None,
                ca_file: None,
            };
            assert_eq!(validate(&c), Vec::new(), "host {good:?}");
        }

        let long_label = format!("{}.example", "a".repeat(64));
        for bad in [
            "",
            "127.0.0.1#evil",
            "has space",
            "foo/bar",
            "user@host",
            "host:1883",
            "host\"quote",
            "-leading.example",
            "trailing-.example",
            "empty..label",
            ".leadingdot",
            ".",
            "two-trailing-dots..",
            long_label.as_str(),
        ] {
            let mut c = valid();
            c.dmr.networks[0].address = bad.into();
            c.mqtt = Mqtt::External {
                host: bad.into(),
                port: 1883,
                username: None,
                password: None,
                topic_prefix: None,
                tls: false,
                tls_port: None,
                ca_file: None,
            };
            assert_eq!(
                paths(&c),
                ["dmr.networks[0].address", "mqtt.host"],
                "host {bad:?}"
            );
        }
    }

    #[test]
    fn station_url_needs_no_scheme_but_refuses_script_schemes() {
        for good in [
            "",
            "www.google.co.uk",
            "example.com/station",
            "http://example.com",
            "https://example.com/station",
            "data.example.com",
            "é",
        ] {
            let mut c = valid();
            c.station.url = good.into();
            assert_eq!(validate(&c), Vec::new(), "url {good:?}");
        }
        for bad in [
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "  javascript:alert(1)",
            "data:text/html,x",
            "https://example.com/\nx",
        ] {
            let mut c = valid();
            c.station.url = bad.into();
            assert_eq!(paths(&c), ["station.url"], "url {bad:?}");
        }
    }

    #[test]
    fn rf_frequencies_bounded_to_2_ghz() {
        let mut c = valid();
        c.rf.rx_frequency_hz = 2_000_000_000;
        c.rf.tx_frequency_hz = 2_000_000_000;
        assert_eq!(validate(&c), Vec::new());

        c.rf.rx_frequency_hz = 2_000_000_001;
        c.rf.tx_frequency_hz = 2_000_000_001;
        assert_eq!(paths(&c), ["rf.rx_frequency_hz", "rf.tx_frequency_hz"]);

        c.rf.rx_frequency_hz = 0;
        c.rf.tx_frequency_hz = 0;
        assert_eq!(paths(&c), ["rf.rx_frequency_hz", "rf.tx_frequency_hz"]);
    }

    #[test]
    fn credential_and_ysf_options_length_caps() {
        let ok = "a".repeat(256);
        let too_long = "a".repeat(257);
        let ysf_ok = "1;".repeat(128); // 256 bytes
        let ysf_too_long = format!("{ysf_ok}1"); // 257 bytes

        let mut c = valid();
        c.dmr.networks[0].password = Some(ok.clone());
        c.ysf.options = Some(ysf_ok);
        c.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some(ok.clone()),
            password: Some(ok),
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        assert_eq!(validate(&c), Vec::new());

        c.dmr.networks[0].password = Some(too_long.clone());
        c.ysf.options = Some(ysf_too_long);
        c.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some(too_long.clone()),
            password: Some(too_long),
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        assert_eq!(
            paths(&c),
            [
                "dmr.networks[0].password",
                "ysf.options",
                "mqtt.username",
                "mqtt.password",
            ]
        );
    }

    #[test]
    fn tg_dyn_rewrite_checks_range_and_length() {
        let mut c = valid();
        let mut ok_rule = vec![2, 90, 4000, 5000, 9, 1];
        ok_rule.resize(MAX_TG_DYN_REWRITE_ELEMENTS, 9990);
        c.dmr.networks[0].tg_dyn_rewrite = vec![ok_rule.clone()];
        assert_eq!(validate(&c), Vec::new());

        // Range 0 rejected
        c.dmr.networks[0].tg_dyn_rewrite = vec![vec![2, 90, 4000, 5000, 9, 0]];
        assert_eq!(paths(&c), ["dmr.networks[0].tg_dyn_rewrite[0]"]);

        // Overlong rule rejected
        ok_rule.push(9991);
        c.dmr.networks[0].tg_dyn_rewrite = vec![ok_rule];
        assert_eq!(paths(&c), ["dmr.networks[0].tg_dyn_rewrite[0]"]);
    }

    #[test]
    fn collection_length_caps_are_enforced() {
        let mut c = valid();
        c.dmr.networks = (0..16).map(|i| network(&format!("Net{i}"))).collect();
        c.dmr.networks[0].tg_rewrite = vec![[2, 9, 2, 9, 1]; 128];
        c.dmr.networks[0].id_rewrite = vec![[1, 2]; 128];
        assert_eq!(validate(&c), Vec::new());

        c.dmr.networks.push(network("Net16"));
        c.dmr.networks[0].tg_rewrite.push([2, 9, 2, 9, 1]);
        c.dmr.networks[0].id_rewrite.push([1, 2]);
        assert_eq!(
            paths(&c),
            [
                "dmr.networks",
                "dmr.networks[0].tg_rewrite",
                "dmr.networks[0].id_rewrite",
            ]
        );
    }
}
