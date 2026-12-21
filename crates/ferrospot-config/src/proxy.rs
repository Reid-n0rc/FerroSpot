//! Reverse-proxy settings (`[web] trusted_proxies`, `forwarded_headers`,
//! `public_url`, `base_path`; #205, decisions 68 and 81): parsed and checked
//! here, by the config validation and for the `FSP_TRUSTED_PROXIES` /
//! `FSP_PUBLIC_URL` / `FSP_BASE_PATH` overrides alike, so both accept the
//! same values. None of them is rendered into an INI file.

use std::net::IpAddr;

use crate::cidr::Cidr;
use crate::model::Web;
use crate::source_url::HttpUrl;
use crate::validate::ValidationError;

/// Most `trusted_proxies` entries.
pub const MAX_TRUSTED_PROXIES: usize = 32;

/// Longest base path, in bytes (all ASCII), after normalising.
pub const MAX_BASE_PATH: usize = 64;

/// Whether `path` (empty, or `/a/b` without a trailing slash) is made of
/// single-slash-separated segments of letters, digits and `- . _ ~`, none
/// of them `.` or `..`: nothing a browser or proxy would rewrite, no
/// percent-encoding, nothing to escape in HTML.
fn path_segments_ok(path: &str) -> bool {
    path.is_empty()
        || path.strip_prefix('/').is_some_and(|rest| {
            rest.split('/').all(|seg| {
                !seg.is_empty()
                    && seg != "."
                    && seg != ".."
                    && seg.bytes().all(|b| {
                        b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~')
                    })
            })
        })
}

/// A base path (`[web] base_path`, `FSP_BASE_PATH`, `X-Forwarded-Prefix`),
/// normalised: a leading `/`, no trailing `/`, and the root (`/` or empty)
/// as `""`. The error is a sentence that never quotes the value.
pub fn parse_base_path(text: &str) -> Result<String, &'static str> {
    let text = text.trim();
    if !text.is_ascii() {
        return Err("must be plain ASCII: letters, digits, - . _ ~ and /");
    }
    if text.bytes().any(|b| b.is_ascii_control() || b == b' ') {
        return Err("must not have spaces or control characters");
    }
    if text.contains(['?', '#']) {
        return Err("must not have a query (?) or fragment (#)");
    }
    if text.contains('%') {
        return Err("must not be percent-encoded (%)");
    }
    if text.contains("//") {
        return Err("must not have empty parts (//)");
    }
    let path = text.trim_end_matches('/');
    let path = if path.is_empty() || path.starts_with('/') {
        path.to_owned()
    } else {
        format!("/{path}")
    };
    if path.len() > MAX_BASE_PATH {
        return Err("must be at most 64 characters");
    }
    if !path_segments_ok(&path) {
        return Err("must be letters, digits, - . _ ~ between single slashes, \
                    with no . or .. parts");
    }
    Ok(path)
}

/// One `trusted_proxies` entry: an address or a range, never every address.
pub fn parse_trusted_proxy(text: &str) -> Result<Cidr, String> {
    let cidr = Cidr::parse(text.trim())?;
    if cidr.prefix() == 0 {
        return Err(
            "must not be every address (/0): name your proxy's own address or \
                    network, such as 172.16.0.0/12"
                .to_owned(),
        );
    }
    Ok(cidr)
}

/// `FSP_TRUSTED_PROXIES`: comma-separated entries (empty ones are skipped).
/// The error names the first bad entry's position, never its text.
pub fn parse_trusted_proxy_list(text: &str) -> Result<Vec<Cidr>, String> {
    let entries: Vec<&str> = text
        .split(',')
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .collect();
    if entries.len() > MAX_TRUSTED_PROXIES {
        return Err(format!("must have at most {MAX_TRUSTED_PROXIES} entries"));
    }
    entries
        .iter()
        .enumerate()
        .map(|(i, e)| parse_trusted_proxy(e).map_err(|why| format!("entry {}: {why}", i + 1)))
        .collect()
}

