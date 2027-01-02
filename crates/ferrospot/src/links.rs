//! Link control (#241, decision 77): link and unlink a reflector, set or
//! clear a talkgroup, from the web UI or a script, on the running hotspot.
//!
//! One **link provider** per mode ([`Provider`], listed in [`PROVIDERS`]).
//! The routes are the same for every mode:
//!
//! - `GET /api/v1/links`: every provider's mode, what it can do on this
//!   hotspot ([`Capabilities`]) and its link state. `?watch=dmr` from a
//!   signed-in client that has the DMR card open asks for `BrandMeister`'s
//!   profile at most 30 s old (`profile.rs`, #509). A signed-in client also
//!   gets the `BrandMeister` API key check (`bm_api.rs`, decision 116).
//! - `POST /api/v1/links/{mode}` with a [`LinkRequest`]
//!   (`{"action": "link", "target": "US-KCWide"}`, `{"action": "unlink"}`,
//!   DMR with a `slot`): `202 Accepted` once the command is sent; the result
//!   arrives as the stream's `link` event (decision 44), so every open page
//!   sees it. A provider that changes the config instead answers like
//!   `PUT /api/v1/config?when=idle`. `{"action": "keep", "target"}` (#610)
//!   makes the target the mode's startup link that way, and `"preview":
//!   true` answers what the change would restart without making it. The
//!   list's `returns` says where each link goes back to by itself.
//!
//! A provider turns a request into a [`Plan`]: a remote command published on
//! the embedded broker ([`Plan::Command`], YSF and DMR), or a new config
//! applied once no call is on air ([`Plan::Config`], a mode whose gateway has
//! no live command, e.g. M17). docs/architecture.md → *Link control* is the
//! contract a new provider follows.
//!
//! `GET` is open to anonymous viewers while the anonymous view is on (#509,
//! decision 98): the answer holds the link state and what the hotspot could
//! change, no addresses or secrets. What would hold one is signed in only
//! (`Context::viewer`: M17's own entries, #740). A change is
//! signed in only (`auth::policy::ROUTES`; the `links:control` scope with API
//! keys, #183), never the anonymous view. While a call is on air on the mode a
//! live command is refused with `409` and `"confirm_required": true` unless
//! the request says `"confirm": true`: linking or unlinking then ends what
//! people are listening to.

use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, Query, State as AxState};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use ferrospot_config::model::{Config, Mqtt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::app::State;
use crate::apply::Paths;
use crate::auth::policy::RouterExt as _;
use crate::feed::{CommandError, Feed, Snapshot};

mod dmr;
mod dstar;
mod m17;
pub mod m17_probe;
pub mod profile;
pub mod settle;
mod ysf;

pub use dmr::{PARROT_ID, parrot_routes};
pub use dstar::dstar_repeater;

#[cfg(test)]
mod tests;

pub const PATH: &str = "/api/v1/links";
pub const MODE_PATH: &str = "/api/v1/links/{mode}";

/// Largest request body: an action, a target and a slot.
const BODY_LIMIT: usize = 1024;

/// Every link provider. A new mode adds its module and one entry here.
pub static PROVIDERS: &[&dyn Provider] = &[&ysf::Ysf, &dmr::Dmr, &dstar::Dstar, &m17::M17];

/// How a provider changes the link.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum How {
    /// A remote command to the running gateway: takes effect at once, no
    /// restart.
    Live,
    /// A config change, applied once no call is on air: the gateway restarts
    /// (#179).
    Restart,
    /// Not on this hotspot (mode off, external broker, no rule to change):
    /// [`Capabilities::reason`] says why.
    Unavailable,
}

/// What a provider can do on this hotspot.
#[derive(Debug, Clone, Serialize)]
pub struct Capabilities {
    pub how: How,
    /// Why it is [`How::Unavailable`], in plain words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The `action`s a `POST` takes (`link`, `unlink`).
    pub actions: Vec<Action>,
    /// What a `target` may be; mode-specific, for the UI's picker.
    pub targets: Value,
    /// How to run a parrot (echo) test, `None` without one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parrot: Option<Value>,
}

