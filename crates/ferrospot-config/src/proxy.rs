//! Reverse-proxy settings (`[web] trusted_proxies`, `forwarded_headers`,
//! `public_url`; #205, decision 68): parsed and checked here, by the config
//! validation and for the `FSP_TRUSTED_PROXIES` / `FSP_PUBLIC_URL`
//! overrides alike, so both accept the same values. None of them is
//! rendered into an INI file.

use std::net::IpAddr;

use crate::cidr::Cidr;
use crate::model::Web;
use crate::source_url::HttpUrl;
use crate::validate::ValidationError;

/// Most `trusted_proxies` entries.
pub const MAX_TRUSTED_PROXIES: usize = 32;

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
    /// Kept for serving under a sub-path, which isn't done yet (#205).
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
        let path_ok = path.is_empty()
            || path[1..].split('/').all(|seg| {
                !seg.is_empty()
                    && seg != "."
                    && seg != ".."
                    && seg.bytes().all(|b| {
                        b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~')
                    })
            });
        if !path_ok {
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
    errors
}

#[cfg(test)]
mod tests;
