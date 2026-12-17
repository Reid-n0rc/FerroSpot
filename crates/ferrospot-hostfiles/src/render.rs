//! Per-gateway host files rendered from the canonical snapshot.
//!
//! Each renderer writes only records that satisfy every read the gateway's
//! parser makes, because the G4KLX JSON parsers read the whole file inside
//! one `try` block: one record with a wrong type makes the gateway reject all
//! of them. The rules below were read from the gateways' sources:
//!
//! - YSFGateway / DGIdGateway: `YSFClients` (pinned under `upstream/`),
//!   `YSFReflectors.cpp`.
//! - P25Gateway: `g4klx/P25Clients` 0e549af, `P25Gateway/Reflectors.cpp`.
//! - NXDNGateway: `g4klx/NXDNClients` 539c393, `NXDNGateway/Reflectors.cpp`
//!   (same JSON shape as P25).
//! - M17Gateway: `g4klx/M17Gateway` c72b989, `Reflectors.cpp` (text,
//!   `fgets` into a 100-byte buffer, `strtok` on whitespace).

use serde_json::{Value, json};

use crate::model::{Reflector, ReflectorList, Snapshot};

/// One rendered file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rendered {
    /// File name as the gateway expects it (`YSFHosts.json`, …).
    pub name: &'static str,
    /// Gateways that read it.
    pub gateways: &'static str,
    pub text: String,
    /// Records written.
    pub kept: usize,
    /// Designators left out, with the reason.
    pub skipped: Vec<(String, &'static str)>,
}

/// Every gateway file this crate can render from `snapshot`.
#[must_use]
pub fn all(snapshot: &Snapshot) -> Vec<Rendered> {
    let mut out = vec![ysf_hosts_json(snapshot)];
    out.extend(p25_nxdn_hosts_json(snapshot, Numbered::P25));
    out.extend(p25_nxdn_hosts_json(snapshot, Numbered::Nxdn));
    out.extend(m17_hosts_txt(snapshot));
    out
}

fn entries(list: Option<&ReflectorList>) -> &[Reflector] {
    list.map_or(&[], |l| &l.entries)
}

/// Top-level keys the gateways ignore; they carry the CC BY notice.
fn notice(snapshot: &Snapshot) -> serde_json::Map<String, Value> {
    let s = &snapshot.source;
    let mut m = serde_json::Map::new();
    m.insert("_attribution".into(), json!(s.attribution));
    m.insert(
        "_license".into(),
        json!(format!("{} {}", s.license, s.license_url)),
    );
    m.insert("_modified".into(), json!(s.modified));
    m.insert("_generated_at".into(), json!(snapshot.generated_at));
    m
}

fn finish_json(mut doc: serde_json::Map<String, Value>, records: Vec<Value>) -> String {
    doc.insert("reflectors".into(), Value::Array(records));
    let mut text =
        serde_json::to_string_pretty(&Value::Object(doc)).expect("plain data serialises");
    text.push('\n');
    text
}

