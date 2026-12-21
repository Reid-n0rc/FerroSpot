//! `[web.map]`: the Map card and `/map` page (#176, decision 95).
//!
//! The browser fetches map tiles straight from the tile server named here
//! (no vendor proxy): OpenStreetMap's standard tiles by default, with their
//! attribution. Pins come only from positions the stations sent.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::ValidationError;
use crate::source_url::HttpUrl;

/// OpenStreetMap's standard tile layer (its tile usage policy applies).
pub const DEFAULT_TILE_URL: &str = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/// The attribution OpenStreetMap's tiles need.
pub const DEFAULT_ATTRIBUTION: &str = "© OpenStreetMap contributors";
/// Hours of positions the map shows by default.
pub const DEFAULT_WINDOW_H: u16 = 24;
/// Longest window: a week.
pub const MAX_WINDOW_H: u16 = 7 * 24;
/// Longest attribution, in characters.
const MAX_ATTRIBUTION_CHARS: usize = 256;

/// The map of stations that sent a position (`[web.map]`, #176). On by
/// default; every key may be left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebMap {
    /// Show the Map card and page, and keep the positions stations send.
    /// On by default; off hides the map and keeps no positions.
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// The tile server's URL template: `https://`, with `{z}`, `{x}` and
    /// `{y}` in its path. The browser fetches tiles from it directly.
    /// OpenStreetMap's standard tiles by default; follow your tile server's
    /// usage policy. Anyone who can see the dashboard can read this URL.
    #[serde(default = "default_tile_url")]
    pub tile_url: String,
    /// The credit the tile server asks for, shown on the map. Plain text, at
    /// most 256 characters.
    #[serde(default = "default_attribution")]
    pub attribution: String,
    /// Hours of positions the map shows, 1 to 168 (a week). 24 by default.
    #[serde(default = "default_window_h")]
    pub window_h: u16,
}

const fn default_true() -> bool {
    true
}

fn default_tile_url() -> String {
    DEFAULT_TILE_URL.into()
}

fn default_attribution() -> String {
    DEFAULT_ATTRIBUTION.into()
}

const fn default_window_h() -> u16 {
    DEFAULT_WINDOW_H
}

impl Default for WebMap {
    fn default() -> Self {
        Self {
            enabled: true,
            tile_url: default_tile_url(),
            attribution: default_attribution(),
            window_h: DEFAULT_WINDOW_H,
        }
    }
}

/// Why `url` can't be a tile URL template, as a sentence that never quotes
/// it.
fn tile_url_error(url: &str) -> Option<&'static str> {
    let parsed = match HttpUrl::parse(url) {
        Ok(parsed) => parsed,
        Err(why) => return Some(why),
    };
    if !parsed.tls {
        return Some("must start with https://");
    }
    if parsed.host.contains(['{', '}']) {
        return Some("must name the tile server's host without placeholders");
    }
    // Quotes and backslashes could break out of an attribute or a CSP source.
    if url.contains(['"', '\'', '\\', '#']) {
        return Some("must not contain quotes, backslashes or #");
    }
    if !["{z}", "{x}", "{y}"]
        .iter()
        .all(|p| parsed.path.contains(p))
    {
        return Some("must contain {z}, {x} and {y} in its path");
    }
    None
}

impl WebMap {
    /// Where the browser fetches tiles from, `https://<host>[:<port>]`, for
    /// the CSP's `img-src` (decision 95); `None` while the map is off or the
    /// URL isn't a valid tile URL.
    #[must_use]
    pub fn tile_origin(&self) -> Option<String> {
        if !self.enabled || tile_url_error(&self.tile_url).is_some() {
            return None;
        }
        let url = HttpUrl::parse(&self.tile_url).ok()?;
        Some(format!(
            "https://{}",
            url.host_header().to_ascii_lowercase()
        ))
    }
}

