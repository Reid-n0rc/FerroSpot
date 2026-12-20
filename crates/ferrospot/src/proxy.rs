//! Reverse proxies (#205 part A, decision 68): who the client is, whether
//! the browser used HTTPS and which name it asked for, when a trusted proxy
//! sits in front.
//!
//! **Trust model.** Forwarded headers are believed only from a request
//! whose socket peer is in `[web] trusted_proxies` (`FSP_TRUSTED_PROXIES`
//! wins). The list is empty by default, so out of the box every forwarded
//! header is ignored from everyone and the server behaves as it did before
//! #205: client = socket peer, HTTPS = came over FerroSpot's own TLS
//! ([`ViaTls`]), host = `Host`.
//!
//! **From a trusted proxy:**
//! - *Which headers* (`forwarded_headers`): `x-forwarded` (the default)
//!   reads `X-Forwarded-For` / `-Proto` / `-Host`, what Caddy, nginx and
//!   Traefik send; `forwarded` reads RFC 7239 `Forwarded`; `both` needs the
//!   two families to agree hop by hop (and on scheme and host). The family
//!   is never chosen by which headers a request happens to carry, so a
//!   client can't pick the one its proxy doesn't overwrite.
//! - *Client:* the `for` hops are walked from the right (nearest first),
//!   skipping trusted proxies; the first untrusted hop is the client. If
//!   every hop is trusted, the leftmost is. Entries left of the client are
//!   whatever the client sent and are never read. A hop that isn't an
//!   address (`unknown`, an obfuscated `_name`, junk, a malformed element,
//!   non-ASCII bytes), a missing header or more than [`MAX_HOPS`] hops make
//!   the client **unknown** (`None`): it matches no address allowlist and
//!   all unknown clients share one sign-in limit. A parse failure never
//!   makes the proxy's own address the client.
//! - *Scheme and host:* `[web] public_url` when set (forwarded scheme and
//!   host are then not read at all); otherwise the rightmost
//!   `X-Forwarded-Proto` / `-Host` value or the nearest `Forwarded`
//!   element's `proto=` / `host=`. Without one, HTTPS is [`ViaTls`] and the
//!   host is `Host`. The proxy must overwrite these headers, not append.
//!
//! **Base path** (#205 part B, decision 73). Two prefixes per request:
//! - the *mount*, the path requests arrive under: `[web] base_path`
//!   (`FSP_BASE_PATH` wins), else `public_url`'s path, else none. [`mount`]
//!   strips it before anything else looks at the path, so every route,
//!   check and log sees the same path as without a prefix; a request
//!   outside it is `404`, except `/api/v1/health` (container health checks
//!   and `--wait-idle` call the root), and the mount itself without its
//!   trailing slash is redirected (`307`, so no cache keeps an answer that
//!   depends on the request's prefix) to it with one.
//! - the *base*, the path the browser sees the app under: for a trusted
//!   proxy's request `public_url`'s path when it is set, otherwise its
//!   `X-Forwarded-Prefix` (only with the `x-forwarded` or `both` family,
//!   validated like `base_path`, ignored when malformed) in front of the
//!   mount; for everyone else the mount. The session cookie's `Path`, the
//!   redirects and the base the web app is told (`index.html`) use it.
//!
//! Header parsing is bounded for the Pi: both families are read lazily from
//! the right, at most [`MAX_HOPS`] hops and [`MAX_FORWARDED_BYTES`] of
//! `Forwarded`; beyond that the client is unknown.
//!
//! [`layer`] resolves every request once, early, into a [`Resolved`]
//! extension; the `Host` check, the origin guard, the session cookie, the
//! sign-in rate limits and the `/metrics` address allowlist all read it.
//! [`ViaTls`] keeps its meaning: only FerroSpot's own HTTPS listener sets it.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, LazyLock, RwLock};

