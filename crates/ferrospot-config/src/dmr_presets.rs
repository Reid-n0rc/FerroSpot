//! DMR network presets (#636, decision 111): the networks a user picks from
//! instead of a blank form, from `crates/ferrospot-config/data/dmr-networks.toml` (fs-analyst's
//! sourced facts): loading and checking them, matching a stored address to
//! its preset, and the server a new network starts on.

use std::sync::OnceLock;

use serde::Deserialize;

const PRESETS_TOML: &str = include_str!("../data/dmr-networks.toml");
const COUNTRIES_TXT: &str = include_str!("../data/dmr-id-countries.txt");

/// What a preset asks for as the password.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PasswordKind {
    /// The user's own, from the network's self-care page.
    User,
    /// One public value for everyone, filled in.
    Shared,
    /// The public value, unless the user set their own on the network.
    SharedOrUser,
}

/// The login ID a preset takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum IdRule {
    /// The station's DMR ID, or the DMR ID plus a suffix 01 to 99 (#622).
    Suffix,
}

/// How a preset with several servers recommends one; see
/// [`recommended_server`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Recommend {
    /// Only the single server in the station's country.
    #[default]
    Country,
    /// As `Country`, and several in the country are picked by DMR ID.
    Spread,
}

/// One server of a preset.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Server {
    /// What the server list shows, e.g. `United States 3102`.
    pub label: String,
    pub address: String,
    /// The network's number for it; its first three digits are the country.
    #[serde(default)]
    pub number: Option<u32>,
    /// A port of its own, else the preset's.
    #[serde(default)]
    pub port: Option<u16>,
    /// A shared password of its own, else the preset's.
    #[serde(default)]
    pub shared_password: Option<String>,
    /// Other addresses that reach it (IPs in imported configs).
    #[serde(default)]
    pub aliases: Vec<String>,
}

/// One DMR network preset; field meanings are in the data file's header.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub description: String,
    pub port: u16,
    pub password: PasswordKind,
    #[serde(default)]
    pub shared_password: Option<String>,
    #[serde(default)]
    pub password_help: Option<String>,
    pub docs_site: String,
    pub docs_url: String,
    pub id_rule: IdRule,
    #[serde(default)]
    pub recommend: Recommend,
    /// The address the network itself names, when nothing else applies.
    #[serde(default)]
    pub recommended: Option<String>,
    pub prefix: u8,
    #[serde(default)]
    pub detect_suffix: Vec<String>,
    #[serde(default)]
    pub detect_hosts: Vec<String>,
    pub checked: String,
    pub sources: Vec<String>,
    pub server: Vec<Server>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PresetFile {
    schema: u32,
    network: Vec<Preset>,
}

/// The bundled presets. Empty if the file doesn't load, which its tests
/// rule out; a UI then offers only the custom form.
#[must_use]
pub fn presets() -> &'static [Preset] {
    static PRESETS: OnceLock<Vec<Preset>> = OnceLock::new();
    PRESETS.get_or_init(|| parse(PRESETS_TOML).unwrap_or_default())
}

/// Parse and check a presets file.
pub fn parse(text: &str) -> Result<Vec<Preset>, String> {
    let file: PresetFile = toml::from_str(text).map_err(|e| e.to_string())?;
    if file.schema != 1 {
        return Err(format!("unknown schema {}", file.schema));
    }
    for (i, p) in file.network.iter().enumerate() {
        check_preset(p).map_err(|e| format!("{}: {e}", p.id))?;
        if file.network[..i].iter().any(|q| q.id == p.id) {
            return Err(format!("{}: the id is used twice", p.id));
        }
        for q in &file.network[..i] {
            if let Some(host) = hosts(p)
                .find(|h| matches(q, h))
                .or_else(|| hosts(q).find(|h| matches(p, h)))
            {
                return Err(format!("{host} is in both {} and {}", q.id, p.id));
            }
        }
    }
    Ok(file.network)
}

