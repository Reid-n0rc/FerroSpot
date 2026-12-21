//! API security paths from #73 that its coverage audit found untested
//! (issue #104): the status stream after its first event, the `Host`,
//! `Origin` and `Content-Type` checks' odd inputs, and the sanitised errors.

use std::pin::Pin;
use std::sync::Arc;
use std::task::Poll;
use std::time::Duration;

use axum::body::{Body, HttpBody as _};
use axum::http::Request;
use http_body_util::BodyExt as _;
use tower::ServiceExt as _;

use super::*;
use crate::apply::tests::{EXAMPLE, Recorder, TempLayout};
use crate::feed::coverage_tests::set_mode;
use crate::host::Allowlist;

const TOML: &str = "application/toml";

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

fn app_in(t: &TempLayout) -> Router {
    router(State::new(t.paths.clone(), Arc::new(Recorder::default())))
}

/// The router behind the default `Host` allowlist for 127.0.0.1:8080, as
/// `main` serves it.
fn app_behind_host_check(t: &TempLayout) -> Router {
    let allow = Allowlist::new("127.0.0.1:8080".parse().unwrap(), "");
    app_in(t).layer(middleware::from_fn_with_state(
        Arc::new(allow),
        crate::host::check,
    ))
}

// --- Status stream (SSE) after the first event ---------------------------

fn stream_request() -> Request<Body> {
    Request::get("/api/v1/status/stream")
        .body(Body::empty())
        .unwrap()
}

/// The next `status` event (skipping heartbeats); `None` once the stream
/// has ended.
async fn next_event(body: &mut Body) -> Option<String> {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let frame = body.frame().await?.unwrap();
            let Ok(data) = frame.into_data() else {
                continue;
            };
            let text = String::from_utf8(data.to_vec()).unwrap();
            if text.starts_with("event: status\n") {
                return Some(text);
            }
        }
    })
    .await
    .expect("the status stream neither sent an event nor ended")
}

/// Poll the stream once, with this task's waker: it must have nothing to
/// send and be waiting for a change or for shutdown.
async fn assert_waiting(body: &mut Body) {
    std::future::poll_fn(|cx| {
        let poll = Pin::new(&mut *body).poll_frame(cx);
        assert!(poll.is_pending(), "the stream sent more: {poll:?}");
        Poll::Ready(())
    })
    .await;
}

#[tokio::test]
async fn status_stream_delivers_changes_and_coalesces_bursts() {
    let t = TempLayout::new("sse-burst");
    let state = State::new(t.paths.clone(), Arc::new(Recorder::default()));
    let feed = Arc::clone(&state.feed);
    // Keep `app` alive: its state holds the shutdown sender.
    let app = router(state);
    let mut body = app
        .clone()
        .oneshot(stream_request())
        .await
        .unwrap()
        .into_body();
    let first = next_event(&mut body).await.unwrap();
    assert!(!first.contains("\"mode\""), "{first}");
    assert_waiting(&mut body).await;

    // A change after the first event is delivered.
    set_mode(&feed, "one");
    let one = next_event(&mut body).await.unwrap();
    assert!(one.contains("\"mode\":\"one\""), "{one}");
    assert_waiting(&mut body).await;

    // A short burst is sent once, with the latest state.
    for i in 0..5 {
        set_mode(&feed, &format!("short-{i}"));
    }
    let short = next_event(&mut body).await.unwrap();
    assert!(short.contains("\"mode\":\"short-4\""), "{short}");
    assert_waiting(&mut body).await;

    // A burst longer than the channel (64): the receiver lags, then drains
    // the 64 queued notifications, exactly the SSE_COALESCE_MAX cap.
    const { assert!(SSE_COALESCE_MAX == 64) };
    for i in 0..200 {
        set_mode(&feed, &format!("long-{i}"));
    }
    let long = next_event(&mut body).await.unwrap();
    assert!(long.contains("\"mode\":\"long-199\""), "{long}");
    assert_waiting(&mut body).await;

    // And the stream keeps following changes.
    set_mode(&feed, "after");
    let after = next_event(&mut body).await.unwrap();
    assert!(after.contains("\"mode\":\"after\""), "{after}");
    drop(app);
}

