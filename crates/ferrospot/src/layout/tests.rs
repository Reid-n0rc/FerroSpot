//! Layouts: the checks on a body, the files, and the routes through the
//! router with real sessions (the policy rows of #296).

use std::os::unix::fs::PermissionsExt as _;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use http_body_util::BodyExt as _;
use serde_json::{Value, json};
use tower::ServiceExt as _;

use super::*;
use crate::app::router;
use crate::apply::tests::{Recorder, TempLayout};
use crate::auth::{Auth, Identity, LocalAccounts, PasswordParams};

const PW: &str = "correct horse battery";

fn full() -> Value {
    json!({
        "version": 2,
        "desktop": {
            "items": [
                { "id": "activity", "x": 0, "y": 0, "w": 6, "h": 17 },
                { "id": "now", "x": 6, "y": 0, "w": 6, "h": 13 },
                { "id": "m17-messages", "x": 6, "y": 13, "w": 6, "h": 8 },
            ],
            "hidden": ["health"],
        },
        "desktop_narrow": {
            "items": [{ "id": "now", "x": 0, "y": 0, "w": 8, "h": 500 }],
            "hidden": [],
        },
        "tablet": { "pages": [["now", "activity"], ["radio", "satellites"]], "hidden": ["services"] },
        "phone": { "pages": [["activity"], ["now"]], "hidden": [] },
        "folded": { "collapsed": ["health", "future-card"] },
    })
}

/// A layout saved before #426: the desktop grid's order only.
fn full_v1() -> Value {
    json!({
        "version": 1,
        "desktop": {
            "order": ["activity", "now", "satellites", "radio", "modes", "networks", "services", "health"],
            "hidden": ["health", "m17-messages"],
        },
        "desktop_narrow": null,
        "tablet": { "pages": [["now", "activity"], ["radio", "satellites"]], "hidden": ["services"] },
        "phone": { "pages": [["activity"], ["now"]], "hidden": [] },
        "folded": { "collapsed": ["health", "future-card"] },
    })
}

fn err_of(v: Value) -> String {
    parse(v).unwrap_err()
}

#[test]
fn a_full_layout_with_unknown_cards_is_accepted_as_it_is() {
    let doc = parse(full()).unwrap();
    // Ids this build doesn't know keep their places.
    let items = doc.desktop.as_ref().unwrap().items.as_ref().unwrap();
    assert_eq!(items[2].id, "m17-messages");
    assert_eq!(serde_json::to_value(&doc).unwrap(), full());
    assert_eq!(parse_new(full()), Ok(doc));
    // A version 1 file still reads, as it is.
    let old = parse(full_v1()).unwrap();
    assert_eq!(
        old.desktop.as_ref().unwrap().order.as_ref().unwrap()[2],
        "satellites"
    );
    assert_eq!(serde_json::to_value(&old).unwrap(), full_v1());
    // Everything but the version may be left out or null: the defaults.
    let bare = parse(json!({ "version": 2, "desktop": null })).unwrap();
    assert_eq!(
        bare,
        Doc {
            version: 2,
            desktop: None,
            desktop_narrow: None,
            tablet: None,
            phone: None,
            folded: None,
        }
    );
    assert_eq!(
        serde_json::to_value(&bare).unwrap(),
        json!({ "version": 2, "desktop": null, "desktop_narrow": null, "tablet": null, "phone": null, "folded": null })
    );
    let folded = parse(json!({ "version": 2, "folded": { "open_on_problems": [] } })).unwrap();
    assert_eq!(
        serde_json::to_value(folded.folded).unwrap(),
        json!({ "open_on_problems": [] })
    );
}

#[test]
fn other_versions_and_shapes_are_refused() {
    assert!(err_of(json!({})).contains("needs \"version\": 2"));
    for v in [json!(3), json!("2"), json!(0), json!(1.5), json!(null)] {
        let e = err_of(json!({ "version": v }));
        assert!(e.contains("is not supported"), "{v}: {e}");
    }
    assert!(
        err_of(json!({ "version": 1, "watch": {} })).starts_with("Not a layout: unknown field")
    );
    assert!(err_of(json!({ "version": 1, "desktop": { "order": [] } })).contains("missing field"));
    assert!(
        err_of(json!({ "version": 1, "phone": { "pages": "now", "hidden": [] } }))
            .contains("Not a layout")
    );
    assert!(
        err_of(json!({ "version": 1, "folded": { "collapsed": [1] } })).contains("Not a layout")
    );
}

