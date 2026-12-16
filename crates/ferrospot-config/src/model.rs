//! Configuration data model. Field names are the user-facing file format.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Top-level FerroSpot configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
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
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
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

const fn default_mqtt_port() -> u16 {
    1883
}

/// Operator identity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Station {
    /// Amateur radio callsign, e.g. `N0CALL`.
    pub callsign: String,
    /// DMR radio ID (1..=16777215).
    pub dmr_id: u32,
    /// Duplex hotspot (separate RX and TX frequencies).
    #[serde(default)]
    pub duplex: bool,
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
}

impl Default for Dmr {
    fn default() -> Self {
        Self {
            enabled: false,
            color_code: default_color_code(),
        }
    }
}

const fn default_color_code() -> u8 {
    1
}

/// System Fusion (YSF) mode settings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Ysf {
    #[serde(default)]
    pub enabled: bool,
}
