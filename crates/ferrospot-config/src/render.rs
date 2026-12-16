//! Renderers from [`Config`] to the INI files the G4KLX programs read.
//!
//! Key names follow the sample `MMDVM-Host.ini` of the pinned upstream
//! commit (`upstream/MMDVMHost`). Logging goes to MQTT only: current
//! MMDVM-Host has no file logging.

use crate::ini::{Ini, IniError};
use crate::model::{Config, Modem, Mqtt};

/// Username of the internal service account on the embedded broker. The
/// default ACL lets only this account publish (which includes the
/// `command` and `display-in` control topics); see the mosquitto service.
pub const INTERNAL_MQTT_USER: &str = "fsp-internal";

/// Container-side facts the renderers need that aren't user config.
#[derive(Clone, PartialEq, Eq)]
pub struct Runtime {
    /// Directory holding downloaded host files (`DMRIds.dat` and so on).
    pub hostfiles_dir: String,
    /// Port of the embedded broker (`FSP_MQTT_PORT`). Services always reach
    /// it over loopback, whatever `FSP_MQTT_BIND` is.
    pub embedded_mqtt_port: u16,
    /// Password of [`INTERNAL_MQTT_USER`], generated on first start.
    pub internal_mqtt_password: String,
}

impl std::fmt::Debug for Runtime {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Runtime")
            .field("hostfiles_dir", &self.hostfiles_dir)
            .field("embedded_mqtt_port", &self.embedded_mqtt_port)
            .field("internal_mqtt_password", &"<redacted>")
            .finish()
    }
}

impl Runtime {
    /// Runtime with the standard container paths and embedded broker port.
    #[must_use]
    pub fn new(internal_mqtt_password: impl Into<String>) -> Self {
        Self {
            hostfiles_dir: "/data/hostfiles".into(),
            embedded_mqtt_port: 1883,
            internal_mqtt_password: internal_mqtt_password.into(),
        }
    }
}

// Local UDP ports between MMDVM-Host and the gateways (upstream defaults).
const DMR_HOST_PORT: u16 = 62032;
const DMR_GATEWAY_PORT: u16 = 62031;
const YSF_HOST_PORT: u16 = 3200;
const YSF_GATEWAY_PORT: u16 = 4200;

fn flag(b: bool) -> u8 {
    u8::from(b)
}

/// Write the `[MQTT]` section for one service. MMDVM-Host calls the host
/// key `Host`; the gateways call it `Address`.
fn mqtt_section(ini: &mut Ini, host_key: &str, service: &str, config: &Config, rt: &Runtime) {
    ini.section("MQTT");
    match &config.mqtt {
        Mqtt::Embedded => {
            ini.set(host_key, "127.0.0.1")
                .set("Port", rt.embedded_mqtt_port)
                .set("Auth", 1)
                .set("Username", INTERNAL_MQTT_USER)
                .set("Password", &rt.internal_mqtt_password)
                .set("Keepalive", 60)
                .set("Name", service);
        }
        Mqtt::External {
            host,
            port,
            username,
            password,
            topic_prefix,
        } => {
            ini.set(host_key, host).set("Port", port);
            match (username, password) {
                (Some(user), Some(pass)) => {
                    ini.set("Auth", 1)
                        .set("Username", user)
                        .set("Password", pass);
                }
                _ => {
                    ini.set("Auth", 0);
                }
            }
            let name = match topic_prefix {
                Some(prefix) => format!("{prefix}/{service}"),
                None => service.to_owned(),
            };
            ini.set("Keepalive", 60).set("Name", name);
        }
    }
}

/// Whether the embedded broker should run for this config.
#[must_use]
pub fn embedded_broker_enabled(config: &Config) -> bool {
    matches!(config.mqtt, Mqtt::Embedded)
}