/// Validate `[web.map]`. Paths start with `web.map`.
pub(crate) fn validate(map: &WebMap, errors: &mut Vec<ValidationError>) {
    if let Some(why) = tile_url_error(&map.tile_url) {
        errors.push(ValidationError::new("web.map.tile_url", why));
    }
    let a = &map.attribution;
    if a.trim().is_empty()
        || a.chars().count() > MAX_ATTRIBUTION_CHARS
        || a.chars().any(|c| c.is_control() || c == '<' || c == '>')
    {
        errors.push(ValidationError::new(
            "web.map.attribution",
            "must be plain text of 1 to 256 characters, without control characters, < or >",
        ));
    }
    if !(1..=MAX_WINDOW_H).contains(&map.window_h) {
        errors.push(ValidationError::new(
            "web.map.window_h",
            "must be between 1 and 168 hours",
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(map: &WebMap) -> Vec<String> {
        let mut errors = Vec::new();
        validate(map, &mut errors);
        errors.into_iter().map(|e| e.path).collect()
    }

    #[test]
    fn the_defaults_are_openstreetmap_and_valid() {
        let map: WebMap = toml::from_str("").expect("an empty [web.map] parses");
        assert_eq!(map, WebMap::default());
        assert!(map.enabled);
        assert_eq!(map.tile_url, DEFAULT_TILE_URL);
        assert_eq!(map.window_h, 24);
        assert_eq!(paths(&map), [] as [String; 0]);
    }

    #[test]
    fn tile_urls_must_be_https_templates() {
        for good in [
            "https://tile.example.org/{z}/{x}/{y}.png",
            "https://tiles.example.org:8443/osm/{z}/{x}/{y}@2x.png?key=abc",
        ] {
            assert_eq!(tile_url_error(good), None, "{good}");
        }
        for (bad, why) in [
            ("http://tile.example.org/{z}/{x}/{y}.png", "https://"),
            ("ftp://tile.example.org/{z}/{x}/{y}", "https://"),
            ("https://{s}.tile.example.org/{z}/{x}/{y}.png", "host"),
            // The origin goes into the CSP (decision 95): `HttpUrl` allows
            // only letters, digits, `.`, `-`, `_` and `:` in a host.
            ("https://tile;script-src/{z}/{x}/{y}.png", "host name"),
            ("https://tile.example.org/{z}/{x}.png", "{z}, {x} and {y}"),
            ("https://tile.example.org/{z}/{x}/{y}.png\n", "control"),
            ("https://tile.example.org/{z}/{x}/{y}.png'", "quotes"),
            ("https://tile.example.org/{z}/{x}/{y}.png#a", "#"),
            ("https://user:pw@tile.example.org/{z}/{x}/{y}", "user name"),
        ] {
            let got = tile_url_error(bad).expect("a bad tile URL is refused");
            assert!(got.contains(why), "{bad}: {got}");
        }
    }

    #[test]
    fn the_tile_origin_is_scheme_host_and_port() {
        let origin = |url: &str, enabled| {
            WebMap {
                enabled,
                tile_url: url.into(),
                ..WebMap::default()
            }
            .tile_origin()
        };
        assert_eq!(
            WebMap::default().tile_origin().as_deref(),
            Some("https://tile.openstreetmap.org")
        );
        assert_eq!(
            origin(
                "https://Tiles.Example.org:8443/osm/{z}/{x}/{y}.png?k=1",
                true
            )
            .as_deref(),
            Some("https://tiles.example.org:8443")
        );
        assert_eq!(
            origin("https://[2001:db8::1]/{z}/{x}/{y}.png", true).as_deref(),
            Some("https://[2001:db8::1]")
        );
        // Off, or not a valid tile URL: no origin at all.
        assert_eq!(origin(DEFAULT_TILE_URL, false), None);
        assert_eq!(origin("https://a;b/{z}/{x}/{y}", true), None);
        assert_eq!(origin("http://tile.example.org/{z}/{x}/{y}", true), None);
    }

    #[test]
    fn attribution_and_window_are_checked() {
        let mut map = WebMap {
            attribution: " ".into(),
            window_h: 0,
            tile_url: "https://x/".into(),
            ..WebMap::default()
        };
        assert_eq!(
            paths(&map),
            [
                "web.map.tile_url",
                "web.map.attribution",
                "web.map.window_h"
            ]
        );
        map.attribution = "<b>Tiles</b>".into();
        map.window_h = MAX_WINDOW_H + 1;
        map.tile_url = DEFAULT_TILE_URL.into();
        assert_eq!(paths(&map), ["web.map.attribution", "web.map.window_h"]);
        map.attribution = "x".repeat(257);
        map.window_h = MAX_WINDOW_H;
        assert_eq!(paths(&map), ["web.map.attribution"]);
    }
}