use axum::Router;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{Extensions, HeaderMap, HeaderName, HeaderValue, StatusCode, Uri, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use ferrospot_config::cidr::Cidr;
use ferrospot_config::model::{ForwardedHeaders, Web};
use ferrospot_config::proxy::{
    MAX_TRUSTED_PROXIES, PublicUrl, parse_base_path, parse_trusted_proxy, parse_trusted_proxy_list,
};

use crate::host::{Allowlist, ViaTls};

/// Most forwarded hops (or `Forwarded` elements) looked at per request.
pub const MAX_HOPS: usize = 32;
/// Most bytes of `Forwarded` headers parsed per request.
pub const MAX_FORWARDED_BYTES: usize = 8 * 1024;

const X_FORWARDED_FOR: HeaderName = HeaderName::from_static("x-forwarded-for");
const X_FORWARDED_PROTO: HeaderName = HeaderName::from_static("x-forwarded-proto");
const X_FORWARDED_HOST: HeaderName = HeaderName::from_static("x-forwarded-host");
const X_FORWARDED_PREFIX: HeaderName = HeaderName::from_static("x-forwarded-prefix");

/// `FSP_TRUSTED_PROXIES`, `FSP_PUBLIC_URL` and `FSP_BASE_PATH` (unset or
/// blank: use the config file).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Env {
    trusted_proxies: Option<String>,
    public_url: Option<String>,
    base_path: Option<String>,
}

impl Env {
    /// Read the process environment.
    #[must_use]
    pub fn from_process() -> Self {
        Self::from_lookup(|k| std::env::var(k).ok())
    }

    /// Read through `lookup` (tests pass a map).
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Self {
        let get = |k: &str| {
            lookup(k)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        Self {
            trusted_proxies: get("FSP_TRUSTED_PROXIES"),
            public_url: get("FSP_PUBLIC_URL"),
            base_path: get("FSP_BASE_PATH"),
        }
    }
}

/// The reverse-proxy settings in effect.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Trust {
    pub proxies: Vec<Cidr>,
    pub headers: ForwardedHeaders,
    pub public_url: Option<PublicUrl>,
    /// `base_path`, normalised (`""` is the root); `None` when unset.
    pub base_path: Option<String>,
}

impl Trust {
    /// `web` with the environment's overrides. A bad environment value
    /// fails closed (no proxy trusted, no public URL) and is reported in the
    /// second item; the config file's values were validated on apply.
    #[must_use]
    pub fn effective(web: &Web, env: &Env) -> (Self, Vec<String>) {
        let mut errors = Vec::new();
        let proxies = match &env.trusted_proxies {
            Some(text) => parse_trusted_proxy_list(text).unwrap_or_else(|why| {
                errors.push(format!(
                    "FSP_TRUSTED_PROXIES {why}; no proxy is trusted until it is fixed"
                ));
                Vec::new()
            }),
            // The config was validated on apply, but a file edited by hand
            // can hold more: never more than the environment may give.
            None => web
                .trusted_proxies
                .iter()
                .take(MAX_TRUSTED_PROXIES)
                .filter_map(|p| parse_trusted_proxy(p).ok())
                .collect(),
        };
        let public_url = match &env.public_url {
            Some(text) => PublicUrl::parse(text)
                .map_err(|why| {
                    errors.push(format!("FSP_PUBLIC_URL {why}; it is ignored until fixed"));
                })
                .ok(),
            None => web
                .public_url
                .as_deref()
                .and_then(|u| PublicUrl::parse(u).ok()),
        };
        let base_path = match &env.base_path {
            Some(text) => parse_base_path(text)
                .map_err(|why| {
                    errors.push(format!("FSP_BASE_PATH {why}; it is ignored until fixed"));
                })
                .ok(),
            None => web
                .base_path
                .as_deref()
                .and_then(|b| parse_base_path(b).ok()),
        };
        // The file's pair was checked on apply; an environment value can't
        // be, so say so here.
        if let (Some(base), Some(url)) = (&base_path, &public_url)
            && !base.is_empty()
            && !url.path.is_empty()
            && *base != url.path
        {
            errors.push(
                "the base path and public_url's path differ; browsers behind the proxy \
                 use public_url's path, so set both to the same path (or the base path to \
                 / when the proxy strips it)"
                    .to_owned(),
            );
        }
        (
            Self {
                proxies,
                headers: web.forwarded_headers,
                public_url,
                base_path,
            },
            errors,
        )
    }

