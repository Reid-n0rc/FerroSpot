//! `Host` header allowlist (defence against DNS rebinding, issue #22).
//!
//! A page on an attacker's domain can re-point that domain at `127.0.0.1`;
//! the victim's browser then treats the API as same-origin and could read
//! `GET /api/v1/config` (which includes passwords) or apply a new config. The
//! browser still sends the attacker's hostname in `Host`, so rejecting
//! unknown hosts closes the hole. Kept after authentication exists, as cheap
//! defence in depth.
//!
//! Allowed by default: `127.0.0.1`, `localhost` and `[::1]` on the listen
//! port, plus the listen address itself when it is a specific IP. More names
//! come from `FSP_ALLOWED_HOSTS` (comma-separated; an entry without a port
//! matches any port, e.g. a reverse-proxy hostname). `*` disables the check.
//! Requests without a `Host` header pass: browsers always send one.

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::json;

/// Hosts the server answers to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Allowlist {
    any: bool,
    /// (lowercase host, optional port). `None` matches any port.
    entries: Vec<(String, Option<u16>)>,
}

impl Allowlist {
    /// Defaults for `listen` plus the comma-separated `extra` entries.
    #[must_use]
    pub fn new(listen: SocketAddr, extra: &str) -> Self {
        let port = listen.port();
        let mut entries = vec![
            ("127.0.0.1".to_owned(), Some(port)),
            ("localhost".to_owned(), Some(port)),
            ("[::1]".to_owned(), Some(port)),
        ];
        let ip = listen.ip();
        if !ip.is_unspecified() && !ip.is_loopback() {
            entries.push((format_ip(ip), Some(port)));
        }
        let mut any = false;
        for item in extra.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            if item == "*" {
                any = true;
            } else if let Some(entry) = split_host(item) {
                entries.push(entry);
            } else {
                tracing::warn!(entry = item, "ignoring invalid FSP_ALLOWED_HOSTS entry");
            }
        }
        Self { any, entries }
    }

    /// Whether the check is disabled (`*`).
    #[must_use]
    pub fn allows_any(&self) -> bool {
        self.any
    }

    /// Whether a `Host` header value is acceptable.
    #[must_use]
    pub fn allows(&self, host_header: &str) -> bool {
        if self.any {
            return true;
        }
        let Some((host, port)) = split_host(host_header) else {
            return false;
        };
        self.entries
            .iter()
            .any(|(h, p)| *h == host && (p.is_none() || *p == port))
    }
}

fn format_ip(ip: IpAddr) -> String {
    match ip {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => format!("[{v6}]"),
    }
}

/// Split `host[:port]` / `[v6][:port]`, lowercasing the host. `None` if malformed.
fn split_host(value: &str) -> Option<(String, Option<u16>)> {
    let value = value.trim().to_ascii_lowercase();
    if value.is_empty() || value.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let (host, port) = if value.starts_with('[') {
        let end = value.find(']')?;
        let (host, rest) = value.split_at(end + 1);
        match rest.strip_prefix(':') {
            Some(p) => (host.to_owned(), Some(p.parse().ok()?)),
            None if rest.is_empty() => (host.to_owned(), None),
            None => return None,
        }
    } else {
        match value.rsplit_once(':') {
            Some((h, p)) => (h.to_owned(), Some(p.parse().ok()?)),
            None => (value.clone(), None),
        }
    };
    (!host.is_empty() && !host.contains(['/', '@'])).then_some((host, port))
}

/// Middleware: reject requests whose `Host` isn't allowlisted.
pub async fn check(State(allow): State<Arc<Allowlist>>, req: Request, next: Next) -> Response {
    if let Some(value) = req.headers().get(header::HOST) {
        let ok = value.to_str().is_ok_and(|h| allow.allows(h));
        if !ok {
            tracing::warn!(host = ?value, path = %req.uri().path(), "rejected request with unexpected Host header");
            return (
                StatusCode::FORBIDDEN,
                axum::Json(json!({
                    "error": "unexpected Host header; add it to FSP_ALLOWED_HOSTS if this is intended"
                })),
            )
                .into_response();
        }
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::body::Body;
    use axum::routing::get;
    use tower::ServiceExt as _;

    fn listen(s: &str) -> SocketAddr {
        s.parse().unwrap()
    }

    #[test]
    fn loopback_defaults_on_listen_port() {
        let a = Allowlist::new(listen("127.0.0.1:8080"), "");
        for ok in [
            "127.0.0.1:8080",
            "localhost:8080",
            "LOCALHOST:8080",
            "[::1]:8080",
        ] {
            assert!(a.allows(ok), "{ok}");
        }
        for bad in [
            "evil.example:8080",
            "127.0.0.1:9999",
            "localhost",
            "127.0.0.1.evil.example:8080",
            "",
            "localhost:8080/x",
            "user@localhost:8080",
        ] {
            assert!(!a.allows(bad), "{bad}");
        }
    }

    #[test]
    fn specific_listen_ip_is_allowed() {
        let a = Allowlist::new(listen("192.168.1.50:8080"), "");
        assert!(a.allows("192.168.1.50:8080"));
        assert!(!a.allows("192.168.1.51:8080"));
        let unspecified = Allowlist::new(listen("0.0.0.0:8080"), "");
        assert!(!unspecified.allows("0.0.0.0:8080"));
    }

    #[test]
    fn extra_entries_with_and_without_port() {
        let a = Allowlist::new(
            listen("127.0.0.1:8080"),
            " FerroSpot.nas.example , 10.0.0.5:9000,[fd00::1]:8080, bad entry ",
        );
        assert!(a.allows("ferrospot.nas.example"));
        assert!(a.allows("ferrospot.nas.example:443"));
        assert!(a.allows("10.0.0.5:9000"));
        assert!(!a.allows("10.0.0.5:9001"));
        assert!(a.allows("[fd00::1]:8080"));
        assert!(!a.allows("bad"));
    }

    #[test]
    fn star_disables_the_check() {
        let a = Allowlist::new(listen("127.0.0.1:8080"), "*");
        assert!(a.allows_any());
        assert!(a.allows("anything.example"));
    }

    async fn status_for(host: Option<&str>) -> StatusCode {
        let allow = Arc::new(Allowlist::new(listen("127.0.0.1:8080"), ""));
        let app = Router::new()
            .route("/api/v1/health", get(|| async { "ok" }))
            .layer(axum::middleware::from_fn_with_state(allow, check));
        let mut req = Request::get("/api/v1/health");
        if let Some(h) = host {
            req = req.header(header::HOST, h);
        }
        app.oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap()
            .status()
    }

    #[tokio::test]
    async fn middleware_rejects_foreign_host() {
        assert_eq!(
            status_for(Some("evil.example:8080")).await,
            StatusCode::FORBIDDEN
        );
        assert_eq!(status_for(Some("127.0.0.1:8080")).await, StatusCode::OK);
        assert_eq!(status_for(None).await, StatusCode::OK);
    }
}

#[cfg(test)]
mod coverage_tests;
