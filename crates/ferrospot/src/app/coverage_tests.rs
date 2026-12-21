//! Route cases the first coverage report showed untested (issue #72): bad
//! request bodies, I/O and task failures during an apply, and the status
//! stream following live MQTT events.

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::Request;
use ferrospot_config::model::Mqtt;
use http_body_util::BodyExt as _;
use tower::ServiceExt as _;

use super::*;
use crate::apply::Services;
use crate::apply::tests::{EXAMPLE, Recorder, TempLayout};
use crate::feed::coverage_tests::FakeBroker;

/// The media type the config endpoints require (#73).
const TOML: &str = "application/toml";

const NOT_UTF8: &[u8] = &[0xff, 0xfe, b'x'];

async fn call(app: Router, req: Request<Body>) -> (StatusCode, Vec<u8>) {
    let res = app.oneshot(req).await.unwrap();
    let status = res.status();
    (
        status,
        res.into_body().collect().await.unwrap().to_bytes().to_vec(),
    )
}

fn json(bytes: &[u8]) -> serde_json::Value {
    serde_json::from_slice(bytes).unwrap()
}

fn app_with(t: &TempLayout, services: impl Services + 'static) -> Router {
    router(State::new(t.paths.clone(), Arc::new(services)))
}

#[tokio::test]
async fn schema_is_served() {
    let t = TempLayout::new("schema");
    let req = Request::get("/api/v1/config/schema")
        .body(Body::empty())
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::OK);
    assert!(json(&body)["properties"]["station"].is_object());
}

#[tokio::test]
async fn band_plan_is_served() {
    let t = TempLayout::new("band-plan");
    let req = Request::get("/api/v1/config/band-plan")
        .body(Body::empty())
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::OK);
    let plan = json(&body);
    assert_eq!(plan["itu2"]["name"], "ITU Region 2");
    assert_eq!(
        plan["itu2"]["bands"][2]["default_offset"]["offset_hz"],
        5_000_000
    );
}

#[tokio::test]
async fn non_utf8_bodies_are_rejected() {
    let t = TempLayout::new("utf8");
    for req in [
        Request::post("/api/v1/config/validate")
            .header(header::CONTENT_TYPE, TOML)
            .body(Body::from(NOT_UTF8)),
        Request::put("/api/v1/config")
            .header(header::CONTENT_TYPE, TOML)
            .body(Body::from(NOT_UTF8)),
    ] {
        let (status, body) = call(app_with(&t, Recorder::default()), req.unwrap()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body, b"body must be UTF-8 TOML");
    }
    assert!(!t.paths.config.exists());
}

#[tokio::test]
async fn validate_reports_toml_syntax_errors_without_echoing_values() {
    let t = TempLayout::new("syntax");
    let req = Request::post("/api/v1/config/validate")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(
            "[station]\ncallsign = \"N0CALL\"\npassword = hunter2-secret\n",
        ))
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let body = json(&body);
    assert_eq!(body["valid"], false);
    assert_eq!(body["errors"][0]["path"], "");
    assert!(!body.to_string().contains("hunter2"), "{body}");
}

#[tokio::test]
async fn put_with_a_syntax_error_is_422() {
    let t = TempLayout::new("putsyntax");
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from("[station"))
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(json(&body)["applied"], false);
    assert!(!t.paths.config.exists());
}

#[tokio::test]
async fn unreadable_config_is_500_without_details() {
    let t = TempLayout::new("getdir");
    // A directory where the file should be: reading fails, but not NotFound.
    std::fs::create_dir_all(&t.paths.config).unwrap();
    let req = Request::get("/api/v1/config").body(Body::empty()).unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(
        json(&body),
        serde_json::json!({ "error": "cannot read config" })
    );
}

#[tokio::test]
async fn config_status_reports_an_invalid_file() {
    let t = TempLayout::new("statusbad");
    std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
    std::fs::write(&t.paths.config, EXAMPLE.replace("N0CALL", "nocall")).unwrap();
    let req = Request::get("/api/v1/config/status")
        .body(Body::empty())
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::OK);
    let body = json(&body);
    assert_eq!(body["present"], true);
    assert_eq!(body["valid"], false);
    assert!(body["error"].as_str().unwrap().contains("station.callsign"));
}

