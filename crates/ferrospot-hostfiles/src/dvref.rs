//! `DVRef` API v2 list responses → canonical lists.
//!
//! Each record is converted on its own: a record with a wrong type or a
//! missing required field is rejected (and reported), never the whole list.
//! Fields this module doesn't know are collected as "drift" so a schema change
//! upstream shows up in the build report instead of passing silently.

use std::collections::BTreeSet;

use serde_json::{Map, Value};

use crate::model::{
    DmrNetwork, DmrServer, Module, NetworkList, Reflector, ReflectorList, Source, YsfInfo,
};

/// Which `DVRef` list a response holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ListKind {
    Ysf,
    P25,
    Nxdn,
    M17,
    Urf,
    DmrNetworks,
}

impl ListKind {
    pub const ALL: [Self; 6] = [
        Self::Ysf,
        Self::P25,
        Self::Nxdn,
        Self::M17,
        Self::Urf,
        Self::DmrNetworks,
    ];

    /// File name stem used by `scripts/dvref-fetch.sh` and the build (`<name>.json`).
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Ysf => "ysf",
            Self::P25 => "p25",
            Self::Nxdn => "nxdn",
            Self::M17 => "m17",
            Self::Urf => "urf",
            Self::DmrNetworks => "dmr_networks",
        }
    }

    /// Smallest plausible entry count; fewer means a broken response.
    #[must_use]
    pub const fn floor(self) -> usize {
        match self {
            Self::Ysf => 500,
            Self::P25 | Self::Nxdn => 100,
            Self::M17 | Self::Urf | Self::DmrNetworks => 50,
        }
    }

    const fn array_key(self) -> &'static str {
        match self {
            Self::DmrNetworks => "networks",
            _ => "reflectors",
        }
    }

    const fn needs_port(self) -> bool {
        !matches!(self, Self::Urf | Self::DmrNetworks)
    }
}

/// Fields read from every reflector record, plus per-list extras.
const COMMON: &[&str] = &[
    "designator",
    "name",
    "description",
    "country",
    "dns",
    "ipv4",
    "ipv6",
    "port",
    "url",
    "sponsor",
    "network_type",
    "last_verified_at",
];
/// Known upstream fields FerroSpot deliberately drops.
const DROPPED: &[&str] = &[
    "slug",
    "ip_source",
    "dns_cache_updated_at",
    "extended_description",
];

fn extra_fields(kind: ListKind) -> &'static [&'static str] {
    match kind {
        ListKind::Ysf => &[
            "use_xx_prefix",
            "user_count",
            "refcheck_fcs_cross_listed",
            "refcheck_protocol_abuse",
        ],
        ListKind::M17 => &["modules", "encrypted"],
        ListKind::Urf => &["modules", "enabled_modes"],
        _ => &[],
    }
}

/// A record that couldn't be used, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejected {
    pub id: String,
    pub reason: String,
}

/// Result of converting one `DVRef` response.
#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    pub kind: ListKind,
    pub source: Source,
    pub upstream_generated_at: String,
    pub list: ParsedList,
    pub rejected: Vec<Rejected>,
    /// Field names seen upstream that this module doesn't know.
    pub unknown_fields: BTreeSet<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ParsedList {
    Reflectors(ReflectorList),
    Networks(NetworkList),
}

impl ParsedList {
    #[must_use]
    pub const fn count(&self) -> usize {
        match self {
            Self::Reflectors(l) => l.count,
            Self::Networks(l) => l.count,
        }
    }
}

/// Errors that make a whole response unusable.
#[derive(Debug, thiserror::Error)]
pub enum ParseError {
    #[error("not JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("response status is {0:?}, not \"success\"")]
    Status(String),
    #[error("missing or malformed field `{0}`")]
    Shape(&'static str),
    #[error(
        "licence is {0:?}, not CC-BY-4.0: stop and review the new terms before using this data"
    )]
    License(String),
}

fn s(o: &Map<String, Value>, k: &str) -> Result<Option<String>, String> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(v)) => {
            let v = v.trim();
            Ok((!v.is_empty()).then(|| v.to_owned()))
        }
        Some(other) => Err(format!("`{k}` is {other}, expected a string")),
    }
}

fn port(o: &Map<String, Value>, k: &str) -> Result<Option<u16>, String> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_u64()
            .and_then(|p| u16::try_from(p).ok())
            .filter(|p| *p > 0)
            .map(Some)
            .ok_or_else(|| format!("`{k}` is {v}, expected a port 1-65535")),
    }
}