/// A parsed `public_url`: where browsers reach this hotspot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicUrl {
    pub https: bool,
    /// Lowercase host name, or an IP address (IPv6 in brackets), as the
    /// `Host` check writes hosts.
    pub host: String,
    /// The port, the scheme's default when the URL names none.
    pub port: u16,
    /// The path without a trailing slash: empty, or such as `/ferrospot`.
    /// The browser's base path behind a trusted proxy, and the path the
    /// app is served under when `base_path` is unset (#205 part B).
    pub path: String,
}

impl PublicUrl {
    /// Parse `text`. The error is a sentence that never quotes the URL.
    pub fn parse(text: &str) -> Result<Self, &'static str> {
        let text = text.trim();
        if text.contains(['?', '#']) {
            return Err("must not have a query (?) or fragment (#)");
        }
        let url = HttpUrl::parse(text)?;
        let host = match url.host.parse::<IpAddr>() {
            Ok(IpAddr::V6(v6)) => format!("[{v6}]"),
            Ok(IpAddr::V4(v4)) => v4.to_string(),
            Err(_) if crate::validate::is_host(&url.host) => {
                url.host.trim_end_matches('.').to_ascii_lowercase()
            }
            Err(_) => return Err("has an invalid host name"),
        };
        let path = url.path.trim_end_matches('/');
        if !path_segments_ok(path) {
            return Err(
                "has an invalid path: use letters, digits, - . _ ~ between single \
                        slashes, no . or .. parts",
            );
        }
        Ok(Self {
            https: url.tls,
            host,
            port: url.port,
            path: path.to_owned(),
        })
    }

    /// `https://host[:port]`, the browser's `Origin` for pages under it.
    #[must_use]
    pub fn origin(&self) -> String {
        let scheme = if self.https { "https" } else { "http" };
        format!("{scheme}://{}", self.authority())
    }

    /// `host[:port]` as a browser's `Host` header names it.
    #[must_use]
    pub fn authority(&self) -> String {
        if self.port == self.default_port() {
            self.host.clone()
        } else {
            format!("{}:{}", self.host, self.port)
        }
    }

    const fn default_port(&self) -> u16 {
        if self.https { 443 } else { 80 }
    }
}

/// Validate the reverse-proxy keys of `[web]`. Paths start with `web.`.
#[must_use]
pub fn validate_web(web: &Web) -> Vec<ValidationError> {
    let mut errors = Vec::new();
    if web.trusted_proxies.len() > MAX_TRUSTED_PROXIES {
        errors.push(ValidationError::new(
            "web.trusted_proxies",
            format!("must have at most {MAX_TRUSTED_PROXIES} entries"),
        ));
    }
    for (i, entry) in web
        .trusted_proxies
        .iter()
        .take(MAX_TRUSTED_PROXIES)
        .enumerate()
    {
        if let Err(why) = parse_trusted_proxy(entry) {
            errors.push(ValidationError::new(
                &format!("web.trusted_proxies[{i}]"),
                why,
            ));
        }
    }
    if let Some(url) = &web.public_url
        && let Err(why) = PublicUrl::parse(url)
    {
        errors.push(ValidationError::new("web.public_url", why));
    }
    if let Some(text) = &web.base_path {
        match parse_base_path(text) {
            Err(why) => errors.push(ValidationError::new("web.base_path", why)),
            Ok(base) => {
                let url_path = web
                    .public_url
                    .as_deref()
                    .and_then(|u| PublicUrl::parse(u).ok())
                    .map_or_else(String::new, |u| u.path);
                // The root is allowed with any public_url path: a proxy that
                // strips the path. Otherwise the two must name one path.
                if !base.is_empty() && !url_path.is_empty() && base != url_path {
                    errors.push(ValidationError::new(
                        "web.base_path",
                        "must be the same as public_url's path, or / when the proxy \
                         strips that path",
                    ));
                }
            }
        }
    }
    errors
}

#[cfg(test)]
mod tests;