#[tokio::test]
async fn apply_io_failure_is_500() {
    let t = TempLayout::new("putio");
    std::fs::remove_file(&t.paths.mqtt_internal_pass).unwrap();
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(EXAMPLE))
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(json(&body)["applied"], false);
    assert!(!t.paths.config.exists());
}

#[tokio::test]
async fn restart_failures_are_reported_with_success() {
    let t = TempLayout::new("putrestart");
    let svc = Recorder {
        fail: Some("dmrgateway"),
        ..Recorder::default()
    };
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(EXAMPLE))
        .unwrap();
    let (status, body) = call(app_with(&t, svc), req).await;
    assert_eq!(status, StatusCode::OK);
    let body = json(&body);
    assert_eq!(body["applied"], true);
    // #73 sanitises restart errors: the detail goes to the log, not the API.
    assert_eq!(
        body["report"]["restart_errors"][0],
        "service restart failed; see server logs"
    );
    assert!(!body.to_string().contains("dmrgateway: down"), "{body}");
}

/// Services whose restart panics, as a bug in a real implementation might.
#[derive(Debug)]
struct Panics;

impl Services for Panics {
    fn restart(&self, _service: &str) -> Result<(), String> {
        panic!("restart panicked (expected by this test)")
    }
}

#[tokio::test]
async fn a_panicking_apply_is_500_and_the_api_keeps_working() {
    let t = TempLayout::new("putpanic");
    let app = app_with(&t, Panics);
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(EXAMPLE))
        .unwrap();
    let (status, body) = call(app.clone(), req).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    // #73 answers a panic with a generic error and no panic message.
    assert_eq!(
        json(&body),
        serde_json::json!({ "applied": false, "error": "internal server error" })
    );
    // The apply lock was released.
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from("[station"))
        .unwrap();
    let (status, _) = call(app, req).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn ui_routes_serve_the_spa_or_say_it_is_missing() {
    let t = TempLayout::new("spa");
    let built = WebAssets::get("index.html").is_some();
    for path in ["/", "/some/client/route"] {
        let req = Request::get(path).body(Body::empty()).unwrap();
        let (status, body) = call(app_with(&t, Recorder::default()), req).await;
        if built {
            assert_eq!(status, StatusCode::OK, "{path}");
        } else {
            assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
            assert_eq!(body, b"web UI not built");
        }
    }
}

#[tokio::test]
async fn status_stream_follows_live_events() {
    let t = TempLayout::new("ssefollow");
    let broker = FakeBroker::start().await;
    let state = State::new(t.paths.clone(), Arc::new(Recorder::default()));
    state.broker.send_replace(Some(BrokerTarget::from_config(
        &Mqtt::Embedded,
        broker.port,
        None,
    )));
    let feed = Arc::clone(&state.feed);
    tokio::spawn(crate::feed::run(
        Arc::clone(&feed),
        state.broker.subscribe(),
    ));
    let app = router(state);

    // Keep `app` (and the broker sender in its state) alive: dropping the
    // sender stops the feed.
    let res = app
        .clone()
        .oneshot(
            Request::get("/api/v1/status/stream")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let mut body = res.into_body();
    crate::feed::coverage_tests::wait_for(&feed, |s| s.connected).await;
    broker.publish(
        "mmdvm-host/json",
        br#"{"DMR":{"timestamp":"t","action":"start","slot":1,"src_id":7,"dst_id":91,"group":"yes"}}"#,
    );
    let found = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let frame = body.frame().await.unwrap().unwrap();
            let Ok(data) = frame.into_data() else {
                continue;
            };
            let text = String::from_utf8(data.to_vec()).unwrap();
            if text.contains("\"to\":\"TG 91\"") {
                return text;
            }
        }
    })
    .await
    .unwrap();
    assert!(found.starts_with("event: status\ndata: "), "{found}");
    drop(app);
}

