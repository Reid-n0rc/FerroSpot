//! The Content-Security-Policy (decision 17) with the map's tile server
//! (decision 95, #176): while `[web.map]` is on, `img-src` also allows the
//! origin of its `tile_url`, and nothing else changes. Scripts, styles and
//! `connect-src` stay `'self'`: the map library is served from the image.

use std::sync::RwLock;

use axum::http::HeaderValue;
use ferrospot_config::map::WebMap;

use super::CSP_HEADER_VALUE;
use crate::apply::Paths;

/// The policy for `map`: [`CSP_HEADER_VALUE`] with the tile server's origin
/// in `img-src` while the map is on. Without a map (no config, or one that
/// doesn't load) it is the policy unchanged.
pub(crate) fn policy(map: Option<&WebMap>) -> String {
    match map.and_then(WebMap::tile_origin) {
        Some(origin) => CSP_HEADER_VALUE.replacen(
            "img-src 'self' data:",
            &format!("img-src 'self' data: {origin}"),
            1,
        ),
        None => CSP_HEADER_VALUE.to_owned(),
    }
}

/// `[web.map]` of the config on disk; `None` without a file or with one
/// that doesn't load (fails closed: no tile server).
pub(crate) fn map_settings(paths: &Paths) -> Option<WebMap> {
    let text = std::fs::read_to_string(&paths.config).ok()?;
    Some(ferrospot_config::load_toml(&text).ok()?.web.map)
}

/// The policy every response carries, set at start and after each apply.
#[derive(Debug)]
pub struct Csp(RwLock<HeaderValue>);

impl Csp {
    pub(crate) fn new(map: Option<&WebMap>) -> Self {
        let csp = Self(RwLock::new(HeaderValue::from_static(CSP_HEADER_VALUE)));
        csp.set(map);
        csp
    }

    pub(crate) fn set(&self, map: Option<&WebMap>) {
        // The origin is a checked host and port (`HttpUrl`), so the value is
        // always a valid header; the plain policy stays if it ever weren't.
        let plain = HeaderValue::from_static(CSP_HEADER_VALUE);
        let value = HeaderValue::from_str(&policy(map)).unwrap_or(plain);
        *self
            .0
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = value;
    }

    pub(crate) fn get(&self) -> HeaderValue {
        self.0
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn img_src(policy: &str) -> &str {
        policy
            .split("; ")
            .find(|d| d.starts_with("img-src "))
            .expect("an img-src directive")
    }

    #[test]
    fn the_default_map_adds_openstreetmap_to_img_src_only() {
        let p = policy(Some(&WebMap::default()));
        assert_eq!(
            img_src(&p),
            "img-src 'self' data: https://tile.openstreetmap.org"
        );
        // Every other directive is the one without a map.
        assert_eq!(
            p.replace(" https://tile.openstreetmap.org", ""),
            CSP_HEADER_VALUE
        );
    }

    #[test]
    fn a_custom_tile_server_adds_its_origin_with_the_port() {
        let map = WebMap {
            tile_url: "https://Tiles.Example.net:8443/osm/{z}/{x}/{y}.png?key=abc".into(),
            ..WebMap::default()
        };
        assert_eq!(
            img_src(&policy(Some(&map))),
            "img-src 'self' data: https://tiles.example.net:8443"
        );
    }

    #[test]
    fn no_map_no_extra_origin() {
        let off = WebMap {
            enabled: false,
            ..WebMap::default()
        };
        assert_eq!(policy(Some(&off)), CSP_HEADER_VALUE);
        assert_eq!(policy(None), CSP_HEADER_VALUE);
        // A tile URL the config check refuses adds nothing either.
        let bad = WebMap {
            tile_url: "https://a;b/{z}/{x}/{y}".into(),
            ..WebMap::default()
        };
        assert_eq!(policy(Some(&bad)), CSP_HEADER_VALUE);
    }

    #[test]
    fn the_policy_follows_each_apply() {
        let csp = Csp::new(None);
        assert_eq!(csp.get(), CSP_HEADER_VALUE);
        csp.set(Some(&WebMap::default()));
        assert!(
            csp.get()
                .to_str()
                .unwrap()
                .contains("https://tile.openstreetmap.org")
        );
        csp.set(None);
        assert_eq!(csp.get(), CSP_HEADER_VALUE);
    }
}
