//! `POST /api/v1/services/{name}/restart` (#112 part A): restart one
//! supervised service, so a stuck gateway on a headless Pi can be restarted
//! from a browser (NFR-1, NFR-11).
//!
//! Only the services the apply manages (`apply::MANAGED`) can be named; any
//! other name is `404` and restarts nothing. A service that is off (its mode
//! disabled) may be named too: s6 leaves a down service down. The restart
//! takes the apply lock, so it never runs during a config apply, and is
//! refused (`503`) while the server shuts down. Signed in only, with the CSRF
//! token, like every change (`auth::policy::ROUTES`). A failed restart is
//! `502` with a fixed message; the supervisor's error goes to the log only.

use std::sync::Arc;

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State as AxState};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::json;

use super::State;

pub(super) const PATH: &str = "/api/v1/services/{name}/restart";

const UNKNOWN: &str = "This hotspot has no service by that name.";
const SHUTTING_DOWN: &str = "The hotspot is shutting down, so nothing was restarted.";
const FAILED: &str = "The service didn't restart; see the server log.";

fn refuse(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// The managed service called `name`, if there is one.
fn managed(name: &str) -> Option<&'static str> {
    crate::apply::MANAGED
        .iter()
        .map(|(_, service)| *service)
        .find(|service| *service == name)
}

pub(super) async fn handler(
    AxState(state): AxState<Arc<State>>,
    name: Result<Path<String>, PathRejection>,
    headers: HeaderMap,
) -> Response {
    let Some(service) = name.ok().and_then(|Path(name)| managed(&name)) else {
        return refuse(StatusCode::NOT_FOUND, UNKNOWN);
    };
    let user = crate::auth::http::current_session(&state.auth, &headers)
        .map_or_else(|| "unknown".to_owned(), |s| s.identity.username);
    tracing::info!(service, user, "service restart requested");
    // Never while an apply writes files and restarts services.
    let _guard = state.apply_lock.lock().await;
    if *state.shutdown.borrow() {
        return refuse(StatusCode::SERVICE_UNAVAILABLE, SHUTTING_DOWN);
    }
    let st = Arc::clone(&state);
    let result = tokio::task::spawn_blocking(move || st.services.restart(service))
        .await
        .unwrap_or_else(|e| Err(e.to_string()));
    match result {
        Ok(()) => Json(json!({ "restarted": service })).into_response(),
        Err(error) => {
            tracing::warn!(service, %error, "service restart failed");
            refuse(StatusCode::BAD_GATEWAY, FAILED)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt as _;
    use tower::ServiceExt as _;

    use super::*;
    use crate::apply::tests::{Recorder, TempLayout};

    fn post(path: &str) -> Request<Body> {
        Request::post(path).body(Body::empty()).unwrap()
    }

    async fn call(app: axum::Router, req: Request<Body>) -> (StatusCode, serde_json::Value) {
        let res = app.oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or_default())
    }

    fn app(t: &TempLayout, services: &Arc<Recorder>) -> axum::Router {
        super::super::router(State::new(t.paths.clone(), services.clone()))
    }

    #[tokio::test]
    async fn each_managed_service_restarts_once_by_name() {
        let t = TempLayout::new("restart-ok");
        for (_, name) in crate::apply::MANAGED {
            let rec = Arc::new(Recorder::default());
            let path = format!("/api/v1/services/{name}/restart");
            let (status, body) = call(app(&t, &rec), post(&path)).await;
            assert_eq!(status, StatusCode::OK, "{name}");
            assert_eq!(body, json!({ "restarted": name }));
            assert_eq!(*rec.restarted.lock().unwrap(), [*name]);
        }
    }

    #[tokio::test]
    async fn other_names_are_404_and_restart_nothing() {
        let t = TempLayout::new("restart-unknown");
        let rec = Arc::new(Recorder::default());
        for path in [
            "/api/v1/services/ferrospot/restart",
            "/api/v1/services/MMDVM-Host.ini/restart",
            "/api/v1/services/mqtt-mode/restart",
            "/api/v1/services/MMDVM-HOST/restart",
            "/api/v1/services/../restart",
            "/api/v1/services/%2e%2e/restart",
            "/api/v1/services/mmdvm-host%2F..%2Fx/restart",
            "/api/v1/services/mmdvm-host/../x/restart",
            "/api/v1/services/mmdvm-host%00/restart",
            "/api/v1/services/%ff/restart",
            "/api/v1/services//restart",
            "/api/v1/services/restart",
        ] {
            let (status, _) = call(app(&t, &rec), post(path)).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
        }
        assert!(rec.restarted.lock().unwrap().is_empty());
        // The handler itself, for a path the router can't produce.
        let state = Arc::new(State::new(t.paths.clone(), rec.clone()));
        let res = handler(AxState(state), Ok(Path(String::new())), HeaderMap::new()).await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert!(rec.restarted.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_failed_restart_is_502_without_the_supervisors_words() {
        let t = TempLayout::new("restart-fail");
        let rec = Arc::new(Recorder {
            fail: Some("dmrgateway"),
            ..Recorder::default()
        });
        let (status, body) = call(app(&t, &rec), post("/api/v1/services/dmrgateway/restart")).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert_eq!(body, json!({ "error": FAILED }));
        assert!(!body.to_string().contains("down"), "{body}");
    }

    /// A supervisor whose restart panics, so the blocking task fails.
    #[derive(Debug)]
    struct Panics;

    impl crate::apply::Services for Panics {
        fn restart(&self, _service: &str) -> Result<(), String> {
            panic!("the supervisor panicked");
        }
    }

    #[tokio::test]
    async fn a_restart_that_panics_is_502_too() {
        let t = TempLayout::new("restart-panic");
        let app = super::super::router(State::new(t.paths.clone(), Arc::new(Panics)));
        let (status, body) = call(app, post("/api/v1/services/mmdvm-host/restart")).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert_eq!(body, json!({ "error": FAILED }));
    }

    #[tokio::test]
    async fn shutting_down_is_503_and_restarts_nothing() {
        let t = TempLayout::new("restart-shutdown");
        let rec = Arc::new(Recorder::default());
        let (tx, rx) = tokio::sync::watch::channel(false);
        let state = State::with_shutdown(
            t.paths.clone(),
            rec.clone(),
            rx,
            crate::auth::Auth::for_tests(),
        );
        tx.send(true).unwrap();
        let app = super::super::router(state);
        let (status, body) = call(app, post("/api/v1/services/mmdvm-host/restart")).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body, json!({ "error": SHUTTING_DOWN }));
        assert!(rec.restarted.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_restart_waits_for_a_running_apply() {
        let t = TempLayout::new("restart-lock");
        let rec = Arc::new(Recorder::default());
        let state = Arc::new(State::new(t.paths.clone(), rec.clone()));
        let guard = state.apply_lock.lock().await;
        let task = tokio::spawn(handler(
            AxState(Arc::clone(&state)),
            Ok(Path("ysfgateway".to_owned())),
            HeaderMap::new(),
        ));
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!task.is_finished(), "it waits for the apply lock");
        assert!(rec.restarted.lock().unwrap().is_empty());
        drop(guard);
        let res = tokio::time::timeout(Duration::from_secs(2), task)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(*rec.restarted.lock().unwrap(), ["ysfgateway"]);
    }
}