    /// The path requests arrive under: `base_path`, else `public_url`'s
    /// path, else the root (`""`).
    #[must_use]
    pub fn mount(&self) -> &str {
        self.base_path
            .as_deref()
            .or_else(|| self.public_url.as_ref().map(|u| u.path.as_str()))
            .unwrap_or_default()
    }

    /// Whether `ip` is a trusted proxy.
    #[must_use]
    pub fn trusts(&self, ip: IpAddr) -> bool {
        self.proxies.iter().any(|c| c.contains(ip))
    }
}

/// The settings, updated after every apply. Cheap to read per request.
#[derive(Debug)]
pub struct Settings {
    env: Env,
    current: RwLock<Option<Arc<Trust>>>,
}

impl Settings {
    #[must_use]
    pub const fn new(env: Env) -> Self {
        Self {
            env,
            current: RwLock::new(None),
        }
    }

    /// Use `web` (with the environment's overrides) from now on, and log
    /// the trust in effect when it changes: counts and ranges, never more.
    pub fn set(&self, web: &Web) {
        let (trust, errors) = Trust::effective(web, &self.env);
        let mut current = self
            .current
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if current.as_deref() == Some(&trust) {
            return;
        }
        for e in &errors {
            tracing::error!("{e}");
        }
        log_trust(&trust, &self.env);
        *current = Some(Arc::new(trust));
    }

    /// The trust in effect (none before the first [`Settings::set`]).
    #[must_use]
    pub fn current(&self) -> Arc<Trust> {
        self.current
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
            .unwrap_or_else(|| Arc::clone(&NO_TRUST))
    }
}

fn log_trust(trust: &Trust, env: &Env) {
    tracing::info!("{}", trust_summary(trust, env));
}

/// The startup line about proxy trust: counts, ranges and the public
/// origin, never more.
fn trust_summary(trust: &Trust, env: &Env) -> String {
    let public_url = trust.public_url.as_ref().map_or_else(
        || "none".to_owned(),
        |u| format!("{}{}", u.origin(), u.path),
    );
    let base = match trust.mount() {
        "" => "/",
        path => path,
    };
    if trust.proxies.is_empty() {
        return format!(
            "reverse proxy: no trusted proxies, forwarded headers are ignored \
             (public_url {public_url}, base path {base})"
        );
    }
    let ranges: Vec<String> = trust.proxies.iter().map(ToString::to_string).collect();
    format!(
        "reverse proxy: forwarded headers are read from trusted proxies only: \
         {} trusted ({}{}), forwarded_headers {}, public_url {public_url}, base path {base}",
        ranges.len(),
        ranges.join(", "),
        if env.trusted_proxies.is_some() {
            ", from FSP_TRUSTED_PROXIES"
        } else {
            ""
        },
        trust.headers.as_str(),
    )
}

static NO_TRUST: LazyLock<Arc<Trust>> = LazyLock::new(Arc::default);

/// What one request resolved to. Set by [`layer`]; read it with
/// [`Resolved::of`].
#[derive(Debug, Clone)]
pub struct Resolved {
    /// The client's address: the socket peer, or from a trusted proxy the
    /// first untrusted forwarded hop. `None` is unknown: no socket peer
    /// (tests), or a trusted proxy's headers that don't name a client.
    pub client: Option<IpAddr>,
    /// Whether the browser used HTTPS, as a trusted proxy said.
    pub forwarded_https: Option<bool>,
    /// The host the browser asked for (`host[:port]`), as a trusted proxy
    /// said, already checked to be a well-formed host.
    pub forwarded_host: Option<String>,
    /// Came over FerroSpot's own TLS ([`ViaTls`]).
    pub via_tls: bool,
    /// The path the request arrived under, which [`mount`] strips: `""` or
    /// such as `/ferrospot`.
    pub mount: String,
    /// The path the browser sees the app under: `""` or such as
    /// `/ferrospot`. The cookie's `Path`, redirects and `index.html` use it.
    pub base: String,
    trust: Arc<Trust>,
}