#[tokio::test]
async fn status_stream_waiting_for_a_change_ends_on_shutdown() {
    let t = TempLayout::new("sse-wait-shutdown");
    let (tx, rx) = watch::channel(false);
    let app = router(State::with_shutdown(
        t.paths.clone(),
        Arc::new(Recorder::default()),
        rx,
        crate::auth::Auth::for_tests(),
    ));
    let mut body = app
        .clone()
        .oneshot(stream_request())
        .await
        .unwrap()
        .into_body();
    assert!(next_event(&mut body).await.is_some());
    // The stream is now parked in its select. A wake-up that is not a
    // shutdown keeps it open (it sends the current state again)...
    assert_waiting(&mut body).await;
    tx.send(false).unwrap();
    assert!(next_event(&mut body).await.is_some());
    // ...and shutdown wakes it and ends it.
    assert_waiting(&mut body).await;
    tx.send(true).unwrap();
    assert_eq!(next_event(&mut body).await, None);
    drop(app);
}

#[tokio::test]
async fn status_stream_ends_cleanly_when_the_shutdown_channel_closes() {
    let t = TempLayout::new("sse-closed");
    let (tx, rx) = watch::channel(false);
    let app = router(State::with_shutdown(
        t.paths.clone(),
        Arc::new(Recorder::default()),
        rx,
        crate::auth::Auth::for_tests(),
    ));
    let mut body = app
        .clone()
        .oneshot(stream_request())
        .await
        .unwrap()
        .into_body();
    assert!(next_event(&mut body).await.is_some());
    assert_waiting(&mut body).await;
    drop(tx);
    assert_eq!(next_event(&mut body).await, None);
    drop(app);
}

// --- Host, Origin, Sec-Fetch-Site and Content-Type checks ----------------

#[tokio::test]
async fn non_utf8_host_is_400() {
    let t = TempLayout::new("host-obs-text");
    let req = Request::get("/api/v1/health")
        .header(
            header::HOST,
            HeaderValue::from_bytes(b"caf\xe9.example:8080").unwrap(),
        )
        .body(Body::empty())
        .unwrap();
    let (status, body) = call(app_behind_host_check(&t), req).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        json(&body),
        serde_json::json!({ "error": "invalid Host header" })
    );
}

#[test]
fn origins_with_other_schemes_or_unsplittable_hosts_do_not_match() {
    let local = Authority {
        host: "127.0.0.1".to_owned(),
        port: Some(8080),
    };
    for origin in ["ftp://127.0.0.1:8080", "ws://127.0.0.1:8080", "file://x"] {
        assert_eq!(parse_origin(origin), None, "{origin}");
        assert!(!origin_matches(origin, &local, None), "{origin}");
    }
    for origin in ["http://[bad]", "http://[bad]:8080", "http://127.0.0.1:port"] {
        assert!(parse_origin(origin).is_some(), "{origin}");
        assert!(!origin_matches(origin, &local, None), "{origin}");
    }
}

#[tokio::test]
async fn api_rejects_origins_with_other_schemes_or_unsplittable_hosts() {
    let t = TempLayout::new("origin-odd");
    for origin in ["ftp://127.0.0.1:8080", "http://[bad]"] {
        let req = Request::get("/api/v1/health")
            .header(header::HOST, "127.0.0.1:8080")
            .header(header::ORIGIN, origin)
            .body(Body::empty())
            .unwrap();
        let (status, _) = call(app_behind_host_check(&t), req).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{origin}");
    }
}

#[tokio::test]
async fn cross_site_headers_on_ui_paths_pass_through() {
    let t = TempLayout::new("ui-cross-site");
    // `/apiary` shares the prefix but is not under `/api/`.
    for path in ["/", "/some/client/route", "/apiary"] {
        let plain = Request::get(path)
            .header(header::HOST, "127.0.0.1:8080")
            .body(Body::empty())
            .unwrap();
        let (expected, _) = call(app_behind_host_check(&t), plain).await;
        let cross = Request::get(path)
            .header(header::HOST, "127.0.0.1:8080")
            .header("sec-fetch-site", "cross-site")
            .header(header::ORIGIN, "https://evil.example")
            .body(Body::empty())
            .unwrap();
        let (status, _) = call(app_behind_host_check(&t), cross).await;
        assert_ne!(status, StatusCode::FORBIDDEN, "{path}");
        assert_eq!(status, expected, "{path}");
    }
}

