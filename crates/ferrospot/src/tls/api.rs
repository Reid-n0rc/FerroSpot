//! `GET /api/v1/https`: where HTTPS is at, for the status line and scripts.
//! Never returns a key or secret (decision 33: `status:read`). Signed in
//! only (`auth::policy::ROUTES`), so viewers see none of it.

use axum::Router;
use axum::extract::{Request, State};
use axum::routing::get;
use serde::Serialize;

use crate::auth::policy::RouterExt as _;
use crate::proxy::Resolved;

use super::{Https, Status};

pub fn router(https: Https) -> Router {
    Router::new()
        .api_route("/api/v1/https", get(status))
        .with_state(https)
}

/// The answer: [`Status`]'s fields, plus `proxy` (#205).
#[derive(Debug, Serialize)]
struct Body {
    #[serde(flatten)]
    status: Status,
    proxy: Proxy,
}

/// The reverse-proxy settings in effect and what this request resolved to.
#[derive(Debug, Serialize)]
struct Proxy {
    /// How many addresses or ranges are trusted proxies.
    trusted: usize,
    /// `[web] public_url` (or `FSP_PUBLIC_URL`) as in effect, if set.
    public_url: Option<String>,
    /// This request came through a trusted proxy that said the browser used
    /// HTTPS.
    via_https: bool,
}

async fn status(State(https): State<Https>, req: Request) -> axum::Json<Body> {
    let resolved = Resolved::of(req.extensions());
    axum::Json(Body {
        status: https.status(),
        proxy: Proxy {
            trusted: resolved.trusted_proxies(),
            public_url: resolved
                .public_url()
                .map(|u| format!("{}{}", u.origin(), u.path)),
            via_https: resolved.via_https_proxy(),
        },
    })
}