/// The resource check (scripts/resource-check.sh) PUTs a config padded with
/// comments to exactly the body limit; that size must still be accepted.
#[tokio::test]
async fn a_config_of_exactly_the_body_limit_is_accepted() {
    let t = TempLayout::new("putlimit");
    let mut body = EXAMPLE.to_owned();
    while body.len() < CONFIG_BODY_LIMIT {
        body.push_str("# padding ........................................\n");
    }
    body.truncate(CONFIG_BODY_LIMIT);
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(body))
        .unwrap();
    let (status, body) = call(app_with(&t, Recorder::default()), req).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    assert_eq!(json(&body)["applied"], true);
}

/// #191: a config that loads but never identifies the station is valid, with
/// a warning, on both the status and the validate endpoint.
#[tokio::test]
async fn station_identification_off_is_a_warning_not_an_error() {
    let t = TempLayout::new("cw-id-warning");
    let off = EXAMPLE.replace(
        "[station.cw_id]\nenabled = true",
        "[station.cw_id]\nenabled = false",
    );
    assert_ne!(off, EXAMPLE);
    std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
    std::fs::write(&t.paths.config, &off).unwrap();
    let status = Request::get("/api/v1/config/status")
        .body(Body::empty())
        .unwrap();
    let validate = Request::post("/api/v1/config/validate")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(off))
        .unwrap();
    for req in [status, validate] {
        let (code, body) = call(app_with(&t, Recorder::default()), req).await;
        assert_eq!(code, StatusCode::OK);
        let body = json(&body);
        assert_eq!(body["valid"], true);
        assert_eq!(body["warnings"][0]["path"], "station.cw_id.enabled");
        let message = body["warnings"][0]["message"].as_str().unwrap();
        assert!(
            message.starts_with("Station identification is off"),
            "{message}"
        );
    }
}

/// #192: `validate` refuses a startup that matches no reflector, like an
/// apply; `status` only warns about one already on disk (NFR-12), and
/// either warns when the host file is missing.
#[tokio::test]
async fn ysf_startup_is_checked_against_the_host_file() {
    use crate::apply::coverage_tests::{HOSTS, with_startup, write_hosts};
    let t = TempLayout::new("ysf-startup-api");
    let unknown = with_startup("KCWide");
    std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
    std::fs::write(&t.paths.config, &unknown).unwrap();
    let validate = |text: String| {
        Request::post("/api/v1/config/validate")
            .header(header::CONTENT_TYPE, TOML)
            .body(Body::from(text))
            .unwrap()
    };
    let status = || {
        Request::get("/api/v1/config/status")
            .body(Body::empty())
            .unwrap()
    };
    let app = || app_with(&t, Recorder::default());

    // No host file yet: valid, with a warning that it can't be checked.
    for req in [validate(unknown.clone()), status()] {
        let (code, body) = call(app(), req).await;
        assert_eq!(code, StatusCode::OK);
        let body = json(&body);
        assert_eq!(body["warnings"][0]["path"], "ysf.startup");
        assert!(
            body["warnings"][0]["message"]
                .as_str()
                .unwrap()
                .contains("can't be checked")
        );
    }

    write_hosts(&t, HOSTS);
    let (code, body) = call(app(), validate(unknown)).await;
    assert_eq!(code, StatusCode::UNPROCESSABLE_ENTITY);
    let body = json(&body);
    assert_eq!(body["errors"][0]["path"], "ysf.startup");
    assert!(
        body["errors"][0]["message"]
            .as_str()
            .unwrap()
            .ends_with("Did you mean US-KCWide?")
    );

    let (code, body) = call(app(), status()).await;
    assert_eq!(code, StatusCode::OK);
    let body = json(&body);
    assert_eq!(body["valid"], true);
    assert_eq!(body["warnings"][0]["path"], "ysf.startup");
    assert!(
        body["warnings"][0]["message"]
            .as_str()
            .unwrap()
            .ends_with("Did you mean US-KCWide?")
    );

    let (code, body) = call(app(), validate(with_startup("US-KCWide"))).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(json(&body)["warnings"], serde_json::json!([]));
}
