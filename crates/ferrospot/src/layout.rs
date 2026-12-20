//! Dashboard layouts on the hotspot (#296 part A): each account's own
//! layout, and the station's default for new users and anonymous viewers.
//!
//! - `GET /api/v1/me/layout`: the signed-in account's layout, or `null`
//!   when it has none yet.
//! - `PUT /api/v1/me/layout`: replace it (`204`).
//! - `GET /api/v1/layout/default`: the station default, or `null`. Anyone
//!   who may see the dashboard may read it, viewers included.
//! - `PUT /api/v1/layout/default`: replace it (`204`); an admin's session.
//!
//! A layout ([`Doc`]) mirrors what the web app keeps in `localStorage`: the
//! desktop grid's order and hidden cards, the phone's and the tablet's pages
//! and hidden cards, and which cards are folded (and which open on a
//! problem). A device class or the fold state that is `null` (or left out)
//! is the built-in default. Card ids are checked for their shape only:
//! an id this build doesn't know is kept, so a card that only some stations
//! have, or that a later version adds, keeps its place.
//!
//! Each layout is one small JSON file under `FSP_LAYOUTS_DIR` (default
//! `/data/layouts`): `users/<user name in lower case>.json` and
//! `default.json`, mode 0600, written atomically. They hold no secrets. They
//! are read on each request and never cached (NFR-1).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::rejection::JsonRejection;
use axum::extract::{DefaultBodyLimit, State as AxState};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::app::State;
use crate::auth::Role;
use crate::auth::policy::RouterExt as _;

/// The signed-in account's layout.
pub const ME_PATH: &str = "/api/v1/me/layout";
/// The station default.
pub const DEFAULT_PATH: &str = "/api/v1/layout/default";

/// The only layout format so far.
pub const VERSION: u64 = 1;
/// Largest accepted body. A full layout of today's seven cards is about
/// 600 bytes.
pub const BODY_LIMIT: usize = 8 * 1024;
/// Longest card id.
pub const MAX_ID_LEN: usize = 32;
/// Most ids in one list, and in all of a device class's pages together.
pub const MAX_IDS: usize = 64;
/// Most pages of a phone or tablet.
pub const MAX_PAGES: usize = 32;

/// A layout, as stored and sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Doc {
    pub version: u64,
    #[serde(default)]
    pub desktop: Option<Grid>,
    #[serde(default)]
    pub tablet: Option<Paged>,
    #[serde(default)]
    pub phone: Option<Paged>,
    #[serde(default)]
    pub folded: Option<Folded>,
}

/// The desktop grid: every card in order, and which of them are hidden.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Grid {
    pub order: Vec<String>,
    pub hidden: Vec<String>,
}

/// A phone's or tablet's pages, and the cards hidden there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Paged {
    pub pages: Vec<Vec<String>>,
    pub hidden: Vec<String>,
}

/// Folded cards (#260), on every device class. A list left out is the
/// default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Folded {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collapsed: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open_on_problems: Option<Vec<String>>,
}

/// Whether `id` looks like a card id: 1 to [`MAX_ID_LEN`] of `a-z`, `0-9`
/// and `-`.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Check one list of ids (`what` names it in the message); `seen` collects
/// them, so ids listed twice are found across a device class's pages too.
fn check_ids<'a>(what: &str, ids: &'a [String], seen: &mut Vec<&'a str>) -> Result<(), String> {
    for id in ids {
        if !valid_id(id) {
            return Err(format!(
                "{what}: \"{}\" is not a card id (1 to {MAX_ID_LEN} of a-z, 0-9 and -).",
                id.escape_default()
            ));
        }
        if seen.contains(&id.as_str()) {
            return Err(format!("{what}: \"{id}\" is listed twice."));
        }
        seen.push(id);
        if seen.len() > MAX_IDS {
            return Err(format!("{what}: more than {MAX_IDS} cards."));
        }
    }
    Ok(())
}

fn check_list(what: &str, ids: &[String]) -> Result<(), String> {
    check_ids(what, ids, &mut Vec::new())
}

fn check_paged(device: &str, p: &Paged) -> Result<(), String> {
    if p.pages.len() > MAX_PAGES {
        return Err(format!("{device}.pages: more than {MAX_PAGES} pages."));
    }
    let mut seen = Vec::new();
    for page in &p.pages {
        check_ids(&format!("{device}.pages"), page, &mut seen)?;
    }
    check_list(&format!("{device}.hidden"), &p.hidden)
}

/// A request body, checked: the right version, the right shape and ids that
/// look like card ids, each listed once.
pub fn parse(body: Value) -> Result<Doc, String> {
    match body.get("version") {
        Some(Value::Number(n)) if n.as_u64() == Some(VERSION) => {}
        Some(v) => {
            return Err(format!(
                "Layout version {v} is not supported; this hotspot reads version {VERSION}."
            ));
        }
        None => return Err(format!("A layout needs \"version\": {VERSION}.")),
    }
    let doc: Doc = serde_json::from_value(body).map_err(|e| format!("Not a layout: {e}."))?;
    if let Some(g) = &doc.desktop {
        check_list("desktop.order", &g.order)?;
        check_list("desktop.hidden", &g.hidden)?;
    }
    if let Some(p) = &doc.tablet {
        check_paged("tablet", p)?;
    }
    if let Some(p) = &doc.phone {
        check_paged("phone", p)?;
    }
    if let Some(f) = &doc.folded {
        check_list(
            "folded.collapsed",
            f.collapsed.as_deref().unwrap_or_default(),
        )?;
        check_list(
            "folded.open_on_problems",
            f.open_on_problems.as_deref().unwrap_or_default(),
        )?;
    }
    Ok(doc)
}

