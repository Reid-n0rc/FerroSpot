//! Host-file entries of your own (#740): reflectors an operator adds to a
//! downloaded list, or corrects in it. They live in `[hostfiles.own]` of the
//! config, one line of the host file's own format per array element, so they
//! are backed up and exported with the rest and no update of
//! `/data/hostfiles` can erase them. Yours win over a downloaded entry of
//! the same name.
//!
//! M17 is the first list (`m17`, the lines of an `M17Hosts.txt`): the
//! entries are rendered as [`M17_OWN_HOSTS_FILE`] next to `m17-gateway.ini`
//! and given to m17-gateway as its `OverrideHostFile`, which it looks a name
//! up in before `HostFile`. m17-gateway takes a hostname as the address and
//! resolves it when it links, so nothing is resolved here.

use std::fmt::Write as _;
use std::net::IpAddr;

use crate::m17::{M17Reflector, parse_hosts};
use crate::model::Config;
use crate::validate::ValidationError;

/// Your own M17 reflectors, in the rendered directory.
pub const M17_OWN_HOSTS_FILE: &str = "M17Hosts-own.txt";

/// Most lines one list of your own takes (comments and blank lines count).
pub const MAX_LINES: usize = 200;

/// Longest line, in bytes.
const MAX_LINE_BYTES: usize = 200;

/// Most lines reported at once; the rest are counted.
const MAX_ERRORS: usize = 10;

/// What is wrong with one line of a list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LineError {
    /// The line's number, from 1.
    pub line: usize,
    pub message: String,
}

/// Why `s` can't be a reflector's address: it must be an IPv4 or IPv6
/// address, or a hostname (letters, digits and `-` in dot-separated labels).
fn check_address(s: &str) -> Result<(), &'static str> {
    if let Ok(ip) = s.parse::<IpAddr>() {
        return if ip.is_unspecified() {
            Err("the address can't be all zeros")
        } else {
            Ok(())
        };
    }
    let label = |l: &str| {
        (1..=63).contains(&l.len())
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !l.starts_with('-')
            && !l.ends_with('-')
    };
    if s.len() > 253 || !s.split('.').all(label) {
        return Err(
            "the address must be an IP address or a hostname, like 192.0.2.10 or m17.example.org",
        );
    }
    // A name ending in a number is a mistyped IPv4 address, not a hostname.
    if s.rsplit('.')
        .next()
        .is_some_and(|l| l.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err("the address isn't a valid IPv4 address");
    }
    Ok(())
}

/// Whether m17-gateway can link to a reflector called `name` on a module `A`
/// to `Z`: an upper-case letter and then 5 or 6 upper-case letters, digits
/// or `-` (`M17-ABC`, `URF987`).
///
/// m17-gateway looks the configured reflector up in the host files and then
/// checks the name with the module (`inet.ValidateReflector`, called in
/// upstream/m17/cmd/m17-gateway/gateway.go): together they must fit an M17
/// address of 9 characters and have its reflector shape, or it exits at
/// start. This is narrower than [`crate::m17::is_reflector_name`], which
/// reads a downloaded list; a callsign-shaped name, which upstream also
/// takes, is left out so the rule stays one sentence.
fn is_linkable_name(name: &str) -> bool {
    let rest = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-';
    let name = name.as_bytes();
    (6..=7).contains(&name.len())
        && name[0].is_ascii_uppercase()
        && name[1..].iter().all(|&b| rest(b))
}

/// One line of an M17 list: `NAME ADDRESS PORT`, then nothing or a `#`
/// comment. `Ok(None)` for a blank line or a comment.
fn m17_line(line: &str) -> Result<Option<M17Reflector>, String> {
    if line.len() > MAX_LINE_BYTES || line.chars().any(|c| c.is_control() && c != '\t') {
        return Err(format!(
            "must be one line of at most {MAX_LINE_BYTES} characters"
        ));
    }
    let mut parts = line.split_whitespace();
    let Some(name) = parts.next().filter(|n| !n.starts_with('#')) else {
        return Ok(None);
    };
    let (Some(address), Some(port)) = (parts.next(), parts.next()) else {
        return Err(
            "needs a name, an address and a port, like M17-ABC 192.0.2.10 17000".to_owned(),
        );
    };
    if parts.next().is_some_and(|rest| !rest.starts_with('#')) {
        return Err("has text after the port; a comment starts with #".to_owned());
    }
    if !is_linkable_name(name) {
        return Err(format!(
            "the name {name} must be an upper-case letter and then 5 or 6 upper-case letters, \
             digits or -, like M17-ABC"
        ));
    }
    check_address(address).map_err(str::to_owned)?;
    let port = port
        .parse::<u16>()
        .ok()
        .filter(|p| *p != 0)
        .ok_or_else(|| format!("the port {port} must be a number from 1 to 65535"))?;
    Ok(Some(M17Reflector {
        name: name.to_owned(),
        address: address.to_owned(),
        port,
    }))
}