#[test]
fn version_2_grids_keep_cells_and_version_1_grids_an_order() {
    let grid = |version: u64, grid: Value| json!({ "version": version, "desktop": grid });
    let cell = |id: &str, x: u32, y: u32, w: u32, h: u32| json!({ "id": id, "x": x, "y": y, "w": w, "h": h });
    let items = |cells: Value| json!({ "items": cells, "hidden": [] });
    // Each kind in its own version only.
    assert_eq!(
        err_of(grid(2, json!({ "order": [], "hidden": [] }))),
        "desktop: version 2 keeps \"items\"."
    );
    assert_eq!(
        err_of(grid(2, json!({ "items": [], "order": [], "hidden": [] }))),
        "desktop: version 2 keeps \"items\"."
    );
    assert_eq!(
        err_of(grid(1, items(json!([])))),
        "desktop: version 1 keeps \"order\"."
    );
    assert_eq!(
        err_of(grid(1, json!({ "hidden": [] }))),
        "desktop: version 1 keeps \"order\"."
    );
    let narrow_v1 = json!({ "version": 1, "desktop_narrow": items(json!([])) });
    assert_eq!(err_of(narrow_v1), "desktop_narrow needs version 2.");
    // Cells: whole numbers from 0 to MAX_CELL, at least one cell wide and high.
    assert!(
        parse(grid(
            2,
            items(json!([
                cell("now", 0, 0, 1, 1),
                cell("x", 500, 500, 500, 500)
            ]))
        ))
        .is_ok()
    );
    for bad in [
        cell("now", 0, 0, 0, 1),
        cell("now", 0, 0, 1, 0),
        cell("now", 501, 0, 1, 1),
        cell("now", 0, 0, 1, 501),
    ] {
        let e = err_of(grid(2, items(json!([bad]))));
        assert_eq!(
            e,
            "desktop.items: \"now\" needs a cell of 0 to 500, at least 1 wide and high."
        );
    }
    for bad in [
        json!({ "id": "now", "x": -1, "y": 0, "w": 1, "h": 1 }),
        json!({ "id": "now", "x": 0.5, "y": 0, "w": 1, "h": 1 }),
        json!({ "id": "now", "x": 0, "y": 0, "w": 1 }),
        json!({ "id": "now", "x": 0, "y": 0, "w": 1, "h": 1, "z": 1 }),
    ] {
        assert!(err_of(grid(2, items(json!([bad])))).starts_with("Not a layout"));
    }
    // Ids as in every list, in the narrow grid too.
    let e = err_of(grid(
        2,
        items(json!([cell("now", 0, 0, 1, 1), cell("now", 1, 0, 1, 1)])),
    ));
    assert_eq!(e, "desktop.items: \"now\" is listed twice.");
    let e =
        err_of(json!({ "version": 2, "desktop_narrow": items(json!([cell("Now", 0, 0, 1, 1)])) }));
    assert!(
        e.starts_with("desktop_narrow.items: \"Now\" is not a card id"),
        "{e}"
    );
    let e =
        err_of(json!({ "version": 2, "desktop_narrow": { "items": [], "hidden": ["a", "a"] } }));
    assert_eq!(e, "desktop_narrow.hidden: \"a\" is listed twice.");
    // A PUT takes version 2 only.
    assert_eq!(
        parse_new(full_v1()).unwrap_err(),
        "Layout version 1 is from an older dashboard; reload the page, then save again."
    );
}