impl Capabilities {
    /// A provider that can do nothing here, because of `reason`.
    pub fn unavailable(reason: impl Into<String>) -> Self {
        Self {
            how: How::Unavailable,
            reason: Some(reason.into()),
            actions: Vec::new(),
            targets: Value::Null,
            parrot: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Link,
    Unlink,
    /// Make `target` the mode's startup link (#610): only that one setting
    /// changes, through the config apply ([`Plan::Config`]).
    Keep,
}

/// The body of `POST /api/v1/links/{mode}`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LinkRequest {
    pub action: Action,
    /// What to link to (a reflector, room or talkgroup), for `link`.
    #[serde(default)]
    pub target: Option<String>,
    /// The DMR slot (1 or 2).
    #[serde(default)]
    pub slot: Option<u8>,
    /// Go ahead although a call is on air on this mode.
    #[serde(default)]
    pub confirm: bool,
    /// Change nothing: answer what `POST /api/v1/config/preview` would for
    /// the config this request applies (which services restart).
    #[serde(default)]
    pub preview: bool,
}

/// What a provider reads to decide.
pub struct Context<'a> {
    /// The applied config.
    pub config: &'a Config,
    /// Its text, for a provider that edits it ([`Plan::Config`]).
    pub config_text: &'a str,
    pub paths: &'a Paths,
    /// `BrandMeister`'s device profile, when read (`GET` only).
    pub profile: Option<&'a profile::Profile>,
    /// The `BrandMeister` API key check (decision 116), signed in only.
    pub api_key: Option<&'a crate::bm_api::Report>,
    /// Whether an anonymous viewer asks (`GET` only, decision 98): what
    /// holds an address, such as M17's own entries (#740), is then left out.
    pub viewer: bool,
}

impl Context<'_> {
    /// Whether remote commands can be sent: only on the embedded broker,
    /// where only FerroSpot's own account may publish (decision 11).
    pub fn commands(&self) -> bool {
        matches!(self.config.mqtt, Mqtt::Embedded)
    }
}

/// Why commands can't be sent with an external broker, for
/// [`Capabilities::unavailable`].
pub const EXTERNAL_BROKER: &str = "Live link changes need the hotspot's built-in message server, and this hotspot uses an outside one. Choose the built-in one in Settings to change links from here.";

/// What runs after a command is sent, e.g. to remember what was set.
pub type Then = Box<dyn FnOnce(&Feed) + Send>;

/// What a request comes to.
pub enum Plan {
    /// Publish each payload on `topic` (`<service>/<topic>`, e.g.
    /// `ysf-gateway/command`), then run `then` (to remember what was set).
    Command {
        topic: &'static str,
        payloads: Vec<String>,
        then: Option<Then>,
    },
    /// Apply this config text once no call it would interrupt is on air.
    /// `restore` (M17, #930): the startup link to put back if the link
    /// isn't established after the restart.
    Config { toml: String, restore: Option<Save> },
    /// Run `call` on a blocking thread, for a gateway with its own control
    /// protocol (D-Star's remote control over UDP). `what` names the change
    /// for the audit line and the answer; `call` returns what to run on the
    /// feed afterwards (the new link state), or why not. `keep`, once the
    /// call went through and m17-gateway reports the change made (#930), is
    /// saved as the startup link without restarting the gateway (M17, #819:
    /// [`crate::apply::apply_m17_live_link`]).
    Call {
        what: String,
        call: Box<dyn FnOnce() -> Result<Then, Refusal> + Send>,
        keep: Option<Save>,
    },
}

/// The config text with the new startup link in it, made from the config
/// text on disk (`None`: it can't be changed). Run under `apply_lock`, so a
/// config saved since the request was planned isn't overwritten.
pub type Keep = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// An M17 startup-link save that waits for m17-gateway's report (#930):
/// `keep` makes the config, and `wanted` is the link change it waits for.
pub struct Save {
    pub keep: Keep,
    pub wanted: settle::Wanted,
}

/// A refused request: the status and a plain-language sentence with a next
/// step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub status: StatusCode,
    pub message: String,
}

impl Refusal {
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }

    /// A target the provider doesn't know (`422`).
    pub fn target(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNPROCESSABLE_ENTITY, message)
    }

    /// [`Action::Keep`] on a mode without a startup link to set from here.
    pub fn no_keep(call_mode: &str) -> Self {
        Self::target(format!(
            "{call_mode} has no startup link to change from here. Change what it starts with in Settings."
        ))
    }

    /// The config text can't be edited ([`Plan::Config`]).
    pub fn settings_file() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "The hotspot's settings file can't be changed from here. Fix it in Settings first.",
        )
    }
}