fn strings(o: &Map<String, Value>, k: &str) -> Result<Vec<String>, String> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| format!("`{k}` holds {v}, expected strings"))
            })
            .collect(),
        Some(other) => Err(format!("`{k}` is {other}, expected a list")),
    }
}

/// Designators are strings for YSF/M17/URF and integers for P25/NXDN.
fn designator(o: &Map<String, Value>) -> Result<String, String> {
    match o.get("designator") {
        Some(Value::String(v)) if !v.trim().is_empty() => Ok(v.trim().to_owned()),
        Some(Value::Number(n)) if n.as_u64().is_some() => Ok(n.to_string()),
        None | Some(Value::Null) => Err("`designator` missing".into()),
        Some(other) => Err(format!(
            "`designator` is {other}, expected a string or number"
        )),
    }
}

/// M17 sends module letters plus a separate `encrypted` list; URF sends objects.
fn modules(o: &Map<String, Value>, unknown: &mut BTreeSet<String>) -> Result<Vec<Module>, String> {
    const KNOWN: &[&str] = &["module", "slug", "description", "mode", "transcode"];
    let encrypted = strings(o, "encrypted")?;
    let Some(list) = o.get("modules") else {
        return Ok(Vec::new());
    };
    let Some(items) = list.as_array() else {
        return if list.is_null() {
            Ok(Vec::new())
        } else {
            Err(format!("`modules` is {list}, expected a list"))
        };
    };
    items
        .iter()
        .map(|m| match m {
            Value::String(letter) => Ok(Module {
                module: letter.clone(),
                encrypted: o
                    .contains_key("encrypted")
                    .then(|| encrypted.contains(letter)),
                ..Module::default()
            }),
            Value::Object(mo) => {
                for k in mo.keys().filter(|k| !KNOWN.contains(&k.as_str())) {
                    unknown.insert(format!("modules[].{k}"));
                }
                Ok(Module {
                    module: s(mo, "module")?.ok_or("module `module` missing")?,
                    description: s(mo, "description")?,
                    mode: s(mo, "mode")?,
                    transcode: mo.get("transcode").and_then(Value::as_bool),
                    encrypted: None,
                })
            }
            other => Err(format!(
                "`modules` holds {other}, expected a letter or an object"
            )),
        })
        .collect()
}

fn ysf_info(o: &Map<String, Value>) -> Result<YsfInfo, String> {
    let use_xx_prefix = o
        .get("use_xx_prefix")
        .and_then(Value::as_bool)
        .ok_or("`use_xx_prefix` missing or not a boolean")?;
    // `DVRef` sends a zero-padded string ("000"); YSFGateway requires a string.
    let user_count = match o.get("user_count") {
        Some(Value::String(c)) => c
            .trim()
            .parse::<u32>()
            .map_err(|_| format!("`user_count` {c:?} is not a number"))?,
        Some(other) => {
            return Err(format!(
                "`user_count` is {other}, expected a numeric string"
            ));
        }
        None => return Err("`user_count` missing".into()),
    };
    let flag = |k| o.get(k).and_then(Value::as_bool);
    Ok(YsfInfo {
        use_xx_prefix,
        user_count,
        fcs_cross_listed: flag("refcheck_fcs_cross_listed"),
        protocol_abuse: flag("refcheck_protocol_abuse"),
    })
}

fn reflector(
    kind: ListKind,
    o: &Map<String, Value>,
    unknown: &mut BTreeSet<String>,
) -> Result<Reflector, String> {
    let r = Reflector {
        designator: designator(o)?,
        name: s(o, "name")?,
        description: s(o, "description")?,
        country: s(o, "country")?,
        dns: s(o, "dns")?,
        ipv4: s(o, "ipv4")?,
        ipv6: s(o, "ipv6")?,
        port: port(o, "port")?,
        url: s(o, "url")?,
        sponsor: s(o, "sponsor")?,
        network_type: s(o, "network_type")?,
        modules: modules(o, unknown)?,
        modes: strings(o, "enabled_modes")?,
        ysf: if kind == ListKind::Ysf {
            Some(ysf_info(o)?)
        } else {
            None
        },
        last_verified_at: s(o, "last_verified_at")?,
    };
    if kind.needs_port() && r.port.is_none() {
        return Err("`port` missing".into());
    }
    if r.dns.is_none() && r.ipv4.is_none() && r.ipv6.is_none() {
        return Err("no address (dns, ipv4, ipv6 all empty)".into());
    }
    Ok(r)
}