#[test]
fn toml_content_type_must_be_a_single_utf8_value() {
    let mut one = HeaderMap::new();
    one.append(header::CONTENT_TYPE, HeaderValue::from_static(TOML));
    assert!(is_toml_content_type(&one));

    let mut twice = one.clone();
    twice.append(header::CONTENT_TYPE, HeaderValue::from_static(TOML));
    assert!(!is_toml_content_type(&twice));

    let mut not_utf8 = HeaderMap::new();
    not_utf8.append(
        header::CONTENT_TYPE,
        HeaderValue::from_bytes(b"application/toml; charset=\xff").unwrap(),
    );
    assert!(!is_toml_content_type(&not_utf8));
}

#[tokio::test]
async fn config_writes_with_a_duplicate_or_non_utf8_content_type_are_415() {
    let t = TempLayout::new("ctype-odd");
    for (method, path) in [
        (Method::PUT, "/api/v1/config"),
        (Method::POST, "/api/v1/config/validate"),
    ] {
        let duplicate = Request::builder()
            .method(method.clone())
            .uri(path)
            .header(header::CONTENT_TYPE, TOML)
            .header(header::CONTENT_TYPE, TOML)
            .body(Body::from(EXAMPLE))
            .unwrap();
        let not_utf8 = Request::builder()
            .method(method.clone())
            .uri(path)
            .header(
                header::CONTENT_TYPE,
                HeaderValue::from_bytes(b"application/toml; charset=\xff").unwrap(),
            )
            .body(Body::from(EXAMPLE))
            .unwrap();
        for req in [duplicate, not_utf8] {
            let (status, _) = call(app_in(&t), req).await;
            assert_eq!(
                status,
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "{method} {path}"
            );
        }
    }
    assert!(!t.paths.config.exists());
}

thread_local! {
    /// This thread's captured log output; `None` when not capturing.
    static CAPTURED: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
}

/// Writes log output to [`CAPTURED`] of the logging thread, or nowhere.
struct ThreadCapture;

impl std::io::Write for ThreadCapture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        CAPTURED.with_borrow_mut(|c| {
            if let Some(c) = c {
                c.extend_from_slice(buf);
            }
        });
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Capture this thread's log output from now on. A process-wide subscriber
/// writing per thread, not a scoped one: with a scoped subscriber, a test on
/// another thread that reaches a log call first caches it as disabled.
pub(crate) fn capture_logs() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        tracing::subscriber::set_global_default(
            tracing_subscriber::fmt()
                .with_writer(|| ThreadCapture)
                .with_ansi(false)
                .finish(),
        )
        .expect("no other test sets a global subscriber");
    });
    // Re-enable log calls registered before the subscriber was set.
    tracing::callsite::rebuild_interest_cache();
    CAPTURED.set(Some(Vec::new()));
}

/// This thread's log output since the last call.
pub(crate) fn take_logs() -> String {
    let bytes = CAPTURED.with_borrow_mut(|c| c.replace(Vec::new()).unwrap_or_default());
    String::from_utf8(bytes).unwrap()
}

#[tokio::test]
async fn rejected_requests_are_logged_with_the_reason() {
    capture_logs();
    let t = TempLayout::new("logged");
    let get = |uri: &str| Request::get(uri).header(header::HOST, "127.0.0.1:8080");
    let cases = [
        (
            get("/api/v1/health").header(header::HOST, "127.0.0.1:8080"),
            StatusCode::BAD_REQUEST,
            "rejected request with duplicate Host headers",
        ),
        (
            Request::get("/api/v1/health")
                .header(header::HOST, HeaderValue::from_bytes(b"caf\xe9").unwrap()),
            StatusCode::BAD_REQUEST,
            "rejected request with invalid Host header",
        ),
        (
            get("http://localhost:8080/api/v1/health"),
            StatusCode::BAD_REQUEST,
            "rejected request with mismatched Host header and URI authority",
        ),
        (
            Request::get("/api/v1/health").header(header::HOST, "evil.example:8080"),
            StatusCode::FORBIDDEN,
            "rejected request with unexpected Host header",
        ),
        (
            get("/api/v1/health").header("sec-fetch-site", "cross-site"),
            StatusCode::FORBIDDEN,
            "rejected API request with disallowed Sec-Fetch-Site",
        ),
        (
            get("/api/v1/health").header(header::ORIGIN, "https://evil.example"),
            StatusCode::FORBIDDEN,
            "rejected API request with disallowed Origin header",
        ),
    ];
    for (req, status, message) in cases {
        let (got, _) = call(app_behind_host_check(&t), req.body(Body::empty()).unwrap()).await;
        assert_eq!(got, status, "{message}");
        let logged = take_logs();
        assert!(logged.contains(message), "{message}: {logged:?}");
        assert!(logged.contains("/api/v1/health"), "{logged:?}");
    }
}

