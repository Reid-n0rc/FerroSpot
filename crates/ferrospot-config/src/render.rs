//! Renderers from [`Config`] to the INI files the G4KLX programs read.
//!
//! Key names follow the sample INI files at the pinned upstream commits
//! (`upstream/MMDVMHost`, `upstream/DMRGateway`, `upstream/YSFClients`).
//! Logging goes to MQTT only: the current programs have no file logging.

use crate::ini::{Ini, IniError};
use crate::model::{Config, DmrNetwork, Modem, Mqtt};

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

/// One rendered INI file: its file name in the rendered directory, and its
/// contents.
#[derive(Clone, PartialEq, Eq)]
pub struct RenderedFile {
    pub name: &'static str,
    pub contents: String,
}

impl std::fmt::Debug for RenderedFile {
    // Contents hold passwords; never print them.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RenderedFile")
            .field("name", &self.name)
            .field("bytes", &self.contents.len())
            .finish()
    }
}

/// Render every INI file this config needs. A gateway's file is only
/// produced when its mode is enabled; without the file, its service idles
/// (`run-when-configured`). The config must already be validated.
pub fn render_all(config: &Config, rt: &Runtime) -> Result<Vec<RenderedFile>, IniError> {
    let mut files = vec![RenderedFile {
        name: "MMDVM-Host.ini",
        contents: mmdvm_host_ini(config, rt)?,
    }];
    if config.dmr.enabled {
        files.push(RenderedFile {
            name: "DMRGateway.ini",
            contents: dmr_gateway_ini(config, rt)?,
        });
    }
    if config.ysf.enabled {
        files.push(RenderedFile {
            name: "YSFGateway.ini",
            contents: ysf_gateway_ini(config, rt)?,
        });
    }
    Ok(files)
}

/// The `[Info]` position values, with a fixed number of decimals so the
/// output is stable.
fn coord(v: f64) -> String {
    format!("{v:.6}")
}