fn network(o: &Map<String, Value>, unknown: &mut BTreeSet<String>) -> Result<DmrNetwork, String> {
    const KNOWN: &[&str] = &[
        "network",
        "slug",
        "tglist",
        "url",
        "sponsor",
        "servers",
        "description",
    ];
    const SERVER: &[&str] = &["server", "slug", "dns", "ipv4", "ipv6", "port", "country"];
    for k in o.keys().filter(|k| !KNOWN.contains(&k.as_str())) {
        unknown.insert(k.clone());
    }
    let servers = match o.get("servers") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| {
                let so = v.as_object().ok_or("server entry is not an object")?;
                for k in so.keys().filter(|k| !SERVER.contains(&k.as_str())) {
                    unknown.insert(format!("servers[].{k}"));
                }
                Ok(DmrServer {
                    server: s(so, "server")?.ok_or("server `server` missing")?,
                    dns: s(so, "dns")?,
                    ipv4: s(so, "ipv4")?,
                    ipv6: s(so, "ipv6")?,
                    port: port(so, "port")?,
                    country: s(so, "country")?,
                })
            })
            .collect::<Result<_, String>>()?,
        Some(other) => return Err(format!("`servers` is {other}, expected a list")),
    };
    Ok(DmrNetwork {
        network: s(o, "network")?.ok_or("`network` missing")?,
        description: s(o, "description")?,
        url: s(o, "url")?,
        sponsor: s(o, "sponsor")?,
        talkgroups_url: s(o, "tglist")?,
        servers,
    })
}

fn id_of(o: &Map<String, Value>) -> String {
    ["designator", "network", "slug"]
        .iter()
        .find_map(|k| {
            o.get(*k)
                .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_owned))
        })
        .unwrap_or_else(|| "?".into())
}

fn networks(
    items: &[Value],
    at: &str,
    rejected: &mut Vec<Rejected>,
    unknown: &mut BTreeSet<String>,
) -> NetworkList {
    let mut entries = Vec::new();
    let mut seen = BTreeSet::new();
    for item in items {
        let Some(o) = item.as_object() else {
            rejected.push(Rejected {
                id: "?".into(),
                reason: "not an object".into(),
            });
            continue;
        };
        match network(o, unknown) {
            Ok(n) if !seen.insert(n.network.clone()) => {
                rejected.push(Rejected {
                    id: n.network,
                    reason: "duplicate network".into(),
                });
            }
            Ok(n) => entries.push(n),
            Err(reason) => rejected.push(Rejected {
                id: id_of(o),
                reason,
            }),
        }
    }
    NetworkList {
        upstream_generated_at: at.to_owned(),
        count: entries.len(),
        entries,
    }
}

fn reflectors(
    kind: ListKind,
    items: &[Value],
    at: &str,
    rejected: &mut Vec<Rejected>,
    unknown: &mut BTreeSet<String>,
) -> ReflectorList {
    let mut entries: Vec<Reflector> = Vec::new();
    let mut seen = BTreeSet::new();
    let extras = extra_fields(kind);
    for item in items {
        let Some(o) = item.as_object() else {
            rejected.push(Rejected {
                id: "?".into(),
                reason: "not an object".into(),
            });
            continue;
        };
        for k in o.keys() {
            let k = k.as_str();
            if !COMMON.contains(&k) && !DROPPED.contains(&k) && !extras.contains(&k) {
                unknown.insert(k.to_owned());
            }
        }
        match reflector(kind, o, unknown) {
            Ok(r) if !seen.insert(r.designator.clone()) => {
                rejected.push(Rejected {
                    id: r.designator,
                    reason: "duplicate designator".into(),
                });
            }
            Ok(r) => entries.push(r),
            Err(reason) => rejected.push(Rejected {
                id: id_of(o),
                reason,
            }),
        }
    }
    ReflectorList {
        upstream_generated_at: at.to_owned(),
        count: entries.len(),
        entries,
    }
}

