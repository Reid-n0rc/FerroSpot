//! Configuration data model. Field names are the user-facing file format.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Top-level FerroSpot configuration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub station: Station,
    pub modem: Modem,
    pub rf: Rf,
    #[serde(default)]
    pub dmr: Dmr,
    #[serde(default)]
    pub ysf: Ysf,
    #[serde(default)]
    pub mqtt: Mqtt,
}

/// Which MQTT broker the services publish to.
///
/// `embedded` (the default) is the broker inside the container. Its bind
/// address, port, ACL and extra users are set with `FSP_MQTT_*` environment
/// variables (see the README), not here.
///
/// `external` connects every service directly to your own broker. The G4KLX
/// programs don't support TLS, and they subscribe to `<prefix>/<service>/command`:
/// authentication and ACLs on that broker are your responsibility.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
pub enum Mqtt {
    #[default]
    Embedded,
    External {
        host: String,
        #[serde(default = "default_mqtt_port")]
        port: u16,
        #[serde(default)]
        username: Option<String>,
        /// Stored in plain text in this file and in the rendered INI files.
        #[serde(default)]
        password: Option<String>,
        /// Topic prefix, e.g. `ferrospot/N0CALL`; topics become
        /// `<prefix>/<service>/<topic>`.
        #[serde(default)]
        topic_prefix: Option<String>,
    },
}

impl std::fmt::Debug for Mqtt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Embedded => f.write_str("Embedded"),
            Self::External {
                host,
                port,
                username,
                password,
                topic_prefix,
            } => f
                .debug_struct("External")
                .field("host", host)
                .field("port", port)
                .field("username", username)
                .field("password", &password.as_ref().map(|_| "<redacted>"))
                .field("topic_prefix", topic_prefix)
                .finish(),
        }
    }
}

const fn default_mqtt_port() -> u16 {
    1883
}

/// Operator identity, and the station details networks show in their
/// listings (`DMRGateway` and `YSFGateway` `[Info]`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Station {
    /// Amateur radio callsign, e.g. `N0CALL`.
    pub callsign: String,
    /// DMR radio ID (1..=16777215).
    pub dmr_id: u32,
    /// Duplex hotspot (separate RX and TX frequencies).
    #[serde(default)]
    pub duplex: bool,
    /// Town or grid shown by networks, e.g. `Springfield, IL`.
    #[serde(default)]
    pub location: String,
    /// Free-text description shown by networks.
    #[serde(default)]
    pub description: String,
    /// Web page for the station (optional).
    #[serde(default)]
    pub url: String,
    /// Latitude in decimal degrees (-90..=90).
    #[serde(default)]
    pub latitude: f64,
    /// Longitude in decimal degrees (-180..=180).
    #[serde(default)]
    pub longitude: f64,
    /// Antenna height above ground in metres.
    #[serde(default)]
    pub height_m: u32,
}

/// How MMDVM-Host reaches the modem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Modem {
    /// UART modem: GPIO hat (`/dev/ttyAMA0`) or USB (`/dev/serial/by-id/...`).
    Serial {
        port: String,
        #[serde(default = "default_uart_speed")]
        speed: u32,
    },
    /// No modem; for testing the stack without hardware.
    Null,
}

const fn default_uart_speed() -> u32 {
    115_200
}

/// Radio frequencies in hertz.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Rf {
    pub rx_frequency_hz: u64,
    pub tx_frequency_hz: u64,
}

/// DMR mode settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Dmr {
    #[serde(default)]
    pub enabled: bool,
    /// DMR colour code (0..=15).
    #[serde(default = "default_color_code")]
    pub color_code: u8,
    /// Networks `DMRGateway` connects to (`[[dmr.networks]]`), in routing
    /// order: the first network whose rules match a call gets it.
    #[serde(default)]
    pub networks: Vec<DmrNetwork>,
}

impl Default for Dmr {
    fn default() -> Self {
        Self {
            enabled: false,
            color_code: default_color_code(),
            networks: Vec::new(),
        }
    }
}