/// Your own M17 reflectors, from the lines of `[hostfiles.own] m17`, or what
/// is wrong with each bad line. A name may be listed once.
pub fn parse_m17(lines: &[String]) -> Result<Vec<M17Reflector>, Vec<LineError>> {
    if lines.len() > MAX_LINES {
        return Err(vec![LineError {
            line: MAX_LINES + 1,
            message: format!("the list takes at most {MAX_LINES} lines"),
        }]);
    }
    let mut out: Vec<(usize, M17Reflector)> = Vec::new();
    let mut errors = Vec::new();
    for (i, text) in lines.iter().enumerate() {
        let line = i + 1;
        match m17_line(text) {
            Ok(None) => {}
            Ok(Some(r)) => match out.iter().find(|(_, o)| o.name == r.name) {
                Some((first, _)) => errors.push(LineError {
                    line,
                    message: format!("{} is already on line {first}", r.name),
                }),
                None => out.push((line, r)),
            },
            Err(message) => errors.push(LineError { line, message }),
        }
    }
    if errors.is_empty() {
        Ok(out.into_iter().map(|(_, r)| r).collect())
    } else {
        Err(errors)
    }
}

/// The checks on `[hostfiles.own]`, each bad line as `line N: why`.
pub(crate) fn validate(config: &Config, errors: &mut Vec<ValidationError>) {
    const PATH: &str = "hostfiles.own.m17";
    let Err(bad) = parse_m17(&config.hostfiles.own.m17) else {
        return;
    };
    for e in bad.iter().take(MAX_ERRORS) {
        errors.push(ValidationError::new(
            PATH,
            format!("line {}: {}", e.line, e.message),
        ));
    }
    if let Some(more) = bad.len().checked_sub(MAX_ERRORS).filter(|m| *m > 0) {
        errors.push(ValidationError::new(
            PATH,
            format!("{more} more lines have errors"),
        ));
    }
}

/// [`M17_OWN_HOSTS_FILE`]'s contents, or `None` when the config doesn't run
/// M17 or lists no reflector of its own. The config must already be
/// validated. Written from the parsed entries, never from the lines as typed.
#[must_use]
pub fn m17_own_hosts_file(config: &Config) -> Option<String> {
    if !crate::m17::enabled(config) {
        return None;
    }
    let own = parse_m17(&config.hostfiles.own.m17).unwrap_or_default();
    if own.is_empty() {
        return None;
    }
    let mut out = String::from(
        "# Your own M17 reflectors, from [hostfiles.own] m17 in the config.\n\
         # m17-gateway reads this before M17Hosts.txt, so these win.\n",
    );
    for r in &own {
        let _ = writeln!(out, "{} {} {}", r.name, r.address, r.port);
    }
    Some(out)
}

/// The M17 reflectors m17-gateway can link to: yours, then those of the
/// downloaded `M17Hosts.txt` (`downloaded`) under any other name. `None`
/// when there is no downloaded list and none of your own.
#[must_use]
pub fn m17_hosts(own: &[String], downloaded: Option<&str>) -> Option<Vec<M17Reflector>> {
    let mut list = parse_m17(own).unwrap_or_default();
    if downloaded.is_none() && list.is_empty() {
        return None;
    }
    let mine = list.len();
    for r in parse_hosts(downloaded.unwrap_or_default()) {
        if !list[..mine].iter().any(|o| o.name == r.name) {
            list.push(r);
        }
    }
    Some(list)
}

#[cfg(test)]
mod tests;
