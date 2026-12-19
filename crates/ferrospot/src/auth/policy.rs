//! Who may call which API route (decision 44, #228): one table, deny by
//! default.
//!
//! Every `/api` route the server answers is a row of [`ROUTES`]; a request
//! that matches no row needs a session, like a [`Access::SignedIn`] row.
//! Routes are registered through [`RouterExt::api_route`], which refuses a
//! path without a row, so a new route can't be added without deciding who
//! may call it. `HEAD` counts as `GET`.

use std::sync::Arc;

use axum::Router;
use axum::http::Method;
use axum::routing::MethodRouter;

use crate::app::State;

/// Who may call a route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// Anyone, always: the health check and signing in itself.
    Public,
    /// Anyone while the anonymous view is on (`[auth] anonymous_view`) and
    /// an admin account exists; a session otherwise. Reads only.
    Viewer,
    /// A session (and, for a change, its CSRF token).
    SignedIn,
}

/// One route of the API.
#[derive(Debug, Clone, Copy)]
pub struct Rule {
    pub method: &'static str,
    pub path: &'static str,
    pub access: Access,
}

const fn rule(method: &'static str, path: &'static str, access: Access) -> Rule {
    Rule {
        method,
        path,
        access,
    }
}

/// Every API route and who may call it.
pub const ROUTES: &[Rule] = &[
    rule("GET", "/api/v1/health", Access::Public),
    rule("GET", "/api/v1/auth/session", Access::Public),
    rule("POST", "/api/v1/auth/setup", Access::Public),
    rule("POST", "/api/v1/auth/login", Access::Public),
    // Logout checks the session's CSRF token itself, when there is one.
    rule("POST", "/api/v1/auth/logout", Access::Public),
    // The read-only dashboard.
    rule("GET", "/api/v1/status", Access::Viewer),
    rule("GET", "/api/v1/status/stream", Access::Viewer),
    rule("GET", "/api/v1/services", Access::Viewer),
    // Viewers get only `present` and `valid` (the health summary).
    rule("GET", "/api/v1/config/status", Access::Viewer),
    // Even masked, the config shows location, IDs and network setup.
    rule("GET", "/api/v1/config", Access::SignedIn),
    rule("PUT", "/api/v1/config", Access::SignedIn),
    rule("GET", "/api/v1/config/schema", Access::SignedIn),
    rule("POST", "/api/v1/config/validate", Access::SignedIn),
    rule("POST", "/api/v1/config/preview", Access::SignedIn),
];

/// Who may call `method` on `path`: its row in [`ROUTES`], or
/// [`Access::SignedIn`] without one (deny by default).
pub fn access(method: &Method, path: &str) -> Access {
    let method = if method == Method::HEAD {
        "GET"
    } else {
        method.as_str()
    };
    ROUTES
        .iter()
        .find(|r| r.path == path && r.method == method)
        .map_or(Access::SignedIn, |r| r.access)
}

/// Whether [`ROUTES`] has a row for `path`.
pub fn knows(path: &str) -> bool {
    ROUTES.iter().any(|r| r.path == path)
}

/// Route registration that keeps the router and [`ROUTES`] in step.
pub trait RouterExt {
    /// [`Router::route`] for an API path, which must have a row in
    /// [`ROUTES`] (a missing one panics at startup, so every test catches it).
    #[must_use]
    fn api_route(self, path: &'static str, handler: MethodRouter<Arc<State>>) -> Self;
}

impl RouterExt for Router<Arc<State>> {
    fn api_route(self, path: &'static str, handler: MethodRouter<Arc<State>>) -> Self {
        assert!(knows(path), "{path} has no row in auth::policy::ROUTES");
        self.route(path, handler)
    }
}
