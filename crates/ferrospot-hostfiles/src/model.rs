//! Canonical host-file snapshot (`reflectors.json`): one enriched,
//! versioned JSON document. The per-gateway files (`YSFHosts.json`, …) are
//! rendered from it on the hotspot, never stored as the source of truth.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Bump on any incompatible change to this file's shape.
pub const FORMAT: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    /// Format version of this file ([`FORMAT`]).
    pub format: u32,
    /// When FerroSpot built this snapshot (RFC 3339, UTC).
    pub generated_at: String,
    /// SHA-256 of `lists` without volatile fields (`last_verified_at`):
    /// unchanged data gives the same hash, so publishing can be skipped.
    pub content_hash: String,
    pub source: Source,
    pub lists: Lists,
}

/// Where the data came from and its licence terms.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub name: String,
    pub url: String,
    /// SPDX identifier, e.g. `CC-BY-4.0`.
    pub license: String,
    pub license_url: String,
    pub attribution: String,
    pub aup_url: String,
    /// How FerroSpot changed the data (CC BY requires saying so).
    pub modified: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Lists {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ysf: Option<ReflectorList>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub p25: Option<ReflectorList>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nxdn: Option<ReflectorList>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub m17: Option<ReflectorList>,
    /// URF/URFD multi-protocol reflectors (D-Star DExtra/DPlus/DCS, …).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub urf: Option<ReflectorList>,
    /// DMR (`HomeBrew`) networks and their servers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dmr_networks: Option<NetworkList>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReflectorList {
    /// `generated_at` of the `DVRef` response.
    pub upstream_generated_at: String,
    pub count: usize,
    pub entries: Vec<Reflector>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NetworkList {
    pub upstream_generated_at: String,
    pub count: usize,
    pub entries: Vec<DmrNetwork>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Reflector {
    /// Number or short name dialled on the radio (e.g. YSF `00006`, P25 `10200`).
    pub designator: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// ISO 3166-1 alpha-2 (as listed).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dns: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ipv4: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ipv6: Option<String>,
    /// Absent for URF (each protocol uses its well-known port).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    /// Dashboard / home page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sponsor: Option<String>,
    /// `DVRef`'s hosting classification (`business`, `hosting`, …).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub network_type: Option<String>,
    /// M17/URF modules.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modules: Vec<Module>,
    /// URF protocols (`D-Star (DExtra)`, …).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ysf: Option<YsfInfo>,
    /// Last time `DVRef` verified the listing (volatile: excluded from the content hash).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_verified_at: Option<String>,
}

/// One reflector module (M17 and URF).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Module {
    /// Module letter (`A`…`Z`).
    pub module: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// URF: protocol linked to this module (`DMR`, `D-Star (DCS)`, `All`, …).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    /// URF: transcoded between modes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transcode: Option<bool>,
    /// M17: carries encrypted traffic.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encrypted: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct YsfInfo {
    /// Show as `XX-<name>` instead of `<country>-<name>` in Wires-X lists.
    pub use_xx_prefix: bool,
    /// Connected users as reported by `DVRef` (`user_count`).
    pub user_count: u32,
    /// Also listed as an FCS room (`RefCheck`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fcs_cross_listed: Option<bool>,
    /// Flagged by `RefCheck` for protocol abuse.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol_abuse: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DmrNetwork {
    pub network: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sponsor: Option<String>,
    /// `DVRef` endpoint listing this network's talkgroups.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub talkgroups_url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub servers: Vec<DmrServer>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DmrServer {
    pub server: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dns: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ipv4: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ipv6: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
}

impl Lists {
    /// `(name, count)` for every list present.
    #[must_use]
    pub fn counts(&self) -> Vec<(&'static str, usize)> {
        let r = |n, l: &Option<ReflectorList>| l.as_ref().map(|l| (n, l.count));
        [
            r("ysf", &self.ysf),
            r("p25", &self.p25),
            r("nxdn", &self.nxdn),
            r("m17", &self.m17),
            r("urf", &self.urf),
            self.dmr_networks
                .as_ref()
                .map(|l| ("dmr_networks", l.count)),
        ]
        .into_iter()
        .flatten()
        .collect()
    }

    /// Copy with volatile fields (`last_verified_at`, upstream timestamps) cleared.
    #[must_use]
    pub fn stable(&self) -> Self {
        let mut stable = self.clone();
        for list in [
            &mut stable.ysf,
            &mut stable.p25,
            &mut stable.nxdn,
            &mut stable.m17,
            &mut stable.urf,
        ]
        .into_iter()
        .flatten()
        {
            list.upstream_generated_at.clear();
            for e in &mut list.entries {
                e.last_verified_at = None;
            }
        }
        if let Some(n) = &mut stable.dmr_networks {
            n.upstream_generated_at.clear();
        }
        stable
    }

    /// Hex SHA-256 over the lists with volatile fields cleared.
    ///
    /// # Panics
    /// Never: serialising plain data structures cannot fail.
    #[must_use]
    pub fn content_hash(&self) -> String {
        let stable = self.stable();
        let bytes = serde_json::to_vec(&stable).expect("plain data serialises");
        let digest = Sha256::digest(&bytes);
        digest.iter().fold(String::with_capacity(64), |mut s, b| {
            use std::fmt::Write as _;
            let _ = write!(s, "{b:02x}");
            s
        })
    }
}

impl Snapshot {
    /// Copy with the build time and volatile list fields cleared, for hashing
    /// what would be published.
    #[must_use]
    pub fn stable(&self) -> Self {
        Self {
            generated_at: String::new(),
            lists: self.lists.stable(),
            ..self.clone()
        }
    }
}

/// JSON Schema of `reflectors.json`, pretty-printed with a trailing newline.
///
/// # Panics
/// Never: the schema is plain data.
#[must_use]
pub fn schema_json() -> String {
    let mut s =
        serde_json::to_string_pretty(&schemars::schema_for!(Snapshot)).expect("schema serialises");
    s.push('\n');
    s
}
