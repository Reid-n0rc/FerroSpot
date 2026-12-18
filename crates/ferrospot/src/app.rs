//! HTTP routes: JSON API under `/api/v1`, embedded web UI everywhere else.

use std::path::PathBuf;
use std::sync::Arc;

use axum::Router;
use axum::extract::State as AxState;
use axum::http::{StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};

use crate::apply::{self, ApplyError, Paths, Services};
use crate::feed::{BrokerTarget, Feed};
use axum::{Json, body::Bytes};
use rust_embed::RustEmbed;
use serde_json::json;

/// Built frontend (`web/dist`), compiled into the binary in release builds.
#[derive(RustEmbed)]
#[folder = "../../web/dist/"]
#[allow_missing = true]
struct WebAssets;

/// Shared application state.
#[derive(Debug)]
pub struct State {
    pub config_path: PathBuf,
    pub paths: Paths,
    pub services: Arc<dyn Services>,
    /// Serialises applies so two requests can't interleave writes.
    pub apply_lock: tokio::sync::Mutex<()>,
    /// Live dashboard status.
    pub feed: Arc<Feed>,
    /// Where the feed connects; updated after each apply.
    pub broker: tokio::sync::watch::Sender<Option<BrokerTarget>>,
}

impl State {
    pub fn new(paths: Paths, services: Arc<dyn Services>) -> Self {
        let broker = tokio::sync::watch::Sender::new(apply::broker_target(&paths));
        Self {
            config_path: paths.config.clone(),
            paths,
            services,
            apply_lock: tokio::sync::Mutex::new(()),
            feed: Arc::new(Feed::default()),
            broker,
        }
    }
}

pub fn router(state: State) -> Router {
    Router::new()
        .route("/api/v1/health", get(health))
        .route("/api/v1/config", get(config_get).put(config_put))
        .route("/api/v1/config/schema", get(config_schema))
        .route("/api/v1/status", get(status))
        .route("/api/v1/status/stream", get(status_stream))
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

/// The current config file (TOML). The API only listens on loopback until
/// authentication exists (#10); this includes network passwords.
async fn config_get(AxState(state): AxState<Arc<State>>) -> Response {
    match tokio::fs::read_to_string(&state.config_path).await {
        Ok(text) => (
            [(header::CONTENT_TYPE, "application/toml; charset=utf-8")],
            text,
        )
            .into_response(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "no config file yet" })),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(error = %e, "reading config");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "cannot read config" })),
            )
                .into_response()
        }
    }
}