/// The layout files.
#[derive(Debug, Clone)]
pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub const fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// The station default's file.
    pub fn default_file(&self) -> PathBuf {
        self.dir.join("default.json")
    }

    /// An account's file. User names are case-insensitive, so the file is
    /// named after the lower-case name. `None` for a name that isn't a plain
    /// file name (account names never are: `auth::check_new_credentials`).
    pub fn user_file(&self, username: &str) -> Option<PathBuf> {
        let ok = !username.is_empty()
            && username
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
        ok.then(|| {
            self.dir
                .join("users")
                .join(format!("{}.json", username.to_ascii_lowercase()))
        })
    }

    /// The layout in `path`; `None` when there is none. A file that can't be
    /// read as a layout counts as none (the next save replaces it), so a
    /// damaged file can't break the dashboard (NFR-12).
    pub async fn read(path: &Path) -> Option<Doc> {
        let bytes = match tokio::fs::read(path).await {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
            Err(e) => {
                tracing::warn!(file = %path.display(), error = %e, "cannot read a dashboard layout");
                return None;
            }
        };
        let parsed = serde_json::from_slice(&bytes)
            .map_err(|e| e.to_string())
            .and_then(parse);
        match parsed {
            Ok(doc) => Some(doc),
            Err(e) => {
                tracing::warn!(file = %path.display(), error = %e, "ignoring a damaged dashboard layout");
                None
            }
        }
    }

    /// Store `doc` in `path`, atomically.
    pub async fn write(path: PathBuf, doc: &Doc) -> Result<(), String> {
        let mut text = serde_json::to_vec(doc).map_err(|e| e.to_string())?; // coverage: ignore serialising strings and lists can't fail
        text.push(b'\n');
        tokio::task::spawn_blocking(move || {
            crate::apply::write_private(&path, &text).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())? // coverage: ignore only if the blocking task panics
    }
}

pub fn routes() -> Router<Arc<State>> {
    Router::new()
        .api_route(ME_PATH, get(me_get).put(me_put))
        .api_route(DEFAULT_PATH, get(default_get).put(default_put))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn signed_out() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(json!({ "error": "Sign in first.", "login_required": true })),
    )
        .into_response()
}

/// The signed-in account's file, or the reply that refuses the request.
fn own_file(state: &State, headers: &HeaderMap) -> Result<(String, PathBuf), Response> {
    // `auth::http::require_login` let the request through with a session;
    // only the route tests that skip sign-in arrive here without one.
    let Some(session) = crate::auth::http::current_session(&state.auth, headers) else {
        return Err(signed_out());
    };
    let name = session.identity.username;
    // Account names are plain file names (`auth::check_new_credentials`);
    // an identity source that allowed others gets no layout file.
    let file = state.layouts.user_file(&name).ok_or_else(|| {
        error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "This account has no layout file.",
        )
    })?;
    Ok((name, file))
}

/// Read a body as a layout, or the `4xx` that says why it isn't one.
fn body_doc(body: Result<Json<Value>, JsonRejection>) -> Result<Doc, Response> {
    let Json(value) = body.map_err(|e| error(e.status(), &e.body_text()))?;
    parse(value).map_err(|m| error(StatusCode::UNPROCESSABLE_ENTITY, &m))
}

async fn save(path: PathBuf, doc: &Doc, whose: &str) -> Response {
    match Store::write(path, doc).await {
        Ok(()) => {
            tracing::debug!(whose, "dashboard layout saved");
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => {
            tracing::error!(whose, error = %e, "cannot save a dashboard layout");
            error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not save the layout. Open System → Logs to see why, then try again.",
            )
        }
    }
}

async fn me_get(AxState(state): AxState<Arc<State>>, headers: HeaderMap) -> Response {
    match own_file(&state, &headers) {
        Ok((_, file)) => Json(Store::read(&file).await).into_response(),
        Err(res) => res,
    }
}

async fn me_put(
    AxState(state): AxState<Arc<State>>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> Response {
    let (name, file) = match own_file(&state, &headers) {
        Ok(f) => f,
        Err(res) => return res,
    };
    match body_doc(body) {
        Ok(doc) => save(file, &doc, &name).await,
        Err(res) => res,
    }
}

async fn default_get(AxState(state): AxState<Arc<State>>) -> Json<Option<Doc>> {
    Json(Store::read(&state.layouts.default_file()).await)
}

async fn default_put(
    AxState(state): AxState<Arc<State>>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> Response {
    let Some(session) = crate::auth::http::current_session(&state.auth, &headers) else {
        return signed_out();
    };
    // Every account is an admin today (decision 37); roles with less come
    // with API keys (#183), and they may not set everyone's default.
    if !matches!(session.identity.role, Role::Admin) {
        // coverage: ignore-start every account is an admin until #183
        return error(
            StatusCode::FORBIDDEN,
            "Only an admin can set the default layout.",
        );
        // coverage: ignore-end
    }
    match body_doc(body) {
        Ok(doc) => save(state.layouts.default_file(), &doc, "default").await,
        Err(res) => res,
    }
}

#[cfg(test)]
mod tests;