/// `YSFHosts.json` for YSFGateway and DGIdGateway.
///
/// Reads: `designator`, `name`, `country` (strings), `use_xx_prefix` (bool),
/// `user_count` (string), `port` (number), `description`/`ipv4`/`ipv6`
/// (string or null); records without `ipv4` or `ipv6` are skipped by the gateway.
///
/// # Panics
/// Never: the YSF details are checked before use.
#[must_use]
pub fn ysf_hosts_json(snapshot: &Snapshot) -> Rendered {
    let mut skipped = Vec::new();
    let mut records = Vec::new();
    for r in entries(snapshot.lists.ysf.as_ref()) {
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
        records.push(json!({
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
    Rendered {
        name: "YSFHosts.json",
        gateways: "YSFGateway, DGIdGateway",
        kept: records.len(),
        text: finish_json(notice(snapshot), records),
        skipped,
    }
}

/// P25 and NXDN share one JSON shape.
#[derive(Debug, Clone, Copy)]
pub enum Numbered {
    P25,
    Nxdn,
}

/// `P25Hosts.json` / `NXDNHosts.json`.
///
/// Reads: `designator` (unsigned number; above 65535 is skipped), `port`
/// (number), `ipv4`/`ipv6` (string or null, at least one resolvable).
/// `name`, `country` and `description` are extra keys for dashboards; the
/// gateways ignore them. `None` when the snapshot has no such list.
#[must_use]
pub fn p25_nxdn_hosts_json(snapshot: &Snapshot, kind: Numbered) -> Option<Rendered> {
    let (list, name, gateways) = match kind {
        Numbered::P25 => (snapshot.lists.p25.as_ref()?, "P25Hosts.json", "P25Gateway"),
        Numbered::Nxdn => (
            snapshot.lists.nxdn.as_ref()?,
            "NXDNHosts.json",
            "NXDNGateway",
        ),
    };
    let mut skipped = Vec::new();
    let mut records = Vec::new();
    for r in &list.entries {
        let tg = r.designator.parse::<u32>().ok().filter(|tg| *tg <= 0xFFFF);
        let reason = match (tg, r.port) {
            (None, _) => Some("designator is not a 16-bit talkgroup"),
            (_, None) => Some("no port"),
            _ if r.ipv4.is_none() && r.ipv6.is_none() => Some("no IPv4/IPv6 address"),
            _ => None,
        };
        if let Some(reason) = reason {
            skipped.push((r.designator.clone(), reason));
            continue;
        }
        records.push(json!({
            "designator": tg,
            "name": r.name,
            "country": r.country,
            "description": r.description,
            "port": r.port,
            "ipv4": r.ipv4,
            "ipv6": r.ipv6,
        }));
    }
    Some(Rendered {
        name,
        gateways,
        kept: records.len(),
        text: finish_json(notice(snapshot), records),
        skipped,
    })
}

/// Longest line M17Gateway reads in one piece (`fgets` into 100 bytes,
/// including the newline and the terminating NUL).
pub const M17_MAX_LINE: usize = 98;

/// `M17Hosts.txt`: `M17-<designator> <host> <port>` per line, `#` comments.
///
/// M17Gateway cuts names to 7 characters (`M17-` + 3), so longer designators
/// are skipped rather than renamed. Every line (comments too) stays within
/// [`M17_MAX_LINE`] bytes: a longer comment would be read in two pieces, and
/// the second piece doesn't start with `#`.
///
/// # Panics
/// Never: host and port are checked before use.
#[must_use]
pub fn m17_hosts_txt(snapshot: &Snapshot) -> Option<Rendered> {
    let list = snapshot.lists.m17.as_ref()?;
    let s = &snapshot.source;
    let mut text = String::new();
    for line in [
        "# M17Hosts.txt for M17Gateway".to_owned(),
        format!("# {}", s.attribution),
        format!("# Licence: {} {}", s.license, s.license_url),
        "# Modified: reformatted by FerroSpot; unusable records removed.".to_owned(),
        format!("# Generated: {}", snapshot.generated_at),
        "# Format: <name> <host> <port>".to_owned(),
    ] {
        text.push_str(&truncate(&line, M17_MAX_LINE - 1));
        text.push('\n');
    }
    let mut skipped = Vec::new();
    let mut kept = 0;
    for r in &list.entries {
        let host = r.ipv4.as_ref().or(r.ipv6.as_ref());
        let valid_name =
            r.designator.len() <= 3 && r.designator.chars().all(|c| c.is_ascii_alphanumeric());
        let reason = match (valid_name, host, r.port) {
            (false, ..) => Some("designator not 1-3 letters/digits"),
            (_, None, _) => Some("no IPv4/IPv6 address"),
            (.., None) => Some("no port"),
            _ => None,
        };
        if let Some(reason) = reason {
            skipped.push((r.designator.clone(), reason));
            continue;
        }
        let line = format!(
            "M17-{} {} {}\n",
            r.designator,
            host.expect("checked above"),
            r.port.expect("checked above")
        );
        if line.len() > M17_MAX_LINE {
            skipped.push((r.designator.clone(), "line too long for M17Gateway"));
            continue;
        }
        text.push_str(&line);
        kept += 1;
    }
    Some(Rendered {
        name: "M17Hosts.txt",
        gateways: "M17Gateway",
        text,
        kept,
        skipped,
    })
}

/// Cut to at most `max` bytes on a character boundary.
fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_owned();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_owned()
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

#[cfg(test)]
mod tests {
    use super::truncate;

    #[test]
    fn truncates_on_char_boundary() {
        assert_eq!(truncate("ab—cd", 3), "ab");
        assert_eq!(truncate("abc", 5), "abc");
    }
}