/// Apply a TOML config: validate, write, render, restart changed services.
async fn config_put(AxState(state): AxState<Arc<State>>, body: Bytes) -> Response {
    let Ok(text) = String::from_utf8(body.to_vec()) else {
        return (StatusCode::BAD_REQUEST, "body must be UTF-8 TOML").into_response();
    };
    let _guard = state.apply_lock.lock().await;
    let st = Arc::clone(&state);
    let result =
        tokio::task::spawn_blocking(move || apply::apply(&text, &st.paths, st.services.as_ref()))
            .await;
    match result {
        Ok(Ok(report)) => {
            tracing::info!(changed = ?report.changed, restarted = ?report.restarted, "config applied");
            state.broker.send_if_modified(|t| {
                let new = apply::broker_target(&state.paths);
                let changed = *t != new;
                *t = new;
                changed
            });
            for e in &report.restart_errors {
                tracing::warn!(error = %e, "restart failed");
            }
            Json(json!({ "applied": true, "report": report })).into_response()
        }
        Ok(Err(ApplyError::Invalid(errors))) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "applied": false, "errors": errors })),
        )
            .into_response(),
        Ok(Err(e)) => {
            tracing::error!(error = %e, "apply failed");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "applied": false, "error": e.to_string() })),
            )
                .into_response()
        }
        Err(e) => {
            tracing::error!(error = %e, "apply task failed");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

/// Current dashboard snapshot.
async fn status(AxState(state): AxState<Arc<State>>) -> Json<crate::feed::Snapshot> {
    Json(state.feed.snapshot())
}

/// Server-Sent Events: the full snapshot now, then again after every change
/// (coalesced: a burst of MQTT messages sends the latest state once).
async fn status_stream(
    AxState(state): AxState<Arc<State>>,
) -> axum::response::sse::Sse<
    impl futures_util::Stream<Item = Result<axum::response::sse::Event, std::convert::Infallible>>,
> {
    use axum::response::sse::{Event, KeepAlive, Sse};
    use tokio::sync::broadcast::error::RecvError;

    let rx = state.feed.subscribe();
    let feed = Arc::clone(&state.feed);
    let stream =
        futures_util::stream::unfold((rx, feed, true), |(mut rx, feed, first)| async move {
            if !first {
                if let Err(RecvError::Closed) = rx.recv().await {
                    return None;
                }
                // Coalesce a burst: drop queued notifications, send the latest state once.
                while rx.try_recv().is_ok() {}
            }
            let data = serde_json::to_string(&feed.snapshot()).unwrap_or_default();
            Some((
                Ok(Event::default().event("status").data(data)),
                (rx, feed, false),
            ))
        });
    Sse::new(stream).keep_alive(KeepAlive::default())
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

    use crate::apply::tests::{Recorder, TempLayout};

    fn app(config_path: &str) -> Router {
        let t = TempLayout::new("app");
        let mut paths = t.paths.clone();
        paths.config = config_path.into();
        router(State::new(paths, Arc::new(Recorder::default())))
    }

    fn app_in(t: &TempLayout) -> Router {
        router(State::new(t.paths.clone(), Arc::new(Recorder::default())))
    }

    #[tokio::test]
    async fn put_applies_then_get_returns_it() {
        let t = TempLayout::new("put");
        let app = app_in(&t);
        let req = Request::put("/api/v1/config")
            .body(Body::from(EXAMPLE))
            .unwrap();
        let (status, body) = call(app.clone(), req).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["applied"], true);
        assert_eq!(body["report"]["restarted"][0], "mosquitto");

        let res = app
            .oneshot(Request::get("/api/v1/config").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let text = res.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(text, EXAMPLE.as_bytes());
    }

    #[tokio::test]
    async fn put_rejects_invalid_without_writing() {
        let t = TempLayout::new("putbad");
        let req = Request::put("/api/v1/config")
            .body(Body::from(EXAMPLE.replace("N0CALL", "nocall")))
            .unwrap();
        let (status, body) = call(app_in(&t), req).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body["errors"][0]["path"], "station.callsign");
        assert!(!t.paths.config.exists());
    }

    #[tokio::test]
    async fn status_snapshot_is_served() {
        let t = TempLayout::new("status");
        let req = Request::get("/api/v1/status").body(Body::empty()).unwrap();
        let (status, body) = call(app_in(&t), req).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["connected"], false);
        assert_eq!(body["last_heard"], serde_json::json!([]));
    }

    #[tokio::test]
    async fn status_stream_sends_snapshot_first() {
        let t = TempLayout::new("sse");
        let res = app_in(&t)
            .oneshot(
                Request::get("/api/v1/status/stream")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.headers()[header::CONTENT_TYPE], "text/event-stream");
        let mut body = res.into_body();
        let frame = body.frame().await.unwrap().unwrap();
        let text = String::from_utf8(frame.into_data().unwrap().to_vec()).unwrap();
        assert!(
            text.starts_with("event: status\ndata: {\"connected\":false"),
            "{text}"
        );
    }

    #[tokio::test]
    async fn apply_points_feed_at_broker() {
        let t = TempLayout::new("broker");
        let state = State::new(t.paths.clone(), Arc::new(Recorder::default()));
        let mut rx = state.broker.subscribe();
        assert!(rx.borrow().is_none());
        let app = router(state);
        let req = Request::put("/api/v1/config")
            .body(Body::from(EXAMPLE))
            .unwrap();
        let (status, _) = call(app, req).await;
        assert_eq!(status, StatusCode::OK);
        // The router (and the sender) is gone after the request; the last
        // value stays readable.
        let target = rx.borrow_and_update().clone().expect("apply set a target");
        assert_eq!(target.host, "127.0.0.1");
        assert_eq!(target.credentials.unwrap().1, "internal-pw");
    }

    #[tokio::test]
    async fn get_without_config_is_404() {
        let t = TempLayout::new("get404");
        let req = Request::get("/api/v1/config").body(Body::empty()).unwrap();
        let (status, _) = call(app_in(&t), req).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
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

#[cfg(test)]
mod coverage_tests;
