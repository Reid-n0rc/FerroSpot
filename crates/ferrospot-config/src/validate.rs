//! Semantic validation that the type system and serde can't express.

use std::fmt;

use serde::Serialize;

use crate::model::{Config, Modem, Mqtt};

const DMR_ID_MAX: u32 = 16_777_215;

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
        if !port.starts_with("/dev/") || has_control_chars(port) {
            errors.push(ValidationError::new(
                "modem.port",
                "must be a device path under /dev/",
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
        if hz == 0 {
            errors.push(ValidationError::new(path, "must be greater than zero"));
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

    validate_mqtt(&config.mqtt, &mut errors);

    errors
}

fn validate_mqtt(mqtt: &Mqtt, errors: &mut Vec<ValidationError>) {
    let Mqtt::External {
        host,
        port,
        username,
        password,
        topic_prefix,
    } = mqtt
    else {
        return;
    };
    if host.is_empty() || host.chars().any(|c| c.is_whitespace() || c.is_control()) {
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
            .is_some_and(|v| v.is_empty() || has_control_chars(v))
        {
            errors.push(ValidationError::new(
                path,
                "must be non-empty without control characters",
            ));
        }
    }
    if let Some(prefix) = topic_prefix
        && !is_valid_topic_prefix(prefix)
    {
        errors.push(ValidationError::new(
            "mqtt.topic_prefix",
            "must be topic levels separated by '/', without wildcards, spaces or empty levels",
        ));
    }
}

/// An MQTT topic prefix: one or more non-empty levels, no wildcards.
fn is_valid_topic_prefix(prefix: &str) -> bool {
    !prefix.is_empty()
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
    use crate::model::{Dmr, Mqtt, Rf, Station, Ysf};

    fn valid() -> Config {
        Config {
            station: Station {
                callsign: "N0CALL".into(),
                dmr_id: 1_234_567,
                duplex: false,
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
            },
            ysf: Ysf { enabled: false },
            mqtt: Mqtt::Embedded,
        }
    }

    fn external(prefix: Option<&str>) -> Mqtt {
        Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some("secret".into()),
            topic_prefix: prefix.map(Into::into),
        }
    }

    #[test]
    fn external_mqtt_is_valid() {
        let mut c = valid();
        c.mqtt = external(Some("ferrospot/N0CALL"));
        assert_eq!(validate(&c), Vec::new());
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
}
