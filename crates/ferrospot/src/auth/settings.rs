//! Settings → Security (decision 53, #228): whether people may look at the
//! dashboard without signing in.
//!
//! - `GET /api/v1/auth/settings`: `{"anonymous_view": bool}`, as the config
//!   file on disk says.
//! - `PUT /api/v1/auth/settings` with `{"anonymous_view": bool}`: sets
//!   `[auth] anonymous_view` in the config file, in place (comments stay),
//!   and applies it like `PUT /api/v1/config` does; it takes effect at once,
//!   and viewers' live streams end when it goes off.
//!
//! Both need a session ([`super::policy::ROUTES`]); the `PUT` also its CSRF
//! token.

use std::sync::Arc;

use axum::Json;
use axum::extract::State as AxState;
use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;

use crate::app::State;

/// The route.
pub const PATH: &str = "/api/v1/auth/settings";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    anonymous_view: bool,
}

fn refuse(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "applied": false, "error": message }))).into_response()
}

/// `GET`: the setting as the file says.
pub async fn get(AxState(state): AxState<Arc<State>>) -> Json<serde_json::Value> {
    Json(json!({ "anonymous_view": crate::apply::anonymous_view(&state.paths) }))
}

/// `PUT`: change the setting and apply the config.
pub async fn put(
    AxState(state): AxState<Arc<State>>,
    body: Result<Json<Update>, JsonRejection>,
) -> Response {
    let Ok(Json(update)) = body else {
        return refuse(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Send {\"anonymous_view\": true} or {\"anonymous_view\": false}.",
        );
    };
    let _guard = state.apply_lock.lock().await;
    let text = match tokio::fs::read_to_string(&state.paths.config).await {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return refuse(
                StatusCode::CONFLICT,
                "There is no configuration yet. Set up the station first.",
            );
        }
        Err(e) => {
            tracing::error!(error = %e, "reading the config for the security settings failed");
            return refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not read the configuration. Open System → Logs to see why, then try again.",
            );
        }
    };
    let Some(edited) = ferrospot_config::with_anonymous_view(&text, update.anonymous_view) else {
        return refuse(
            StatusCode::CONFLICT,
            "The configuration file is not valid TOML. Fix it under Settings → Advanced first.",
        );
    };
    let st = Arc::clone(&state);
    let result = tokio::task::spawn_blocking(move || {
        crate::apply::apply(&edited, &st.paths, st.services.as_ref())
            .map(|report| (report, crate::apply::station_config(&st.paths)))
    })
    .await;
    let response = crate::app::config_put_response(&state, result, None);
    if !response.status().is_success() {
        crate::stream::apply_failed(&state, response.status());
    }
    response
}