/// Convert one `DVRef` list response.
///
/// # Errors
/// When the response as a whole is unusable (not JSON, not `success`,
/// missing envelope fields, or a licence other than CC BY 4.0).
pub fn parse(kind: ListKind, body: &[u8]) -> Result<Parsed, ParseError> {
    let v: Value = serde_json::from_slice(body)?;
    let status = v.get("status").and_then(Value::as_str).unwrap_or_default();
    if status != "success" {
        return Err(ParseError::Status(status.to_owned()));
    }
    let meta = v
        .get("_dvref_metadata")
        .ok_or(ParseError::Shape("_dvref_metadata"))?;
    let lic = meta
        .get("license")
        .ok_or(ParseError::Shape("_dvref_metadata.license"))?;
    let spdx = lic
        .get("spdx_id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if spdx != "CC-BY-4.0" {
        return Err(ParseError::License(spdx.to_owned()));
    }
    let text = |v: &Value, k: &'static str| {
        v.get(k)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or(ParseError::Shape(k))
    };
    let source = Source {
        name: "DVRef".into(),
        url: "https://dvref.com/".into(),
        license: spdx.to_owned(),
        license_url: text(lic, "url")?,
        attribution: text(meta, "attribution")?,
        aup_url: text(meta, "aup_url")?,
        modified: "Reformatted by FerroSpot: fields renamed, normalised and validated; unusable records removed.".into(),
    };
    let upstream_generated_at = text(&v, "generated_at")?;
    let items = v
        .get("data")
        .and_then(|d| d.get(kind.array_key()))
        .and_then(Value::as_array)
        .ok_or(ParseError::Shape("data list"))?;

    let mut rejected = Vec::new();
    let mut unknown = BTreeSet::new();
    let list = if kind == ListKind::DmrNetworks {
        ParsedList::Networks(networks(
            items,
            &upstream_generated_at,
            &mut rejected,
            &mut unknown,
        ))
    } else {
        ParsedList::Reflectors(reflectors(
            kind,
            items,
            &upstream_generated_at,
            &mut rejected,
            &mut unknown,
        ))
    };
    Ok(Parsed {
        kind,
        source,
        upstream_generated_at,
        list,
        rejected,
        unknown_fields: unknown,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn envelope(kind: ListKind, items: &str) -> Vec<u8> {
        format!(
            r#"{{"status":"success","generated_at":"2026-12-17T12:00:00Z",
            "_dvref_metadata":{{"license":{{"name":"CC BY","spdx_id":"CC-BY-4.0","url":"https://creativecommons.org/licenses/by/4.0/"}},
            "attribution":"Reflector data provided by DVRef — https://dvref.com/","aup_url":"https://dvref.com/aup/"}},
            "data":{{"{}":[{items}]}}}}"#,
            kind.array_key()
        )
        .into_bytes()
    }

    #[test]
    fn rejects_bad_records_not_the_list() {
        let body = envelope(
            ListKind::P25,
            r#"{"designator":"10200","name":"North America","ipv4":"1.2.3.4","port":41000,"slug":"x"},
               {"designator":"10201","ipv4":"1.2.3.5","port":"41000"},
               {"designator":"10202","port":41000},
               {"designator":"10200","ipv4":"9.9.9.9","port":41000}"#,
        );
        let p = parse(ListKind::P25, &body).unwrap();
        assert_eq!(p.list.count(), 1);
        let reasons: Vec<_> = p
            .rejected
            .iter()
            .map(|r| (r.id.as_str(), r.reason.as_str()))
            .collect();
        assert!(reasons[0].1.contains("expected a port"), "{reasons:?}");
        assert!(reasons[1].1.contains("no address"), "{reasons:?}");
        assert_eq!(reasons[2], ("10200", "duplicate designator"));
    }

    #[test]
    fn whole_response_errors() {
        assert!(matches!(
            parse(ListKind::Ysf, b"<html>"),
            Err(ParseError::Json(_))
        ));
        assert!(matches!(
            parse(ListKind::Ysf, br#"{"status":"error","message":"x"}"#),
            Err(ParseError::Status(_))
        ));
        let other_licence = String::from_utf8(envelope(ListKind::Ysf, ""))
            .unwrap()
            .replace("CC-BY-4.0", "CC-BY-NC-4.0");
        assert!(matches!(
            parse(ListKind::Ysf, other_licence.as_bytes()),
            Err(ParseError::License(_))
        ));
    }

    #[test]
    fn reports_unknown_fields() {
        let body = envelope(
            ListKind::Nxdn,
            r#"{"designator":"65000","ipv4":"1.2.3.4","port":41400,"shiny":true}"#,
        );
        let p = parse(ListKind::Nxdn, &body).unwrap();
        assert_eq!(p.unknown_fields.into_iter().collect::<Vec<_>>(), ["shiny"]);
    }
}
