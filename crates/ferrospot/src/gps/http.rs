//! The GPS routes (#284):
//!
//! - `GET /api/v1/gps`: the latest GPS state, the typed stream's `gps`
//!   data. Anonymous viewers may read it, with the position as
//!   `[gps] location_precision` allows ([`super::redact`]).
//! - `GET /api/v1/gps/settings`: `[gps]` as the config file says, as JSON.
//! - `PUT /api/v1/gps/settings` with that JSON: sets `[gps]` in the config
//!   file in place (comments elsewhere stay) and applies it like
//!   `PUT /api/v1/config`.
//! - `POST /api/v1/gps/test` with `{"host", "port", "device"}`: connects to
//!   that gpsd, reads its greeting and device list and waits a few seconds
//!   for a first fix report. Only gpsd's own fields come back, never what
//!   another server sent.
//!
//! All but the first need a session ([`crate::auth::policy::ROUTES`]).

use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State as AxState;
use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use ferrospot_config::model::Gps;
use serde::Deserialize;
use serde_json::json;

use crate::app::State;

pub const PATH: &str = "/api/v1/gps";
pub const SETTINGS_PATH: &str = "/api/v1/gps/settings";
pub const TEST_PATH: &str = "/api/v1/gps/test";

/// How long the connection test waits for each step.
pub const TEST_WAIT: Duration = Duration::from_secs(3);

fn refuse(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({ "applied": false, "code": code, "error": message })),
    )
        .into_response()
}

/// `GET /api/v1/gps`.
pub async fn get(
    AxState(state): AxState<Arc<State>>,
    principal: Option<axum::Extension<crate::auth::Principal>>,
) -> Json<serde_json::Value> {
    let mut view = state.gps.view();
    if crate::auth::viewer::is_viewer(principal.as_ref()) {
        super::redact(&mut view);
    }
    Json(view)
}

/// `GET /api/v1/gps/settings`.
pub async fn settings_get(AxState(state): AxState<Arc<State>>) -> Response {
    match tokio::fs::read_to_string(&state.paths.config).await {
        Ok(text) => match ferrospot_config::gps::gps_of(&text) {
            Some(gps) => Json(gps).into_response(),
            None => refuse(
                StatusCode::CONFLICT,
                "config_invalid",
                "The [gps] settings in the configuration file have mistakes. Fix them under Settings → Advanced first.",
            ),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Json(Gps::default()).into_response(),
        Err(e) => {
            tracing::error!(error = %e, "reading the config for the GPS settings failed");
            refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "read_failed",
                "Could not read the configuration. Open System → Logs to see why, then try again.",
            )
        }
    }
}

/// `PUT /api/v1/gps/settings`.
pub async fn settings_put(
    AxState(state): AxState<Arc<State>>,
    body: Result<Json<Gps>, JsonRejection>,
) -> Response {
    let Ok(Json(gps)) = body else {
        return refuse(
            StatusCode::UNPROCESSABLE_ENTITY,
            "bad_request",
            "Send the [gps] settings as JSON, as GET /api/v1/gps/settings returns them.",
        );
    };
    let _guard = state.apply_lock.lock().await;
    // Waits for a running modem probe (decision 93).
    let _serial = state.serial_lock.lock().await;
    let text = match tokio::fs::read_to_string(&state.paths.config).await {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return refuse(
                StatusCode::CONFLICT,
                "no_config",
                "There is no configuration yet. Set up the station first.",
            );
        }
        Err(e) => {
            tracing::error!(error = %e, "reading the config for the GPS settings failed");
            return refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "read_failed",
                "Could not read the configuration. Open System → Logs to see why, then try again.",
            );
        }
    };
    let Some(edited) = ferrospot_config::gps::with_gps(&text, &gps) else {
        return refuse(
            StatusCode::CONFLICT,
            "config_invalid",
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

/// The connection test's request.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TestRequest {
    host: String,
    #[serde(default = "default_port")]
    port: u16,
    #[serde(default)]
    device: String,
}

const fn default_port() -> u16 {
    ferrospot_config::gps::DEFAULT_GPSD_PORT
}

/// `POST /api/v1/gps/test`.
pub async fn test(
    AxState(state): AxState<Arc<State>>,
    body: Result<Json<TestRequest>, JsonRejection>,
) -> Response {
    let Ok(Json(req)) = body else {
        return refuse(
            StatusCode::UNPROCESSABLE_ENTITY,
            "bad_request",
            "Send {\"host\": \"…\", \"port\": 2947}.",
        );
    };
    let gps = Gps {
        enabled: true,
        host: req.host,
        port: req.port,
        device: req.device,
        ..Gps::default()
    };
    let errors = ferrospot_config::validate_gps(&gps);
    if !errors.is_empty() {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "ok": false, "code": "invalid", "errors": errors })),
        )
            .into_response();
    }
    let probe = super::client::probe(&gps.host, gps.port, &gps.device, state.gps_test_wait).await;
    Json(probe).into_response()
}