/// One `DMRGateway` network (`[DMR Network N]`). Routing fields map 1:1 to
/// `DMRGateway`'s rewrite keys; see its sample `DMRGateway.ini`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DmrNetwork {
    /// Short name shown in logs and the dashboard, e.g. `BM`.
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Master server hostname or IP address.
    pub address: String,
    #[serde(default = "default_dmr_network_port")]
    pub port: u16,
    /// Hotspot password for this network. Stored in plain text here and in
    /// the rendered `DMRGateway.ini` (`DMRGateway` needs it); never logged.
    #[serde(default)]
    pub password: Option<String>,
    /// Network-specific ID (e.g. a 9-digit ESSID); defaults to `station.dmr_id`.
    #[serde(default)]
    pub id: Option<u32>,
    /// Network options string (e.g. TGIF/BrandMeister static talkgroups).
    #[serde(default)]
    pub options: Option<String>,
    /// Send the station position to this network.
    #[serde(default)]
    pub location: bool,
    /// Slots whose talkgroup traffic all goes to this network (`PassAllTG`).
    #[serde(default)]
    pub pass_all_tg: Vec<u8>,
    /// Slots whose private-call traffic all goes to this network (`PassAllPC`).
    #[serde(default)]
    pub pass_all_pc: Vec<u8>,
    /// `TGRewrite`: from slot, from TG, to slot, to TG, range.
    #[serde(default)]
    pub tg_rewrite: Vec<[u32; 5]>,
    /// `PCRewrite`: from slot, from ID, to slot, to ID, range.
    #[serde(default)]
    pub pc_rewrite: Vec<[u32; 5]>,
    /// `TypeRewrite`: from slot, from TG, to slot, to ID, range.
    #[serde(default)]
    pub type_rewrite: Vec<[u32; 5]>,
    /// `SrcRewrite`: from slot, from ID, to slot, to TG, range.
    #[serde(default)]
    pub src_rewrite: Vec<[u32; 5]>,
    /// `TGDynRewrite`: slot, from TG, disconnect PC, status PC, to TG, range,
    /// then any talkgroups to exclude.
    #[serde(default)]
    pub tg_dyn_rewrite: Vec<Vec<u32>>,
    /// `IdRewrite`: RF ID, network ID.
    #[serde(default)]
    pub id_rewrite: Vec<[u32; 2]>,
}

impl std::fmt::Debug for DmrNetwork {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DmrNetwork")
            .field("name", &self.name)
            .field("enabled", &self.enabled)
            .field("address", &self.address)
            .field("port", &self.port)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("id", &self.id)
            .field("options", &self.options)
            .field("location", &self.location)
            .field("pass_all_tg", &self.pass_all_tg)
            .field("pass_all_pc", &self.pass_all_pc)
            .field("tg_rewrite", &self.tg_rewrite)
            .field("pc_rewrite", &self.pc_rewrite)
            .field("type_rewrite", &self.type_rewrite)
            .field("src_rewrite", &self.src_rewrite)
            .field("tg_dyn_rewrite", &self.tg_dyn_rewrite)
            .field("id_rewrite", &self.id_rewrite)
            .finish()
    }
}

const fn default_true() -> bool {
    true
}

const fn default_dmr_network_port() -> u16 {
    62031
}

const fn default_color_code() -> u8 {
    1
}

/// System Fusion (YSF) mode settings, including `YSFGateway`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Ysf {
    #[serde(default)]
    pub enabled: bool,
    /// Reflector to link at start: a YSF reflector name or ID from
    /// `YSFHosts.json`, or an FCS room such as `FCS00120`.
    #[serde(default)]
    pub startup: Option<String>,
    /// Callsign suffix `YSFGateway` reports (`RPT` or `ND`).
    #[serde(default = "default_ysf_suffix")]
    pub suffix: String,
    /// DG-ID bookings sent to the reflector, e.g. `20;21;`.
    #[serde(default)]
    pub options: Option<String>,
    /// Minutes without traffic before unlinking (0 = never).
    #[serde(default = "default_ysf_inactivity")]
    pub inactivity_timeout_min: u32,
    /// Relink to `startup` after the inactivity timeout.
    #[serde(default)]
    pub revert: bool,
    /// Pass WiRES-X commands from the radio to the reflector.
    #[serde(default)]
    pub wires_x_passthrough: bool,
}

impl Default for Ysf {
    fn default() -> Self {
        Self {
            enabled: false,
            startup: None,
            suffix: default_ysf_suffix(),
            options: None,
            inactivity_timeout_min: default_ysf_inactivity(),
            revert: false,
            wires_x_passthrough: false,
        }
    }
}

fn default_ysf_suffix() -> String {
    "RPT".into()
}

const fn default_ysf_inactivity() -> u32 {
    10
}