#[test]
fn card_ids_are_checked_for_shape_and_listed_once() {
    let grid = |order: Value, hidden: Value| json!({ "version": 1, "desktop": { "order": order, "hidden": hidden } });
    for bad in [
        "",
        "Now",
        "now card",
        "../x",
        "now\n",
        "é",
        &"a".repeat(MAX_ID_LEN + 1),
    ] {
        let e = err_of(grid(json!([bad]), json!([])));
        assert!(e.starts_with("desktop.order: \""), "{bad:?}: {e}");
        assert!(e.contains("is not a card id"), "{bad:?}: {e}");
    }
    assert!(parse(grid(json!(["a".repeat(MAX_ID_LEN), "x-1"]), json!([]))).is_ok());
    assert_eq!(
        err_of(grid(json!(["now", "now"]), json!([]))),
        "desktop.order: \"now\" is listed twice."
    );
    assert_eq!(
        err_of(grid(json!([]), json!(["x", "x"]))),
        "desktop.hidden: \"x\" is listed twice."
    );
    // Hidden desktop cards stay in the order too.
    assert!(parse(grid(json!(["now"]), json!(["now"]))).is_ok());
    // Across a device class's pages.
    let e =
        err_of(json!({ "version": 1, "tablet": { "pages": [["now"], ["now"]], "hidden": [] } }));
    assert_eq!(e, "tablet.pages: \"now\" is listed twice.");
    let e = err_of(json!({ "version": 1, "phone": { "pages": [], "hidden": ["a", "a"] } }));
    assert_eq!(e, "phone.hidden: \"a\" is listed twice.");
    let e = err_of(json!({ "version": 1, "folded": { "open_on_problems": ["a", "a"] } }));
    assert_eq!(e, "folded.open_on_problems: \"a\" is listed twice.");
    let e = err_of(json!({ "version": 1, "folded": { "collapsed": ["B"] } }));
    assert!(e.starts_with("folded.collapsed"), "{e}");
}

#[test]
fn lists_and_pages_are_capped() {
    let many: Vec<String> = (0..=MAX_IDS).map(|i| format!("c{i}")).collect();
    let e = err_of(json!({ "version": 1, "desktop": { "order": many, "hidden": [] } }));
    assert_eq!(e, format!("desktop.order: more than {MAX_IDS} cards."));
    assert!(
        parse(json!({ "version": 1, "desktop": { "order": many[..MAX_IDS], "hidden": [] } }))
            .is_ok()
    );
    // All of a device class's pages together.
    let pages: Vec<Vec<String>> = many.chunks(3).map(<[String]>::to_vec).collect();
    let e = err_of(json!({ "version": 1, "phone": { "pages": pages, "hidden": [] } }));
    assert_eq!(e, format!("phone.pages: more than {MAX_IDS} cards."));
    let empty = vec![Vec::<String>::new(); MAX_PAGES + 1];
    let e = err_of(json!({ "version": 1, "tablet": { "pages": empty, "hidden": [] } }));
    assert_eq!(e, format!("tablet.pages: more than {MAX_PAGES} pages."));
}

#[test]
fn files_are_per_account_in_lower_case() {
    let s = Store::new(PathBuf::from("/data/layouts"));
    assert_eq!(
        s.default_file(),
        PathBuf::from("/data/layouts/default.json")
    );
    assert_eq!(
        s.user_file("Admin.N0RC_x-1"),
        Some(PathBuf::from("/data/layouts/users/admin.n0rc_x-1.json"))
    );
    assert_eq!(
        s.user_file("default"),
        Some(PathBuf::from("/data/layouts/users/default.json"))
    );
    for bad in ["", "a/b", "../x/y", "a b", "ä"] {
        assert_eq!(s.user_file(bad), None, "{bad:?}");
    }
}