impl Resolved {
    /// The request's resolution, or without [`layer`] (unit tests of single
    /// routers) the one for an untrusted peer.
    #[must_use]
    pub fn of(extensions: &Extensions) -> Self {
        extensions.get::<Self>().cloned().unwrap_or_else(|| {
            let peer = extensions
                .get::<ConnectInfo<SocketAddr>>()
                .map(|c| c.0.ip());
            Self::direct(peer, extensions.get::<ViaTls>().is_some(), &NO_TRUST)
        })
    }

    fn direct(peer: Option<IpAddr>, via_tls: bool, trust: &Arc<Trust>) -> Self {
        let mount = trust.mount().to_owned();
        Self {
            client: peer,
            forwarded_https: None,
            forwarded_host: None,
            via_tls,
            base: mount.clone(),
            mount,
            trust: Arc::clone(trust),
        }
    }

    /// The session cookie's `Path`: the base, or `/` at the root.
    #[must_use]
    pub fn cookie_path(&self) -> &str {
        if self.base.is_empty() {
            "/"
        } else {
            &self.base
        }
    }

    /// Whether the browser used HTTPS: a trusted proxy's word, else
    /// FerroSpot's own TLS.
    #[must_use]
    pub fn https(&self) -> bool {
        self.forwarded_https.unwrap_or(self.via_tls)
    }

    /// Whether a trusted proxy said the browser used HTTPS (its forwarded
    /// scheme, or `public_url`'s).
    #[must_use]
    pub fn via_https_proxy(&self) -> bool {
        self.forwarded_https == Some(true)
    }

    /// How many proxy addresses or ranges are trusted.
    #[must_use]
    pub fn trusted_proxies(&self) -> usize {
        self.trust.proxies.len()
    }

    /// The configured public URL.
    #[must_use]
    pub fn public_url(&self) -> Option<&PublicUrl> {
        self.trust.public_url.as_ref()
    }

    /// Whether `host` (lowercase, IPv6 in brackets) is the public URL's.
    #[must_use]
    pub fn is_public_host(&self, host: &str) -> bool {
        self.public_url().is_some_and(|u| u.host == host)
    }
}

/// Resolve a request from its socket `peer`, whether it came over
/// FerroSpot's own TLS, and its headers.
#[must_use]
pub fn resolve(
    trust: &Arc<Trust>,
    peer: Option<IpAddr>,
    via_tls: bool,
    headers: &HeaderMap,
) -> Resolved {
    if !peer.is_some_and(|ip| trust.trusts(ip)) {
        return Resolved::direct(peer, via_tls, trust);
    }
    let (hops, proto, host) = match trust.headers {
        ForwardedHeaders::XForwarded => x_family(headers),
        ForwardedHeaders::Forwarded => forwarded_family(headers),
        ForwardedHeaders::Both => {
            // Both families must say the same, hop by hop: a client can
            // add a header its proxy doesn't write, but can't make it agree
            // with the one the proxy does write.
            let (x_hops, x_proto, x_host) = x_family(headers);
            let (f_hops, f_proto, f_host) = forwarded_family(headers);
            let len = x_hops.len().max(f_hops.len());
            let hops = (0..len)
                .map(|i| match (x_hops.get(i), f_hops.get(i)) {
                    (Some(Some(x)), Some(Some(f))) if x == f => Some(*x),
                    _ => None,
                })
                .collect();
            let same = |a: Option<String>, b: Option<String>| {
                a.zip(b)
                    .filter(|(a, b)| a.eq_ignore_ascii_case(b))
                    .map(|(a, _)| a)
            };
            (hops, same(x_proto, f_proto), same(x_host, f_host))
        }
    };
    let mount = trust.mount().to_owned();
    let base = match &trust.public_url {
        Some(url) => url.path.clone(),
        // `Forwarded` has no prefix, and a client could add an
        // `X-Forwarded-Prefix` a proxy that writes only `Forwarded` passes on.
        None if trust.headers == ForwardedHeaders::Forwarded => mount.clone(),
        None => match rightmost(headers, &X_FORWARDED_PREFIX).map(|p| parse_base_path(&p)) {
            Some(Ok(prefix)) => format!("{prefix}{mount}"),
            // Malformed: as if absent; never part of a path we send.
            Some(Err(_)) | None => mount.clone(),
        },
    };
    let (forwarded_https, forwarded_host) = match &trust.public_url {
        // The configured address wins: a proxy that appends instead of
        // overwriting can't let a client choose the host or scheme.
        Some(url) => (Some(url.https), Some(url.authority())),
        None => (
            proto.and_then(|p| match p.to_ascii_lowercase().as_str() {
                "https" => Some(true),
                "http" => Some(false),
                _ => None,
            }),
            host.filter(|h| crate::host::split_host(h).is_some()),
        ),
    };
    Resolved {
        client: walk(trust, hops),
        forwarded_https,
        forwarded_host,
        via_tls,
        mount,
        base,
        trust: Arc::clone(trust),
    }
}