/// One mode's link control. See docs/architecture.md → *Link control*.
pub trait Provider: Sync {
    /// The `{mode}` of the route, lower case (`ysf`, `dmr`, `m17`, `dstar`).
    fn mode(&self) -> &'static str;
    /// The mode's name in the feed's calls (`YSF`), for the on-air check.
    fn call_mode(&self) -> &'static str;
    /// Whether the mode is on in `config`.
    fn enabled(&self, config: &Config) -> bool;
    /// Whether its gateway holds a change until no call is on air (M17,
    /// #819): a live change then needs no `confirm`, since it cuts nothing
    /// off.
    fn holds_until_idle(&self) -> bool {
        false
    }
    /// What it can do with this config (only asked while it is enabled).
    fn capabilities(&self, ctx: &Context<'_>) -> Capabilities;
    /// Its link state, from the live snapshot.
    fn state(&self, snapshot: &Snapshot) -> Value;
    /// Where the link goes back to by itself (#610), from the config:
    /// `{"startup", "found", "quiet": {"minutes", "to"}, "fixed"}`. `None`
    /// for a mode with nothing of the kind (only asked while it is enabled).
    fn returns(&self, _ctx: &Context<'_>) -> Option<Value> {
        None
    }
    /// What `request` comes to, or why not.
    fn plan(&self, ctx: &Context<'_>, request: &LinkRequest) -> Result<Plan, Refusal>;
}

pub fn routes() -> Router<Arc<State>> {
    Router::new()
        .api_route(PATH, get(list))
        .api_route(MODE_PATH, post(change))
        .api_route(m17_probe::PATH, post(m17_probe::test))
        .layer(axum::extract::DefaultBodyLimit::max(BODY_LIMIT))
}

fn refuse(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

const NO_CONFIG: &str = "This hotspot has no working settings yet. Set it up in Settings first.";

/// The applied config and its text, when there is a valid one; old keys
/// renamed (#841), so a link kept after restart writes only the new name.
fn load(paths: &Paths) -> Option<(Config, String)> {
    let text = crate::stored::read(&paths.config).ok()?;
    let config = ferrospot_config::load_toml(&text).ok()?;
    Some((config, text))
}

/// One provider's entry in `GET /api/v1/links`.
fn entry(
    p: &dyn Provider,
    loaded: Option<&(Config, String)>,
    paths: &Paths,
    s: &Snapshot,
    profile: Option<&profile::Profile>,
    api_key: Option<&crate::bm_api::Report>,
    viewer: bool,
) -> Value {
    let (caps, returns) = match loaded {
        None => (Capabilities::unavailable(NO_CONFIG), None),
        Some((config, _)) if !p.enabled(config) => (
            Capabilities::unavailable(format!(
                "{} is off on this hotspot. Turn it on in Settings → Modes to change its links.",
                p.call_mode()
            )),
            None,
        ),
        Some((config, text)) => {
            let ctx = Context {
                config,
                config_text: text,
                paths,
                profile,
                api_key,
                viewer,
            };
            (p.capabilities(&ctx), p.returns(&ctx))
        }
    };
    let mut entry = json!({
        "mode": p.mode(),
        "call_mode": p.call_mode(),
        "capabilities": caps,
        "state": p.state(s),
    });
    if let Some(returns) = returns {
        entry["returns"] = returns;
    }
    entry
}

/// What a quiet spell does, for [`Provider::returns`]: after `minutes`
/// without traffic the gateway goes back to the startup link (when there is
/// one and `relinks`) or unlinks. `null` when it never acts (`minutes` 0).
pub fn quiet(minutes: u32, relinks: bool) -> Value {
    if minutes == 0 {
        return Value::Null;
    }
    json!({ "minutes": minutes, "to": if relinks { "startup" } else { "unlink" } })
}

/// The query of `GET /api/v1/links`.
#[derive(Debug, Default, Deserialize)]
pub struct ListQuery {
    /// `dmr` while a signed-in client has the DMR card open: `BrandMeister`'s
    /// profile is then at most [`profile::WATCHED`] old (#509).
    #[serde(default)]
    watch: Option<String>,
}

/// How old `BrandMeister`'s profile may be for this request (#509, decisions
/// 98 and 105): [`profile::WATCHED`] when a signed-in client asks with
/// `?watch=dmr`, else [`profile::FRESH`]. An anonymous viewer gets the
/// 5-minute cache whatever it asks for, so visitors can't speed up the
/// fetches. While the auth store is open (no account yet) no `Principal` is
/// inserted, so `watch` counts for everyone: everyone is the owner then.
fn max_age(
    watch: Option<&str>,
    principal: Option<&axum::Extension<crate::auth::Principal>>,
) -> std::time::Duration {
    if watch == Some("dmr") && !crate::auth::viewer::is_viewer(principal) {
        profile::WATCHED
    } else {
        profile::FRESH
    }
}

async fn list(
    AxState(state): AxState<Arc<State>>,
    Query(query): Query<ListQuery>,
    principal: Option<axum::Extension<crate::auth::Principal>>,
) -> Response {
    let loaded = load(&state.paths);
    let age = max_age(query.watch.as_deref(), principal.as_ref());
    let profile = match &loaded {
        Some((config, _)) if config.dmr.enabled => {
            profile::read(config, &state.paths.hostfiles_dir, age).await
        }
        _ => None,
    };
    let viewer = crate::auth::viewer::is_viewer(principal.as_ref());
    let api_key = state.bm_key.report.borrow().clone().filter(|_| !viewer);
    let snapshot = state.feed.snapshot();
    let providers: Vec<Value> = PROVIDERS
        .iter()
        .map(|p| {
            entry(
                *p,
                loaded.as_ref(),
                &state.paths,
                &snapshot,
                profile.as_ref(),
                api_key.as_ref(),
                viewer,
            )
        })
        .collect();
    Json(json!({ "providers": providers })).into_response()
}

async fn change(
    AxState(state): AxState<Arc<State>>,
    Path(mode): Path<String>,
    body: Bytes,
) -> Response {
    let Some(provider) = PROVIDERS.iter().find(|p| p.mode() == mode) else {
        return refuse(
            StatusCode::NOT_FOUND,
            "This hotspot can't change links for that mode. Choose YSF, DMR, D-Star or M17.",
        );
    };
    let Ok(request) = serde_json::from_slice::<LinkRequest>(&body) else {
        return refuse(
            StatusCode::BAD_REQUEST,
            "The request didn't say what to change. Reload the page and try again.",
        );
    };
    run(&state, *provider, &request).await
}

/// Check, plan and carry out `request` on `provider`.
pub(crate) async fn run(
    state: &Arc<State>,
    provider: &dyn Provider,
    request: &LinkRequest,
) -> Response {
    let Some((config, text)) = load(&state.paths) else {
        return refuse(StatusCode::CONFLICT, NO_CONFIG);
    };
    let ctx = Context {
        config: &config,
        config_text: &text,
        paths: &state.paths,
        profile: None,
        api_key: None,
        viewer: false,
    };
    if !provider.enabled(&config) {
        return refuse(
            StatusCode::CONFLICT,
            &format!(
                "{} is off on this hotspot. Turn it on in Settings → Modes first.",
                provider.call_mode()
            ),
        );
    }
    let caps = provider.capabilities(&ctx);
    if caps.how == How::Unavailable {
        let reason = caps.reason.as_deref().unwrap_or(NO_CONFIG);
        return refuse(StatusCode::CONFLICT, reason);
    }
    if let Some(refused) = on_air(state, provider, request, caps.how) {
        return refused;
    }
    let plan = match provider.plan(&ctx, request) {
        Ok(plan) => plan,
        Err(r) => return refuse(r.status, &r.message),
    };
    if request.preview {
        // Before anything is sent: a preview never changes the hotspot.
        return match plan {
            Plan::Config { toml, .. } => crate::app::preview_body(state, Bytes::from(toml)).await,
            Plan::Command { .. } | Plan::Call { .. } => refuse(
                StatusCode::UNPROCESSABLE_ENTITY,
                "This change takes effect at once, with no restart, so there is nothing to preview. Send it without the preview to make it.",
            ),
        };
    }
    match plan {
        Plan::Command {
            topic,
            payloads,
            then,
        } => {
            for payload in &payloads {
                if let Err(e) = state.feed.command(topic, payload) {
                    return refuse(StatusCode::SERVICE_UNAVAILABLE, not_sent(e));
                }
            }
            if let Some(then) = then {
                then(&state.feed);
            }
            let audit = format!(
                "link control: {} {:?} target={:?} slot={:?} on {topic}: {}",
                provider.mode(),
                request.action,
                request.target.as_deref().unwrap_or(""),
                request.slot,
                payloads.join(" | ")
            );
            tracing::info!(target: "ferrospot::audit", "{audit}");
            (
                StatusCode::ACCEPTED,
                Json(json!({
                    "mode": provider.mode(),
                    "action": request.action,
                    "how": How::Live,
                    "sent": payloads,
                })),
            )
                .into_response()
        }
        Plan::Call { what, call, keep } => {
            run_call(state, provider, request, what, call, keep).await
        }
        Plan::Config { toml, restore } => {
            let audit = format!(
                "link control: {} {:?} target={:?}: config change when idle",
                provider.mode(),
                request.action,
                request.target.as_deref().unwrap_or("")
            );
            tracing::info!(target: "ferrospot::audit", "{audit}");
            let before = restore.as_ref().and_then(|_| state.feed.m17_link());
            let response = crate::app::apply_body(state, Bytes::from(toml), true).await;
            if let Some(restore) = restore
                && response.status().is_success()
            {
                let seq = state.m17_saves.next();
                let st = Arc::clone(state);
                tokio::spawn(async move { restore_unless_made(&st, restore, before, seq).await });
            }
            response
        }
    }
}

/// The `409` asking to confirm a live change while a call is on air on the
/// mode, or `None` to go ahead. Keeping changes the config, which waits for
/// the call to end instead.
fn on_air(
    state: &State,
    provider: &dyn Provider,
    request: &LinkRequest,
    how: How,
) -> Option<Response> {
    if how != How::Live
        || request.confirm
        || request.action == Action::Keep
        || provider.holds_until_idle()
    {
        return None;
    }
    let busy = state.feed.busy_modes(crate::apply::idle::HANG_TIME);
    if !busy.contains(provider.call_mode()) {
        return None;
    }
    let answer = json!({
        "error": format!(
            "A {} call is on air. Changing the link now cuts it off for everyone listening. Try again when it ends, or confirm to go ahead.",
            provider.call_mode()
        ),
        "busy": [provider.call_mode()],
        "confirm_required": true,
    });
    Some((StatusCode::CONFLICT, Json(answer)).into_response())
}

/// Carry out a [`Plan::Call`].
pub(super) async fn run_call(
    state: &Arc<State>,
    provider: &dyn Provider,
    request: &LinkRequest,
    what: String,
    call: Box<dyn FnOnce() -> Result<Then, Refusal> + Send>,
    keep: Option<Save>,
) -> Response {
    // m17-gateway's report from before the change isn't its outcome.
    let before = keep.as_ref().and_then(|_| state.feed.m17_link());
    let done = tokio::task::spawn_blocking(call)
        .await
        .unwrap_or_else(|_| Err(Refusal::new(StatusCode::SERVICE_UNAVAILABLE, CALL_FAILED)));
    let then = match done {
        Ok(then) => then,
        Err(r) => return refuse(r.status, &r.message),
    };
    then(&state.feed);
    let audit = format!(
        "link control: {} {:?} target={:?}: {what}",
        provider.mode(),
        request.action,
        request.target.as_deref().unwrap_or("")
    );
    tracing::info!(target: "ferrospot::audit", "{audit}");
    let mut answer = json!({
        "mode": provider.mode(),
        "action": request.action,
        "how": How::Live,
        "sent": [what],
    });
    if let Some(save) = keep {
        // Saved once m17-gateway reports the change made (#930), whether or
        // not this request is still open then.
        answer["kept"] = json!("pending");
        let seq = state.m17_saves.next();
        let st = Arc::clone(state);
        tokio::spawn(async move { save_once_made(&st, save, before, seq).await });
    }
    (StatusCode::ACCEPTED, Json(answer)).into_response()
}

/// Save a live M17 change as the startup link once m17-gateway reports it
/// made (#930); a refused, replaced or unanswered one saves nothing.
async fn save_once_made(
    state: &Arc<State>,
    save: Save,
    before: Option<crate::feed::M17GatewayLink>,
    seq: u64,
) {
    match settle::wait(state, &save.wanted, before.as_ref(), seq).await {
        settle::Ended::Done => {
            let saved = keep_link(state, save.keep).await;
            log_saved(&saved);
            if saved.is_err() {
                crate::stream::link_not_kept(state, "m17", save.wanted.0.as_ref());
            }
        }
        ended => tracing::info!("link control: M17 startup link left as it was: {ended:?}"),
    }
}

/// On the restart path the link is saved first (m17-gateway starts with
/// it): put the earlier startup link back when it is refused or never
/// established (#930), unless the settings have moved on since.
async fn restore_unless_made(
    state: &Arc<State>,
    restore: Save,
    before: Option<crate::feed::M17GatewayLink>,
    seq: u64,
) {
    let ended = settle::wait(state, &restore.wanted, before.as_ref(), seq).await;
    if !matches!(ended, settle::Ended::Refused | settle::Ended::TimedOut) {
        return;
    }
    let why = format!("the M17 link wasn't established ({ended:?})");
    if saved_text(&state.paths, &restore.keep).is_err() {
        tracing::info!("link control: {why}; the settings changed since, so they stay");
        return;
    }
    tracing::info!("link control: {why}: putting the startup link back");
    log_saved(&keep_link(state, restore.keep).await);
}

/// Save a live change as the startup link (#819), under the same locks as
/// any apply. A save that restarts a service (a file that differs in more
/// than the link) first waits until no call it would cut off is on air, as
/// an apply "when idle" does (#179); still busy after that wait, nothing is
/// saved. The live change stands either way, so a failure is logged rather
/// than refused.
async fn keep_link(state: &Arc<State>, keep: Keep) -> Result<crate::apply::Report, String> {
    let restarts = {
        let _guard = state.apply_lock.lock().await;
        let st = Arc::clone(state);
        let keep = Arc::clone(&keep);
        blocking(move || {
            let text = saved_text(&st.paths, &keep)?;
            Ok(crate::apply::m17_live_link_restarts(&text, &st.paths)?)
        })
        .await?
    };
    wait_to_restart(state, &restarts).await?;
    let _guard = state.apply_lock.lock().await;
    let _serial = state.serial_lock.lock().await;
    let st = Arc::clone(state);
    let report = blocking(move || {
        // Read again: the config may have been saved while this waited.
        let text = saved_text(&st.paths, &keep)?;
        Ok(crate::apply::apply_m17_live_link(
            &text,
            &st.paths,
            st.services.as_ref(),
        )?)
    })
    .await?;
    // Other open pages read the new startup link.
    crate::stream::applied(state, &report);
    Ok(report)
}

/// Why a save didn't happen.
type Why = Box<dyn std::error::Error + Send + Sync>;

/// The config on disk, its old keys renamed (#841), with the startup link
/// `keep` makes.
fn saved_text(paths: &crate::apply::Paths, keep: &Keep) -> Result<String, &'static str> {
    crate::stored::read(&paths.config)
        .ok()
        .and_then(|text| keep(&text))
        .ok_or("the settings file can't be read or changed")
}

/// `f` on a blocking thread.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, Why> + Send + 'static,
) -> Result<T, String> {
    match tokio::task::spawn_blocking(f).await {
        Ok(done) => done.map_err(|e| e.to_string()),
        Err(_) => Err("saving it panicked".to_owned()), // coverage: ignore only a panic in the blocking apply reaches this
    }
}

/// Wait until restarting `restarts` cuts off no call (#179), at most
/// `state.idle.bound`; why not.
async fn wait_to_restart(state: &Arc<State>, restarts: &[&'static str]) -> Result<(), String> {
    if restarts.is_empty() {
        return Ok(());
    }
    let permit = state.idle_waits.try_acquire();
    let outcome = if permit.is_ok() {
        let mut shutdown = state.shutdown.clone();
        crate::apply::idle::restart_when_idle(
            &state.feed,
            "link",
            restarts,
            state.idle,
            &mut shutdown,
        )
        .await
    } else {
        crate::apply::idle::Outcome::Busy(vec!["too many changes waiting".to_owned()])
    };
    match outcome {
        crate::apply::idle::Outcome::Idle { .. } => Ok(()),
        not => Err(format!(
            "it would restart {} while a call is on air: {not:?}",
            restarts.join(", ")
        )),
    }
}

/// Log whether the startup link was saved, why not, and the restarts.
fn log_saved(saved: &Result<crate::apply::Report, String>) {
    match saved {
        Ok(report) => {
            tracing::info!(restarted = ?report.restarted, restart_errors = ?report.restart_errors, "link control: saved the startup link");
        }
        Err(e) => {
            tracing::warn!("link control: the startup link wasn't saved: {e}");
        }
    }
}

/// A [`Plan::Call`] that panicked.
const CALL_FAILED: &str = "The change didn't go through. Try again in a moment.";

fn not_sent(e: CommandError) -> &'static str {
    match e {
        CommandError::NotConnected => {
            "The hotspot's services aren't connected right now, so nothing was changed. Wait a minute and try again."
        }
        CommandError::Failed => {
            "The hotspot is too busy to take the change right now, so nothing was changed. Try again in a moment."
        }
    }
}