/// Join a rewrite rule's numbers the way `DMRGateway`'s parser expects.
fn rule(values: &[u32]) -> String {
    values
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

fn dmr_network_section(ini: &mut Ini, n: usize, net: &DmrNetwork, config: &Config) {
    ini.section(&format!("DMR Network {n}"))
        .set("Enabled", flag(net.enabled))
        .set("Name", &net.name)
        .set("Id", net.id.unwrap_or(config.station.dmr_id))
        .set("Address", &net.address)
        .set("Port", net.port);
    if let Some(password) = &net.password {
        ini.set("Password", password);
    }
    if let Some(options) = &net.options {
        ini.set("Options", options);
    }
    for r in &net.tg_rewrite {
        ini.set("TGRewrite", rule(r));
    }
    for r in &net.pc_rewrite {
        ini.set("PCRewrite", rule(r));
    }
    for r in &net.type_rewrite {
        ini.set("TypeRewrite", rule(r));
    }
    for r in &net.src_rewrite {
        ini.set("SrcRewrite", rule(r));
    }
    for r in &net.tg_dyn_rewrite {
        ini.set("TGDynRewrite", rule(r));
    }
    for r in &net.id_rewrite {
        ini.set("IdRewrite", rule(r));
    }
    for slot in &net.pass_all_tg {
        ini.set("PassAllTG", slot);
    }
    for slot in &net.pass_all_pc {
        ini.set("PassAllPC", slot);
    }
    ini.set("Location", flag(net.location)).set("Debug", 0);
}

/// Render `DMRGateway.ini`. The config must already be validated.
///
/// Network passwords live here (not in `MMDVM-Host.ini`). Voice
/// announcements are off: the image doesn't ship `DMRGateway`'s audio files.
pub fn dmr_gateway_ini(config: &Config, rt: &Runtime) -> Result<String, IniError> {
    let st = &config.station;
    let mut ini = Ini::new();

    ini.section("General")
        .set("Id", st.dmr_id)
        .set("Timeout", 10)
        .set("RptAddress", "127.0.0.1")
        .set("RptPort", DMR_HOST_PORT)
        .set("LocalAddress", "127.0.0.1")
        .set("LocalPort", DMR_GATEWAY_PORT)
        .set("RuleTrace", 0)
        .set("Daemon", 0)
        .set("TrunkingEnabled", 0)
        .set("Debug", 0);

    ini.section("Log")
        .set("DisplayLevel", 0)
        .set("MQTTLevel", 1);

    ini.section("Voice").set("Enabled", 0);

    ini.section("Info")
        .set("Callsign", &st.callsign)
        .set("TXFrequency", config.rf.tx_frequency_hz)
        .set("RXFrequency", config.rf.rx_frequency_hz)
        .set("Power", 1)
        .set("ColorCode", config.dmr.color_code)
        .set("Duplex", flag(st.duplex))
        .set("Latitude", coord(st.latitude))
        .set("Longitude", coord(st.longitude))
        .set("Height", st.height_m)
        .set("Location", &st.location)
        .set("Description", &st.description)
        .set("URL", &st.url);

    ini.section("XLX Network").set("Enabled", 0);

    for (i, net) in config.dmr.networks.iter().enumerate() {
        dmr_network_section(&mut ini, i + 1, net, config);
    }

    ini.section("GPSD").set("Enable", 0);
    ini.section("APRS").set("Enable", 0);
    mqtt_section(&mut ini, "Address", "dmr-gateway", config, rt);
    // Dynamic TG control subscribes to `<name>/dynamic` over MQTT. Only enable
    // it on the embedded broker, whose ACL lets just the internal account
    // publish; on an external broker anyone with publish rights could steer
    // dynamic talkgroups (decision 11).
    ini.section("Dynamic TG Control")
        .set("Enable", flag(matches!(config.mqtt, Mqtt::Embedded)));
    ini.section("Remote Commands").set("Enable", 0);

    ini.render()
}

/// Render `YSFGateway.ini`. The config must already be validated.
/// Reflector lists come from the host-file directory.
pub fn ysf_gateway_ini(config: &Config, rt: &Runtime) -> Result<String, IniError> {
    let st = &config.station;
    let ysf = &config.ysf;
    let mut ini = Ini::new();

    ini.section("General")
        .set("Callsign", &st.callsign)
        .set("Suffix", &ysf.suffix)
        .set("Id", st.dmr_id)
        .set("RptAddress", "127.0.0.1")
        .set("RptPort", YSF_HOST_PORT)
        .set("LocalAddress", "127.0.0.1")
        .set("LocalPort", YSF_GATEWAY_PORT)
        .set("WiresXCommandPassthrough", flag(ysf.wires_x_passthrough))
        .set("Debug", 0)
        .set("Daemon", 0);

    ini.section("Info")
        .set("RXFrequency", config.rf.rx_frequency_hz)
        .set("TXFrequency", config.rf.tx_frequency_hz)
        .set("Power", 1)
        .set("Latitude", coord(st.latitude))
        .set("Longitude", coord(st.longitude))
        .set("Height", st.height_m)
        .set("Name", &st.location)
        .set("Description", &st.description);

    ini.section("Log")
        .set("DisplayLevel", 0)
        .set("MQTTLevel", 1);

    ini.section("APRS").set("Enable", 0);
    mqtt_section(&mut ini, "Address", "ysf-gateway", config, rt);

    ini.section("Network");
    if let Some(startup) = &ysf.startup {
        ini.set("Startup", startup);
    }
    if let Some(options) = &ysf.options {
        ini.set("Options", options);
    }
    ini.set("InactivityTimeout", ysf.inactivity_timeout_min)
        .set("Reconnect", 0)
        .set("Revert", flag(ysf.revert))
        .set("Debug", 0);

    ini.section("YSF Network")
        .set("Enable", 1)
        .set("Port", 42000)
        .set("Hosts", format!("{}/YSFHosts.json", rt.hostfiles_dir))
        .set("ReloadTime", 60);

    ini.section("FCS Network")
        .set("Enable", 1)
        .set("Rooms", format!("{}/FCSRooms.txt", rt.hostfiles_dir))
        .set("Port", 42001);

    ini.section("GPSD").set("Enable", 0);
    ini.section("Remote Commands").set("Enable", 0);

    ini.render()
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
    // Remote commands (`<name>/command`, replies on `<name>/response`) let the
    // dashboard re-request the modem info after it reconnects (decision 11).
    // Only on the embedded broker, whose ACL lets just the internal account
    // publish; on an external broker anyone with publish rights could control
    // the hotspot.
    ini.section("Remote Control")
        .set("Enable", flag(matches!(config.mqtt, Mqtt::Embedded)));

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
        // Remote commands stay off: on an external broker anyone allowed to
        // publish could control the hotspot (decision 11).
        assert!(ini.contains("[Remote Control]\nEnable=0\n"));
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

    const FULL: &str = include_str!("../tests/fixtures/full.toml");

    fn golden(name: &str, actual: &str) {
        let path = format!("{}/tests/golden/{name}", env!("CARGO_MANIFEST_DIR"));
        // Regenerate with `UPDATE_GOLDEN=1 cargo test`, then review the diff.
        if std::env::var_os("UPDATE_GOLDEN").is_some() {
            std::fs::write(&path, actual).unwrap();
        }
        assert_eq!(actual, std::fs::read_to_string(&path).unwrap(), "{name}");
    }

    #[test]
    fn full_config_renders_expected_gateway_inis() {
        let config = crate::load_toml(FULL).expect("full fixture is valid");
        golden("DMRGateway.ini", &dmr_gateway_ini(&config, &rt()).unwrap());
        golden("YSFGateway.ini", &ysf_gateway_ini(&config, &rt()).unwrap());
    }

    #[test]
    fn render_all_skips_disabled_gateways() {
        let mut config = crate::load_toml(FULL).unwrap();
        let names = |c: &Config| {
            render_all(c, &rt())
                .unwrap()
                .iter()
                .map(|f| f.name)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            names(&config),
            ["MMDVM-Host.ini", "DMRGateway.ini", "YSFGateway.ini"]
        );
        config.ysf.enabled = false;
        assert_eq!(names(&config), ["MMDVM-Host.ini", "DMRGateway.ini"]);
        config.ysf.enabled = true;
        config.dmr.enabled = false;
        assert_eq!(names(&config), ["MMDVM-Host.ini", "YSFGateway.ini"]);
    }

    #[test]
    fn network_password_only_in_dmr_gateway() {
        let config = crate::load_toml(FULL).unwrap();
        let files = render_all(&config, &rt()).unwrap();
        for f in &files {
            assert_eq!(
                f.contents.contains("fixture-bm-password"),
                f.name == "DMRGateway.ini",
                "{}",
                f.name
            );
            assert!(!format!("{f:?}").contains("password"));
        }
    }

    #[test]
    fn network_id_defaults_to_station_id() {
        let config = crate::load_toml(FULL).unwrap();
        let ini = dmr_gateway_ini(&config, &rt()).unwrap();
        assert!(ini.contains("[DMR Network 1]\nEnabled=1\nName=BM\nId=1234567\n"));
        assert!(ini.contains("[DMR Network 2]\nEnabled=0\nName=TGIF\nId=123456701\n"));
    }

    #[test]
    fn external_broker_reaches_gateways() {
        let mut config = crate::load_toml(FULL).unwrap();
        config.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: None,
            password: None,
            topic_prefix: Some("fsp".into()),
        };
        let dmr = dmr_gateway_ini(&config, &rt()).unwrap();
        assert!(dmr.contains(
            "[MQTT]\nAddress=broker.lan\nPort=1883\nAuth=0\nKeepalive=60\nName=fsp/dmr-gateway\n"
        ));
        assert!(dmr.contains("[Dynamic TG Control]\nEnable=0\n"));
        let ysf = ysf_gateway_ini(&config, &rt()).unwrap();
        assert!(ysf.contains("Name=fsp/ysf-gateway\n"));
    }

    #[test]
    fn dynamic_tg_control_only_enabled_on_embedded_broker() {
        let mut config = crate::load_toml(FULL).unwrap();
        let embedded = dmr_gateway_ini(&config, &rt()).unwrap();
        assert!(embedded.contains("[Dynamic TG Control]\nEnable=1\n"));

        config.mqtt = Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some("fixture-pw".into()),
            topic_prefix: Some("ferrospot/N0CALL".into()),
        };
        let external = dmr_gateway_ini(&config, &rt()).unwrap();
        assert!(external.contains("[Dynamic TG Control]\nEnable=0\n"));
    }

    #[test]
    fn runtime_debug_redacts_password() {
        assert!(!format!("{:?}", rt()).contains("test-internal-password"));
    }
}