/// The client from `hops` (nearest first): the first untrusted one, or the
/// last if all are trusted. `None` (unknown) when there are none, when one
/// is malformed or not an address before an untrusted one is found, or past
/// [`MAX_HOPS`]: never the proxy's own address for want of a better one.
fn walk(trust: &Trust, hops: Vec<Option<IpAddr>>) -> Option<IpAddr> {
    let mut last = None;
    for (i, hop) in hops.into_iter().enumerate() {
        if i >= MAX_HOPS {
            return None;
        }
        let ip = hop?;
        if !trust.trusts(ip) {
            return Some(ip);
        }
        last = Some(ip);
    }
    last
}

/// Hops (nearest first), scheme and host from one header family.
type Family = (Vec<Option<IpAddr>>, Option<String>, Option<String>);

fn x_family(headers: &HeaderMap) -> Family {
    (
        x_forwarded_for(headers),
        rightmost(headers, &X_FORWARDED_PROTO),
        rightmost(headers, &X_FORWARDED_HOST),
    )
}

/// `Forwarded`: hops from each element's `for`, scheme and host from the
/// nearest element only (the one the nearest proxy wrote).
fn forwarded_family(headers: &HeaderMap) -> Family {
    let elements = forwarded_from_right(headers);
    let nearest = |name: &str| {
        elements
            .first()
            .and_then(|e| e.as_ref()?.get(name).map(str::to_owned))
    };
    let (proto, host) = (nearest("proto"), nearest("host"));
    let hops = elements
        .into_iter()
        .map(|e| e?.get("for").and_then(node_ip))
        .collect();
    (hops, proto, host)
}

/// `X-Forwarded-For` hops from the right, at most [`MAX_HOPS`] + 1 of
/// them, `None` for one that isn't an address (and nothing after it).
fn x_forwarded_for(headers: &HeaderMap) -> Vec<Option<IpAddr>> {
    let mut hops = Vec::new();
    for value in headers.get_all(X_FORWARDED_FOR).iter().rev() {
        let Ok(text) = value.to_str() else {
            hops.push(None);
            return hops;
        };
        for entry in text.rsplit(',').map(str::trim).filter(|e| !e.is_empty()) {
            let hop = node_ip(entry);
            hops.push(hop);
            if hop.is_none() || hops.len() > MAX_HOPS {
                return hops;
            }
        }
    }
    hops
}

/// The last non-empty comma-separated value of the last `name` header.
fn rightmost(headers: &HeaderMap, name: &HeaderName) -> Option<String> {
    let last = headers.get_all(name).iter().next_back()?.to_str().ok()?;
    last.rsplit(',')
        .map(str::trim)
        .find(|v| !v.is_empty())
        .map(str::to_owned)
}

/// An address from a forwarded node: `192.0.2.1`, `192.0.2.1:4711`,
/// `2001:db8::1`, `[2001:db8::1]` or `[2001:db8::1]:4711` (a port may be
/// an obfuscated `_name`). `None` for `unknown`, an obfuscated node or junk.
fn node_ip(node: &str) -> Option<IpAddr> {
    if let Ok(ip) = node.parse::<IpAddr>() {
        return Some(ip);
    }
    let (ip, port) = if let Some(rest) = node.strip_prefix('[') {
        let (addr, after) = rest.split_once(']')?;
        let ip = IpAddr::V6(addr.parse().ok()?);
        if after.is_empty() {
            return Some(ip);
        }
        (ip, after.strip_prefix(':')?)
    } else {
        let (addr, port) = node.split_once(':')?;
        (IpAddr::V4(addr.parse::<Ipv4Addr>().ok()?), port)
    };
    let digits = (1..=5).contains(&port.len()) && port.bytes().all(|b| b.is_ascii_digit());
    let obfuscated = port.strip_prefix('_').is_some_and(|p| {
        !p.is_empty()
            && p.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    });
    (digits || obfuscated).then_some(ip)
}