/// Render `MMDVM-Host.ini`. The config must already be validated.
pub fn mmdvm_host_ini(config: &Config, rt: &Runtime) -> Result<String, IniError> {
    let mut ini = Ini::new();

    ini.section("General")
        .set("Callsign", &config.station.callsign)
        .set("Id", config.station.dmr_id)
        .set("Timeout", 180)
        .set("Duplex", flag(config.station.duplex))
        .set("RFModeHang", 10)
        .set("NetModeHang", 3)
        .set("Daemon", 0);

    ini.section("Log")
        .set("MQTTLevel", 1)
        .set("DisplayLevel", 0);

    mqtt_section(&mut ini, "Host", "mmdvm-host", config, rt);

    ini.section("DMR Id Lookup")
        .set("File", format!("{}/DMRIds.dat", rt.hostfiles_dir))
        .set("Time", 24);

    ini.section("Modem");
    match &config.modem {
        Modem::Serial { port, speed } => {
            ini.set("Protocol", "uart")
                .set("UARTPort", port)
                .set("UARTSpeed", speed);
        }
        Modem::Null => {
            ini.set("Protocol", "null");
        }
    }
    ini.set("RXFrequency", config.rf.rx_frequency_hz)
        .set("TXFrequency", config.rf.tx_frequency_hz)
        .set("TXInvert", 1)
        .set("RXInvert", 0)
        .set("PTTInvert", 0)
        .set("TXDelay", 100)
        .set("RXOffset", 0)
        .set("TXOffset", 0)
        .set("DMRDelay", 0)
        .set("RXLevel", 50)
        .set("TXLevel", 50)
        .set("RFLevel", 100)
        .set("Trace", 0)
        .set("Debug", 0);

    ini.section("DMR")
        .set("Enable", flag(config.dmr.enabled))
        .set("ColorCode", config.dmr.color_code)
        .set("SelfOnly", 0)
        .set("CallHang", 3)
        .set("TXHang", 4);

    ini.section("System Fusion")
        .set("Enable", flag(config.ysf.enabled))
        .set("LowDeviation", 0)
        .set("SelfOnly", 0)
        .set("TXHang", 4)
        .set("RemoteGateway", 0);

    ini.section("DMR Network")
        .set("Enable", flag(config.dmr.enabled))
        .set("LocalAddress", "127.0.0.1")
        .set("LocalPort", DMR_HOST_PORT)
        .set("GatewayAddress", "127.0.0.1")
        .set("GatewayPort", DMR_GATEWAY_PORT)
        .set("Jitter", 360)
        .set("Slot1", 1)
        .set("Slot2", 1)
        .set("Debug", 0);

    ini.section("System Fusion Network")
        .set("Enable", flag(config.ysf.enabled))
        .set("LocalAddress", "127.0.0.1")
        .set("LocalPort", YSF_HOST_PORT)
        .set("GatewayAddress", "127.0.0.1")
        .set("GatewayPort", YSF_GATEWAY_PORT)
        .set("Debug", 0);

    ini.render()
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../../../examples/ferrospot.toml");

    fn rt() -> Runtime {
        Runtime::new("test-internal-password")
    }

    #[test]
    fn example_config_renders_expected_ini() {
        let config = crate::load_toml(EXAMPLE).expect("example config is valid");
        let ini = mmdvm_host_ini(&config, &rt()).unwrap();
        let golden = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/golden/MMDVM-Host.ini");
        // Regenerate with `UPDATE_GOLDEN=1 cargo test`, then review the diff.
        if std::env::var_os("UPDATE_GOLDEN").is_some() {
            std::fs::write(golden, &ini).unwrap();
        }
        let expected = std::fs::read_to_string(golden).unwrap();
        assert_eq!(ini, expected);
    }

    #[test]
    fn null_modem_renders_null_protocol() {
        let mut config = crate::load_toml(EXAMPLE).unwrap();
        config.modem = Modem::Null;
        let ini = mmdvm_host_ini(&config, &rt()).unwrap();
        assert!(ini.contains("[Modem]\nProtocol=null\nRXFrequency="));
        assert!(!ini.contains("UARTPort"));
    }

    #[test]
    fn embedded_broker_uses_internal_account() {
        let config = crate::load_toml(EXAMPLE).unwrap();
        assert!(embedded_broker_enabled(&config));
        let ini = mmdvm_host_ini(&config, &rt()).unwrap();
        assert!(ini.contains(
            "[MQTT]\nHost=127.0.0.1\nPort=1883\nAuth=1\nUsername=fsp-internal\n\
             Password=test-internal-password\nKeepalive=60\nName=mmdvm-host\n"
        ));
    }

    #[test]
    fn external_broker_with_prefix_and_credentials() {
        let mut config = crate::load_toml(EXAMPLE).unwrap();
        config.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1884,
            username: Some("hotspot".into()),
            password: Some("s3cret".into()),
            topic_prefix: Some("ferrospot/N0CALL".into()),
        };
        assert!(!embedded_broker_enabled(&config));
        let ini = mmdvm_host_ini(&config, &rt()).unwrap();
        assert!(ini.contains(
            "[MQTT]\nHost=broker.lan\nPort=1884\nAuth=1\nUsername=hotspot\n\
             Password=s3cret\nKeepalive=60\nName=ferrospot/N0CALL/mmdvm-host\n"
        ));
        assert!(!ini.contains("test-internal-password"));
    }

    #[test]
    fn external_broker_without_credentials() {
        let mut config = crate::load_toml(EXAMPLE).unwrap();
        config.mqtt = Mqtt::External {
            host: "10.0.0.5".into(),
            port: 1883,
            username: None,
            password: None,
            topic_prefix: None,
        };
        let ini = mmdvm_host_ini(&config, &rt()).unwrap();
        assert!(
            ini.contains(
                "[MQTT]\nHost=10.0.0.5\nPort=1883\nAuth=0\nKeepalive=60\nName=mmdvm-host\n"
            )
        );
    }

    #[test]
    fn runtime_debug_redacts_password() {
        assert!(!format!("{:?}", rt()).contains("test-internal-password"));
    }
}
