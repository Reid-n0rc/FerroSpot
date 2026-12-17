//! Per-gateway host files rendered from the canonical snapshot.
//!
//! Only YSFGateway is pinned today; P25/NXDN/M17 formats come with their
//! gateways (#13), checked against the pinned parsers the same way.

use serde_json::{Value, json};

use crate::model::{Reflector, Snapshot};

/// `YSFHosts.json` for YSFGateway (pinned `YSFReflectors.cpp`).
///
/// YSFGateway parses the whole file inside one `try` block, and nlohmann's
/// typed reads throw on a wrong type. So one record with a null `country` or
/// a numeric `user_count` would make it reject every reflector. Only records
/// that satisfy all of its reads are written:
/// `designator`, `name`, `country` (strings), `use_xx_prefix` (bool),
/// `user_count` (string), `port` (number), `description`/`ipv4`/`ipv6`
/// (string or null), and at least one of `ipv4`/`ipv6` (it skips others).
///
/// Returns the file and the designators left out, with the reason.
///
/// # Panics
/// Never: the YSF details are checked before use and plain data serialises.
#[must_use]
pub fn ysf_hosts_json(snapshot: &Snapshot) -> (String, Vec<(String, &'static str)>) {
    let mut skipped = Vec::new();
    let mut out = Vec::new();
    let entries: &[Reflector] = snapshot.lists.ysf.as_ref().map_or(&[], |l| &l.entries);
    for r in entries {
        let reason = match (&r.name, &r.country, &r.ysf, r.port) {
            (None, ..) => Some("no name"),
            (_, None, ..) => Some("no country"),
            (_, _, None, _) => Some("no YSF details"),
            (.., None) => Some("no port"),
            _ if r.ipv4.is_none() && r.ipv6.is_none() => Some("no IPv4/IPv6 address"),
            _ => None,
        };
        if let Some(reason) = reason {
            skipped.push((r.designator.clone(), reason));
            continue;
        }
        let ysf = r.ysf.as_ref().expect("checked above");
        out.push(json!({
            "designator": r.designator,
            "name": r.name,
            "country": r.country,
            "use_xx_prefix": ysf.use_xx_prefix,
            "user_count": format!("{:03}", ysf.user_count),
            "description": r.description,
            "port": r.port,
            "ipv4": r.ipv4,
            "ipv6": r.ipv6,
        }));
    }
    let doc = json!({
        // YSFGateway reads only `reflectors`; these keys carry the CC BY notice.
        "_attribution": snapshot.source.attribution,
        "_license": format!("{} {}", snapshot.source.license, snapshot.source.license_url),
        "_modified": snapshot.source.modified,
        "_generated_at": snapshot.generated_at,
        "reflectors": Value::Array(out),
    });
    let mut text = serde_json::to_string_pretty(&doc).expect("plain data serialises");
    text.push('\n');
    (text, skipped)
}

/// `ATTRIBUTION.txt` shipped next to the files.
#[must_use]
pub fn attribution(snapshot: &Snapshot) -> String {
    let s = &snapshot.source;
    format!(
        "{}\nLicence: {} ({})\nAcceptable use: {}\nModified: {}\nSnapshot built: {}\n",
        s.attribution, s.license, s.license_url, s.aup_url, s.modified, snapshot.generated_at
    )
}