#[tokio::test]
async fn writes_are_atomic_and_private_and_damage_reads_as_none() {
    crate::app::security_tests::capture_logs();
    let t = TempLayout::new("layout-store");
    let s = Store::new(t.paths.layouts_dir.clone());
    let file = s.user_file("admin").unwrap();
    assert_eq!(Store::read(&file).await, None, "nothing yet");

    let doc = parse(full()).unwrap();
    Store::write(file.clone(), &doc).await.unwrap();
    assert_eq!(Store::read(&file).await, Some(doc.clone()));
    let mode = std::fs::metadata(&file).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    // Replaced whole, with no temporary file left beside it.
    let other = parse(json!({ "version": 1 })).unwrap();
    Store::write(file.clone(), &other).await.unwrap();
    assert_eq!(Store::read(&file).await, Some(other));
    let names: Vec<_> = std::fs::read_dir(file.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names, ["admin.json"]);

    // A damaged file, or one of another version, is ignored.
    for text in [
        "{ not json",
        r#"{"version":3}"#,
        r#"{"version":2,"desktop":{"order":[],"hidden":[]}}"#,
        r#"{"version":1,"phone":{"pages":[["A"]],"hidden":[]}}"#,
    ] {
        std::fs::write(&file, text).unwrap();
        assert_eq!(Store::read(&file).await, None, "{text}");
        assert!(
            crate::app::security_tests::take_logs().contains("damaged"),
            "{text}"
        );
    }
    // Something that can't be read at all (a directory) too.
    let dir = s.default_file();
    std::fs::create_dir_all(&dir).unwrap();
    assert_eq!(Store::read(&dir).await, None);
    assert!(crate::app::security_tests::take_logs().contains("cannot read"));
    // Nor written over: the write fails, the directory stays.
    assert!(Store::write(dir.clone(), &doc).await.is_err());
    assert!(dir.is_dir());
}

// --- Through the router -------------------------------------------------------

struct Signed {
    app: Router,
    auth: Arc<Auth>,
    t: TempLayout,
    cookie: String,
    csrf: String,
}

async fn send(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes)
            .unwrap_or(Value::String(String::from_utf8_lossy(&bytes).into_owned())),
    )
}

/// An app whose admin `admin` is signed in.
async fn app(tag: &str) -> Signed {
    let t = TempLayout::new(tag);
    let auth = Arc::new(Auth::new(Box::new(LocalAccounts::in_memory(
        PasswordParams::TEST,
    ))));
    auth.ensure_setup_code();
    let (_tx, rx) = tokio::sync::watch::channel(false);
    let app = router(crate::app::State::with_shutdown(
        t.paths.clone(),
        Arc::new(Recorder::default()),
        rx,
        Arc::clone(&auth),
    ));
    let code = auth.current_setup_code().unwrap();
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/setup")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "setup_code": code, "username": "Admin", "password": PW }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::CREATED);
    let cookie = res.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    let csrf = body["csrf_token"].as_str().unwrap().to_owned();
    Signed {
        app,
        auth,
        t,
        cookie,
        csrf,
    }
}

/// A session of another account, made directly (setup makes one admin only).
fn other_session(auth: &Auth) -> (String, String) {
    session_of(auth, "other")
}

fn session_of(auth: &Auth, username: &str) -> (String, String) {
    let (id, s) = auth
        .sessions
        .create(Identity {
            username: username.into(),
            role: Role::Admin,
            source: "local",
        })
        .unwrap();
    (format!("fsp_session={id}"), s.csrf_token)
}

fn get(path: &str, cookie: Option<&str>) -> Request<Body> {
    let mut b = Request::get(path);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    b.body(Body::empty()).unwrap()
}

fn put(
    path: &str,
    cookie: Option<&str>,
    csrf: Option<&str>,
    body: impl Into<Body>,
) -> Request<Body> {
    let mut b = Request::put(path).header(header::CONTENT_TYPE, "application/json");
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    if let Some(c) = csrf {
        b = b.header("x-csrf-token", c);
    }
    b.body(body.into()).unwrap()
}

