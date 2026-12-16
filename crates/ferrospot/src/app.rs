//! HTTP routes: JSON API under `/api/v1`, embedded web UI everywhere else.

use std::path::PathBuf;
use std::sync::Arc;

use axum::Router;
use axum::extract::State as AxState;
use axum::http::{StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, body::Bytes};
use rust_embed::RustEmbed;
use serde_json::json;

/// Built frontend (`web/dist`), compiled into the binary in release builds.
#[derive(RustEmbed)]
#[folder = "../../web/dist/"]
#[allow_missing = true]
struct WebAssets;

/// Shared application state.
#[derive(Debug, Clone)]
pub struct State {
    pub config_path: PathBuf,
}

pub fn router(state: State) -> Router {
    Router::new()
        .route("/api/v1/health", get(health))
        .route("/api/v1/config/schema", get(config_schema))
        .route("/api/v1/config/validate", post(config_validate))
        .route("/api/v1/config/status", get(config_status))
        .fallback(static_asset)
        .with_state(Arc::new(state))
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION") }))
}

async fn config_schema() -> Json<serde_json::Value> {
    Json(ferrospot_config::json_schema())
}

/// Validate a TOML config document without applying it.
async fn config_validate(body: Bytes) -> Response {
    let Ok(text) = std::str::from_utf8(&body) else {
        return (StatusCode::BAD_REQUEST, "body must be UTF-8 TOML").into_response();
    };
    match ferrospot_config::load_toml(text) {
        Ok(_) => Json(json!({ "valid": true, "errors": [] })).into_response(),
        Err(ferrospot_config::LoadError::Invalid(errors)) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "valid": false, "errors": errors })),
        )
            .into_response(),
        Err(e @ ferrospot_config::LoadError::Parse(_)) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "valid": false, "errors": [{ "path": "", "message": e.to_string() }] })),
        )
            .into_response(),
    }
}

/// Whether the on-disk config exists and is valid. Never echoes its contents.
async fn config_status(AxState(state): AxState<Arc<State>>) -> Json<serde_json::Value> {
    let result = match tokio::fs::read_to_string(&state.config_path).await {
        Err(_) => json!({ "present": false, "valid": false }),
        Ok(text) => match ferrospot_config::load_toml(&text) {
            Ok(_) => json!({ "present": true, "valid": true }),
            Err(e) => json!({ "present": true, "valid": false, "error": e.to_string() }),
        },
    };
    Json(result)
}

async fn static_asset(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let path = if path.is_empty() { "index.html" } else { path };
    match WebAssets::get(path).or_else(|| WebAssets::get("index.html")) {
        Some(file) => {
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            ([(header::CONTENT_TYPE, mime.as_ref())], file.data).into_response()
        }
        None => (StatusCode::NOT_FOUND, "web UI not built").into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt as _;
    use tower::ServiceExt as _;

    const EXAMPLE: &str = include_str!("../../../examples/ferrospot.toml");

    fn app(config_path: &str) -> Router {
        router(State {
            config_path: config_path.into(),
        })
    }

    async fn call(app: Router, req: Request<Body>) -> (StatusCode, serde_json::Value) {
        let res = app.oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or_default())
    }

    #[tokio::test]
    async fn health_is_ok() {
        let req = Request::get("/api/v1/health").body(Body::empty()).unwrap();
        let (status, body) = call(app("/nonexistent"), req).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["status"], "ok");
    }

    #[tokio::test]
    async fn validate_accepts_example() {
        let req = Request::post("/api/v1/config/validate")
            .body(Body::from(EXAMPLE))
            .unwrap();
        let (status, body) = call(app("/nonexistent"), req).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["valid"], true);
    }

    #[tokio::test]
    async fn validate_reports_errors() {
        let bad = EXAMPLE.replace("N0CALL", "nocall");
        let req = Request::post("/api/v1/config/validate")
            .body(Body::from(bad))
            .unwrap();
        let (status, body) = call(app("/nonexistent"), req).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body["errors"][0]["path"], "station.callsign");
    }

    #[tokio::test]
    async fn status_reports_missing_config() {
        let req = Request::get("/api/v1/config/status")
            .body(Body::empty())
            .unwrap();
        let (_, body) = call(app("/nonexistent/ferrospot.toml"), req).await;
        assert_eq!(body["present"], false);
    }

    #[tokio::test]
    async fn unknown_api_route_is_404() {
        let req = Request::get("/api/v1/nope").body(Body::empty()).unwrap();
        let (status, _) = call(app("/nonexistent"), req).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}