/// One `Forwarded` element: its parameters, names lowercase.
type Element = Vec<(String, String)>;

trait Params {
    fn get(&self, name: &str) -> Option<&str>;
}

impl Params for Element {
    fn get(&self, name: &str) -> Option<&str> {
        self.iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
}

/// `Forwarded` elements from the right (nearest first), `None` for a
/// malformed one, after which nothing is read: a client's broken element
/// on the left can't hide the ones its proxies appended. At most
/// [`MAX_HOPS`] + 1 elements and [`MAX_FORWARDED_BYTES`] are read.
fn forwarded_from_right(headers: &HeaderMap) -> Vec<Option<Element>> {
    let mut out = Vec::new();
    let mut total = 0usize;
    for value in headers.get_all(header::FORWARDED).iter().rev() {
        total += value.len();
        let Some(text) = value.to_str().ok().filter(|_| total <= MAX_FORWARDED_BYTES) else {
            out.push(None);
            return out;
        };
        for raw in split_elements(text).into_iter().rev() {
            let mut parsed = Vec::new();
            match parse_forwarded(raw, &mut parsed).map(|()| parsed.pop()) {
                Some(None) => continue,
                Some(Some(e)) => out.push(Some(e)),
                None => {
                    out.push(None);
                    return out;
                }
            }
            if out.len() > MAX_HOPS {
                return out;
            }
        }
    }
    out
}

/// Split a `Forwarded` value at the commas outside quoted strings. An
/// unterminated quote runs to the end, where parsing refuses it.
fn split_elements(text: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let (mut start, mut quoted, mut escaped) = (0, false, false);
    for (i, b) in text.bytes().enumerate() {
        match b {
            _ if escaped => escaped = false,
            b'\\' if quoted => escaped = true,
            b'"' => quoted = !quoted,
            b',' if !quoted => {
                parts.push(&text[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&text[start..]);
    parts
}

fn is_tchar(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)
}

/// Parse one `Forwarded` header value (RFC 7239 section 4) onto `out`:
/// elements separated by `,`, `name=value` pairs by `;`, a value a token
/// or a quoted string. `None` if malformed or a name repeats in an element.
fn parse_forwarded(text: &str, out: &mut Vec<Element>) -> Option<()> {
    let b = text.as_bytes();
    let skip_ows = |i: &mut usize| {
        while *i < b.len() && matches!(b[*i], b' ' | b'\t') {
            *i += 1;
        }
    };
    let mut element = Element::new();
    let mut i = 0;
    loop {
        skip_ows(&mut i);
        let Some(&c) = b.get(i) else { break };
        if c == b',' || c == b';' {
            if c == b',' && !element.is_empty() {
                out.push(std::mem::take(&mut element));
            }
            i += 1;
            continue;
        }
        let start = i;
        while i < b.len() && is_tchar(b[i]) {
            i += 1;
        }
        if start == i || b.get(i) != Some(&b'=') {
            return None;
        }
        let name = text[start..i].to_ascii_lowercase();
        i += 1;
        let value = if b.get(i) == Some(&b'"') {
            i += 1;
            let mut v = Vec::new();
            loop {
                match *b.get(i)? {
                    b'"' => break,
                    b'\\' => {
                        i += 1;
                        v.push(*b.get(i)?);
                    }
                    other => v.push(other),
                }
                i += 1;
            }
            i += 1;
            // `to_str` let only visible ASCII in.
            String::from_utf8(v).ok()?
        } else {
            let start = i;
            while i < b.len() && is_tchar(b[i]) {
                i += 1;
            }
            if start == i {
                return None;
            }
            text[start..i].to_owned()
        };
        if element.get(&name).is_some() {
            return None;
        }
        element.push((name, value));
        skip_ows(&mut i);
        if !matches!(b.get(i), None | Some(b',' | b';')) {
            return None;
        }
    }
    if !element.is_empty() {
        out.push(element);
    }
    Some(())
}

/// Middleware: resolve the request once and attach the [`Resolved`].
pub async fn layer(
    State(settings): State<Arc<Settings>>,
    mut req: Request,
    next: Next,
) -> Response {
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip());
    let via_tls = req.extensions().get::<ViaTls>().is_some();
    let resolved = resolve(&settings.current(), peer, via_tls, req.headers());
    req.extensions_mut().insert(resolved);
    next.run(req).await
}

/// Middleware, right after [`layer`]: serve the app under the mount
/// ([`Resolved::mount`]). A request under it continues with the mount cut
/// off its path, so the routes, the `Host` and origin checks, the sign-in
/// policy, the metrics and the logs all see the path they see without one.
/// The mount itself is redirected to the mount with a trailing slash, with
/// `307`: its `Location` depends on the forwarded prefix, and unlike `308`
/// a `307` is never cached without being told to; anything else outside it
/// is `404`, except the health check at the root.
pub async fn mount(mut req: Request, next: Next) -> Response {
    let resolved = Resolved::of(req.extensions());
    let mount = resolved.mount.as_str();
    if mount.is_empty() {
        return next.run(req).await;
    }
    let path = req.uri().path();
    let rest = match path.strip_prefix(mount) {
        Some(rest) if rest.starts_with('/') => rest.to_owned(),
        Some("") => {
            let query = req
                .uri()
                .query()
                .map_or_else(String::new, |q| format!("?{q}"));
            let location = format!("{}/{query}", resolved.base);
            return match HeaderValue::try_from(location) {
                Ok(location) => (
                    StatusCode::TEMPORARY_REDIRECT,
                    [(header::LOCATION, location)],
                )
                    .into_response(),
                // coverage: ignore a parsed Uri's query is always a valid header value
                Err(_) => StatusCode::BAD_REQUEST.into_response(),
            };
        }
        _ if path == HEALTH_PATH => return next.run(req).await,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let rest = match req.uri().query() {
        Some(q) => format!("{rest}?{q}"),
        None => rest,
    };
    let mut parts = req.uri().clone().into_parts();
    match rest.parse() {
        Ok(pq) => parts.path_and_query = Some(pq),
        // coverage: ignore a suffix of a valid path and query is valid too
        Err(_) => return StatusCode::BAD_REQUEST.into_response(),
    }
    match Uri::from_parts(parts) {
        Ok(uri) => *req.uri_mut() = uri,
        // coverage: ignore the parts came from a valid Uri
        Err(_) => return StatusCode::BAD_REQUEST.into_response(),
    }
    next.run(req).await
}

/// The health check, also answered at the root under a mount.
pub const HEALTH_PATH: &str = "/api/v1/health";

/// The outer edge both listeners serve: [`layer`] first, then [`mount`],
/// then the `Host` check, then `router`.
pub fn edge(router: Router, allow: Arc<Allowlist>, settings: Arc<Settings>) -> Router {
    edge_with(router, allow, settings, std::convert::identity)
}

/// [`edge`] with `between` wrapped around the `Host` check: it runs after
/// [`layer`] and [`mount`], so it can read the [`Resolved`] and sees the
/// path without the mount, and before the `Host` check.
/// The plain-HTTP listener puts its HTTPS redirect there.
pub fn edge_with(
    router: Router,
    allow: Arc<Allowlist>,
    settings: Arc<Settings>,
    between: impl FnOnce(Router) -> Router,
) -> Router {
    let checked = router.layer(axum::middleware::from_fn_with_state(
        allow,
        crate::host::check,
    ));
    // `Router::layer` runs after routing, so the rewritten path must reach
    // a router of its own: the inner one, as the outer one's fallback.
    Router::new()
        .fallback_service(between(checked))
        .layer(axum::middleware::from_fn(mount))
        .layer(axum::middleware::from_fn_with_state(settings, layer))
}

#[cfg(test)]
mod tests;