// --- Config status and sanitised apply errors ----------------------------

#[tokio::test]
async fn config_status_of_a_valid_file_is_present_and_valid() {
    let t = TempLayout::new("status-valid");
    std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
    std::fs::write(&t.paths.config, EXAMPLE).unwrap();
    let req = Request::get("/api/v1/config/status")
        .body(Body::empty())
        .unwrap();
    let (status, body) = call(app_in(&t), req).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        json(&body),
        serde_json::json!({ "present": true, "valid": true, "warnings": [] })
    );
}

#[tokio::test]
async fn render_failure_is_500_without_details() {
    let t = TempLayout::new("put-render");
    // A control character inside the broker password: the INI writer refuses
    // it (key injection), so rendering fails after validation passed.
    std::fs::write(&t.paths.mqtt_internal_pass, "secret\u{1}pw\n").unwrap();
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(EXAMPLE))
        .unwrap();
    let (status, body) = call(app_in(&t), req).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(
        json(&body),
        serde_json::json!({
            "applied": false,
            "error": "failed to render configuration; see server logs",
        })
    );
    assert!(!t.paths.config.exists());
    assert!(!t.paths.rendered_dir.join("MMDVM-Host.ini").exists());
}

// --- Event streams through reverse proxies (#205) ----------------------------

#[tokio::test]
async fn event_streams_ask_proxies_not_to_buffer_or_cache() {
    let t = TempLayout::new("sse-proxy-headers");
    for path in ["/api/v1/status/stream", crate::stream::PATH] {
        let res = app_in(&t)
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK, "{path}");
        assert_eq!(res.headers()["x-accel-buffering"], "no", "{path}");
        let cache = res.headers()[header::CACHE_CONTROL].to_str().unwrap();
        assert!(cache.contains("no-cache"), "{path}: {cache}");
    }
    // Other API answers don't carry it.
    let res = app_in(&t)
        .oneshot(Request::get("/api/v1/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert!(res.headers().get("x-accel-buffering").is_none());
}

#[tokio::test]
async fn any_event_stream_gets_the_stream_headers() {
    // A route the path list doesn't name, answering with an event stream.
    let app = Router::new()
        .route(
            "/api/v1/other-stream",
            get(|| async { ([(header::CONTENT_TYPE, "text/event-stream")], "data: x\n\n") }),
        )
        .layer(middleware::from_fn_with_state(
            Arc::new(csp::Csp::new(None)),
            security_headers,
        ));
    let res = app
        .oneshot(
            Request::get("/api/v1/other-stream")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.headers()["x-accel-buffering"], "no");
    assert_eq!(
        res.headers()[header::CACHE_CONTROL],
        "no-cache, no-transform"
    );
    assert!(res.headers().get(header::PRAGMA).is_none());
}

// --- The CSP and the map's tile server (decision 95, #176) ----------------

async fn csp_of(app: Router) -> String {
    let req = Request::get("/").body(Body::empty()).unwrap();
    let res = app.oneshot(req).await.unwrap();
    res.headers()[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap()
        .to_owned()
}

#[tokio::test]
async fn the_csp_allows_the_configured_tile_server_and_follows_an_apply() {
    let t = TempLayout::new("csp-map");
    // No config: no map, the plain policy.
    assert_eq!(csp_of(app_in(&t)).await, CSP_HEADER_VALUE);
    // The example config leaves `[web.map]` at its defaults: OpenStreetMap.
    std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
    std::fs::write(&t.paths.config, EXAMPLE).unwrap();
    let state = Arc::new(State::new(t.paths.clone(), Arc::new(Recorder::default())));
    assert!(
        state
            .csp
            .get()
            .to_str()
            .unwrap()
            .contains("img-src 'self' data: https://tile.openstreetmap.org;")
    );
    // An apply that turns the map off drops the origin from every response.
    let off = format!("{EXAMPLE}\n[web.map]\nenabled = false\n");
    let app = router(State::new(t.paths.clone(), Arc::new(Recorder::default())));
    let req = Request::put("/api/v1/config")
        .header(header::CONTENT_TYPE, TOML)
        .body(Body::from(off))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(csp_of(app).await, CSP_HEADER_VALUE);
}