#[tokio::test]
async fn the_policy_rows_hold_for_each_kind_of_caller() {
    let a = app("layout-policy").await;
    let (c, x) = (Some(a.cookie.as_str()), Some(a.csrf.as_str()));
    let body = || full().to_string();

    // Nobody signed in, anonymous view on (a viewer): only the default, read.
    assert!(a.auth.anonymous_reads());
    assert_eq!(
        send(&a.app, get(ME_PATH, None)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&a.app, put(ME_PATH, None, None, body())).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&a.app, get(DEFAULT_PATH, None)).await,
        (StatusCode::OK, Value::Null)
    );
    assert_eq!(
        send(&a.app, put(DEFAULT_PATH, None, None, body())).await.0,
        StatusCode::UNAUTHORIZED
    );
    // A stale cookie is nobody too.
    let stale =
        Some("fsp_session=0000000000000000000000000000000000000000000000000000000000000000");
    assert_eq!(
        send(&a.app, get(ME_PATH, stale)).await.0,
        StatusCode::UNAUTHORIZED
    );

    // Signed in: changes need the CSRF token.
    assert_eq!(
        send(&a.app, get(ME_PATH, c)).await,
        (StatusCode::OK, Value::Null)
    );
    assert_eq!(
        send(&a.app, put(ME_PATH, c, None, body())).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(&a.app, put(ME_PATH, c, Some("nope"), body())).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(&a.app, put(DEFAULT_PATH, c, None, body())).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(&a.app, put(ME_PATH, c, x, body())).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        send(&a.app, get(ME_PATH, c)).await,
        (StatusCode::OK, full())
    );
    assert_eq!(
        send(&a.app, get(DEFAULT_PATH, c)).await.1,
        Value::Null,
        "the default is apart"
    );

    // The admin sets the default; a viewer reads it.
    let cell = json!({ "id": "activity", "x": 0, "y": 0, "w": 12, "h": 17 });
    let default = json!({ "version": 2, "desktop": { "items": [cell], "hidden": [] } });
    let r = send(&a.app, put(DEFAULT_PATH, c, x, default.to_string())).await;
    assert_eq!(r.0, StatusCode::NO_CONTENT);
    let (status, got) = send(&a.app, get(DEFAULT_PATH, None)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(got["desktop"]["items"][0]["w"], 12);
    // A cross-site page can't write one either (the origin guard).
    let mut req = put(ME_PATH, c, x, body());
    req.headers_mut()
        .insert("sec-fetch-site", "cross-site".parse().unwrap());
    assert_eq!(send(&a.app, req).await.0, StatusCode::FORBIDDEN);

    // Anonymous view off: the default needs a session too.
    a.auth.set_anonymous_view(false);
    assert_eq!(
        send(&a.app, get(DEFAULT_PATH, None)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(send(&a.app, get(DEFAULT_PATH, c)).await.0, StatusCode::OK);
}

#[tokio::test]
async fn each_account_has_its_own_layout() {
    let a = app("layout-isolation").await;
    let (oc, ox) = other_session(&a.auth);
    let mine = full();
    let theirs = json!({ "version": 2, "phone": { "pages": [["health"]], "hidden": [] } });
    let r = send(
        &a.app,
        put(ME_PATH, Some(&a.cookie), Some(&a.csrf), mine.to_string()),
    )
    .await;
    assert_eq!(r.0, StatusCode::NO_CONTENT);
    assert_eq!(send(&a.app, get(ME_PATH, Some(&oc))).await.1, Value::Null);
    let r = send(
        &a.app,
        put(ME_PATH, Some(&oc), Some(&ox), theirs.to_string()),
    )
    .await;
    assert_eq!(r.0, StatusCode::NO_CONTENT);
    assert_eq!(send(&a.app, get(ME_PATH, Some(&a.cookie))).await.1, mine);
    let (_, got) = send(&a.app, get(ME_PATH, Some(&oc))).await;
    assert_eq!(got["phone"], theirs["phone"]);
    // One file each, named after the account in lower case.
    let users = a.t.paths.layouts_dir.join("users");
    assert!(users.join("admin.json").is_file());
    assert!(users.join("other.json").is_file());
    // Another account's session can't reach the first's layout by any name.
    assert_eq!(
        send(&a.app, get("/api/v1/me/layout?user=admin", Some(&oc)))
            .await
            .1["phone"],
        theirs["phone"]
    );
}

#[tokio::test]
async fn bad_bodies_are_refused_with_reasons() {
    let a = app("layout-bodies").await;
    let (c, x) = (Some(a.cookie.as_str()), Some(a.csrf.as_str()));
    for path in [ME_PATH, DEFAULT_PATH] {
        let (status, body) =
            send(&a.app, put(path, c, x, json!({ "version": 3 }).to_string())).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{path}");
        assert_eq!(
            body["error"], "Layout version 3 is not supported; this hotspot reads version 2.",
            "{path}"
        );
        // An older dashboard's layout is read from a file, never taken.
        let (status, body) = send(&a.app, put(path, c, x, full_v1().to_string())).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{path}");
        assert!(body["error"].as_str().unwrap().contains("reload the page"));
        let cell = json!({ "id": "now", "x": 0, "y": 0, "w": 1, "h": 1 });
        let dup = json!({ "version": 2, "desktop": { "items": [cell, cell], "hidden": [] } });
        let (status, body) = send(&a.app, put(path, c, x, dup.to_string())).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(body["error"].as_str().unwrap().contains("listed twice"));
        // Not JSON, no JSON content type, too big.
        assert_eq!(
            send(&a.app, put(path, c, x, "{")).await.0,
            StatusCode::BAD_REQUEST
        );
        let mut req = put(path, c, x, full().to_string());
        req.headers_mut().remove(header::CONTENT_TYPE);
        assert_eq!(
            send(&a.app, req).await.0,
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
        let big = format!(r#"{{"version":1,"pad":"{}"}}"#, "x".repeat(BODY_LIMIT));
        assert_eq!(
            send(&a.app, put(path, c, x, big)).await.0,
            StatusCode::PAYLOAD_TOO_LARGE
        );
    }
    // Nothing was stored.
    assert_eq!(send(&a.app, get(ME_PATH, c)).await.1, Value::Null);
    assert_eq!(send(&a.app, get(DEFAULT_PATH, c)).await.1, Value::Null);
}

#[tokio::test]
async fn a_layout_that_cannot_be_saved_is_a_server_error() {
    crate::app::security_tests::capture_logs();
    let a = app("layout-unwritable").await;
    // The layouts directory is a file: nothing can be written under it.
    std::fs::write(&a.t.paths.layouts_dir, "").unwrap();
    for path in [ME_PATH, DEFAULT_PATH] {
        let (status, body) = send(
            &a.app,
            put(path, Some(&a.cookie), Some(&a.csrf), full().to_string()),
        )
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{path}");
        assert_eq!(
            body["error"],
            "Could not save the layout. Open System → Logs to see why, then try again."
        );
    }
    let logs = crate::app::security_tests::take_logs();
    assert!(logs.contains("cannot save a dashboard layout"), "{logs}");
    // The account id is all it says about who.
    assert!(logs.contains(r#"whose="Admin""#), "{logs}");
    assert!(logs.contains(r#"whose="default""#), "{logs}");
    assert!(!logs.contains(PW));
}

#[tokio::test]
async fn without_a_session_the_handlers_refuse_too() {
    // The route tests' open mode skips sign-in; the handlers still need a
    // session to know whose layout it is.
    let t = TempLayout::new("layout-open");
    let app = router(crate::app::State::new(
        t.paths.clone(),
        Arc::new(Recorder::default()),
    ));
    assert_eq!(
        send(&app, get(ME_PATH, None)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&app, put(ME_PATH, None, None, full().to_string()))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&app, put(DEFAULT_PATH, None, None, full().to_string()))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&app, get(DEFAULT_PATH, None)).await,
        (StatusCode::OK, Value::Null)
    );
}

#[tokio::test]
async fn an_account_name_that_is_no_file_name_gets_no_layout() {
    // Local accounts can't have one; another identity source might.
    let a = app("layout-odd-name").await;
    let (c, x) = session_of(&a.auth, "../admin");
    for req in [
        get(ME_PATH, Some(&c)),
        put(ME_PATH, Some(&c), Some(&x), full().to_string()),
    ] {
        let (status, body) = send(&a.app, req).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(body["error"], "This account has no layout file.");
    }
    assert!(!a.t.paths.layouts_dir.exists());
}