fn check_preset(p: &Preset) -> Result<(), String> {
    let chars = |s: &str| s.chars().count();
    let shared =
        p.shared_password.is_some() || p.server.iter().any(|s| s.shared_password.is_some());
    let date = p.checked.len() == 10
        && p.checked.char_indices().all(|(i, c)| {
            if i == 4 || i == 7 {
                c == '-'
            } else {
                c.is_ascii_digit()
            }
        });
    let problem = if p.server.is_empty() {
        "no servers"
    } else if chars(&p.description) > 60 {
        "the description is over 60 characters"
    } else if p.password_help.as_deref().is_some_and(|h| chars(h) > 100) {
        "the password help is over 100 characters"
    } else if (p.password == PasswordKind::User) == shared
        || (p.password != PasswordKind::User && p.shared_password.is_none())
    {
        "the shared password doesn't fit the password kind"
    } else if !(2..=9).contains(&p.prefix) {
        "the prefix must be 2 to 9"
    } else if !date || p.sources.is_empty() || !p.docs_url.starts_with("https://") {
        "the date, sources or docs link is missing"
    } else if p.recommend == Recommend::Spread && p.server.iter().any(|s| s.number.is_none()) {
        "every server needs a number to spread by"
    } else if p
        .recommended
        .as_deref()
        .is_some_and(|r| !p.server.iter().any(|s| s.address == r))
    {
        "the recommended address isn't one of its servers"
    } else if let Some(h) = hosts(p).find(|h| !crate::validate::is_host(h) || normalize(h) != *h) {
        return Err(format!("{h} isn't a lower-case host or address"));
    } else {
        return Ok(());
    };
    Err(problem.to_string())
}

/// Every address a preset lists: its servers', their aliases, `detect_hosts`.
fn hosts(p: &Preset) -> impl Iterator<Item = &str> {
    p.server
        .iter()
        .flat_map(|s| std::iter::once(&s.address).chain(&s.aliases))
        .chain(&p.detect_hosts)
        .map(String::as_str)
}

/// An address as presets compare it: trimmed, lower case, no trailing dot.
fn normalize(address: &str) -> String {
    address.trim().trim_end_matches('.').to_ascii_lowercase()
}

/// Whether `host` (normalized) belongs to `p`.
fn matches(p: &Preset, host: &str) -> bool {
    hosts(p).any(|h| h == host) || p.detect_suffix.iter().any(|s| host.ends_with(s.as_str()))
}

/// The preset a stored address belongs to, and its server if the address
/// is in the list (`None`: the network's domain, but not a listed server).
/// The port isn't compared: a different one is the user's own value.
#[must_use]
pub fn detect<'a>(
    presets: &'a [Preset],
    address: &str,
) -> Option<(&'a Preset, Option<&'a Server>)> {
    let host = normalize(address);
    let preset = presets.iter().find(|p| matches(p, &host))?;
    let server = preset
        .server
        .iter()
        .find(|s| s.address == host || s.aliases.contains(&host));
    Some((preset, server))
}

/// The country of a DMR ID, a repeater ID or a server number: its first
/// three digits in `RadioID`'s data (`crates/ferrospot-config/data/dmr-id-countries.txt`). `None`
/// for a number under four digits or a prefix with no clear country.
#[must_use]
pub fn country_of(id: u32) -> Option<&'static str> {
    if id < 1000 {
        return None;
    }
    let mut prefix = id;
    while prefix >= 1000 {
        prefix /= 10;
    }
    country_table()
        .iter()
        .find(|(p, _)| *p == prefix)
        .map(|(_, c)| *c)
}

/// The parsed prefix → country table, read once.
fn country_table() -> &'static [(u32, &'static str)] {
    static TABLE: OnceLock<Vec<(u32, &'static str)>> = OnceLock::new();
    TABLE.get_or_init(|| {
        COUNTRIES_TXT
            .lines()
            .filter(|l| !l.starts_with('#'))
            .filter_map(|l| l.split_once('\t'))
            .filter_map(|(p, c)| Some((p.parse().ok()?, c)))
            .collect()
    })
}

/// The server a new network of `preset` starts on for station `dmr_id`
/// (decided by the team on #636): a preset's only server; else the single
/// server in the station's country; for [`Recommend::Spread`] one of
/// several there, the DMR ID modulo their number (sorted by number);
/// else the address the network names. `None`: the user chooses.
#[must_use]
pub fn recommended_server(preset: &Preset, dmr_id: u32) -> Option<&Server> {
    if let [only] = preset.server.as_slice() {
        return Some(only);
    }
    // No clear country (no DMR ID yet, or a prefix the table doesn't
    // list): nothing is "in the country", so only the named address is left.
    let mut here: Vec<&Server> = match country_of(dmr_id) {
        Some(country) => preset
            .server
            .iter()
            .filter(|s| s.number.and_then(country_of) == Some(country))
            .collect(),
        None => Vec::new(),
    };
    here.sort_by_key(|s| s.number);
    match here.as_slice() {
        [one] => Some(one),
        [_, _, ..] if preset.recommend == Recommend::Spread => {
            usize::try_from(dmr_id).ok().map(|id| here[id % here.len()])
        }
        _ => preset
            .recommended
            .as_deref()
            .and_then(|r| preset.server.iter().find(|s| s.address == r)),
    }
}

#[cfg(test)]
mod tests;
