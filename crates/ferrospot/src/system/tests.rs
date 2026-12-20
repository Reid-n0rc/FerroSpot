//! `GET /api/v1/system` (#126).

use std::path::PathBuf;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt as _;
use serde_json::Value;
use tower::ServiceExt as _;

use super::*;
use crate::apply::S6;
use crate::apply::tests::{Recorder, TempLayout};

/// A status file: up since `stamp` with `pid`, last exit `wstat`.
fn status(pid: u64, wstat: u16) -> [u8; 35] {
    let mut b = [0u8; 35];
    let stamp: u64 = (1 << 62) + 37 + 1_797_563_000;
    b[0..8].copy_from_slice(&stamp.to_be_bytes());
    b[24..32].copy_from_slice(&pid.to_be_bytes());
    b[32..34].copy_from_slice(&wstat.to_be_bytes());
    b[34] = 0x04;
    b
}

fn write_status(scan: &Path, svc: &str, bytes: &[u8]) {
    let dir = scan.join(svc).join("supervise");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("status"), bytes).unwrap();
}

#[test]
fn an_exit_reads_as_a_code_or_a_signal() {
    assert_eq!(Exit::from_wstat(0), None);
    assert_eq!(
        Exit::from_wstat(1 << 8),
        Some(Exit {
            code: Some(1),
            signal: None
        })
    );
    assert_eq!(
        Exit::from_wstat(0x0f),
        Some(Exit {
            code: None,
            signal: Some(15)
        })
    );
    let json = serde_json::to_value(Exit::from_wstat(0x0f)).unwrap();
    assert_eq!(json, serde_json::json!({"signal": 15}));
}

#[test]
fn the_budgets_match_the_resource_budgets_file() {
    let file = include_str!("../../../../docs/resource-budgets.toml");
    let value = |key: &str| -> f64 {
        let line = file
            .lines()
            .find(|l| l.starts_with(&format!("{key} =")))
            .unwrap();
        line.split('=').nth(1).unwrap().trim().parse().unwrap()
    };
    assert_eq!(
        value("ferrospot_rss_mib") * 1024.0 * 1024.0,
        n(RSS_BUDGET_BYTES)
    );
    assert_eq!(
        value("memory_steady_mib") * 1024.0 * 1024.0,
        n(CONTAINER_BUDGET_BYTES)
    );
    // The CI runner's 1 % stands for 5 % of a Zero 2 W core (NFR-1).
    assert_eq!(value("idle_cpu_percent") * 5.0, IDLE_CPU_PERCENT);
}

#[allow(clippy::cast_precision_loss)]
fn n(v: u64) -> f64 {
    v as f64
}

#[test]
fn host_files_show_source_age_entries_and_result() {
    let t = TempLayout::new("sys-hostfiles");
    let dir = &t.paths.hostfiles_dir;
    // Nothing on disk yet.
    let rows = hostfiles(dir, &t.paths.fcs_rooms);
    let files: Vec<_> = rows.iter().map(|r| (r.file, r.source)).collect();
    assert_eq!(
        files,
        [
            ("dmr_ids", "download"),
            ("talkgroups", "download"),
            ("ysf_hosts", "image"),
            ("fcs_rooms", "image")
        ]
    );
    assert!(
        rows.iter()
            .all(|r| r.entries.is_none() && r.fetched.is_none())
    );

    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(
        dir.join(crate::dmrid::META_FILE),
        r#"{"url":"https://radioid.net/x.csv","entries":300123,"fetched":1797000000,"checked":1797500000}"#,
    )
    .unwrap();
    // An empty URL and zero stamps read as unknown.
    std::fs::write(
        dir.join(crate::talkgroups::META_FILE),
        r#"{"url":"","entries":0}"#,
    )
    .unwrap();
    std::fs::write(
        dir.join(ferrospot_config::hosts::YSF_HOSTS_FILE),
        r#"{"reflectors":[{"designator":"32453","country":"US","name":"KCWide","description":"Kansas City"}]}"#,
    )
    .unwrap();
    std::fs::write(&t.paths.fcs_rooms, "FCS00100;Room one\nFCS00101;Room two\n").unwrap();
    metrics::global().hostfile_fetch(HostFile::DmrIds, metrics::Fetch::Updated);

    let rows = hostfiles(dir, &t.paths.fcs_rooms);
    assert_eq!(rows[0].url.as_deref(), Some("https://radioid.net/x.csv"));
    assert_eq!(rows[0].entries, Some(300_123));
    assert_eq!(rows[0].fetched, Some(1_797_000_000));
    assert_eq!(rows[0].checked, Some(1_797_500_000));
    assert_eq!(rows[0].last_ok, Some(true));
    assert_eq!(rows[1].url, None);
    assert_eq!(rows[1].entries, Some(0));
    assert_eq!(rows[1].fetched, None);
    assert_eq!(rows[2].entries, Some(1));
    assert!(rows[2].fetched.is_some(), "the file's age");
    assert_eq!(rows[3].entries, Some(2));
}

#[test]
fn disk_space_is_read_where_data_lives() {
    let t = TempLayout::new("sys-disk");
    let d = disk(&t.root).unwrap();
    assert!(d.total_bytes > 0 && d.free_bytes <= d.total_bytes);
    assert_eq!(disk(Path::new("/nonexistent/fsp")), None);
    // Before the host files' directory exists, its parent.
    assert_eq!(data_dir(&t.paths.hostfiles_dir), t.root.as_path());
    std::fs::create_dir_all(&t.paths.hostfiles_dir).unwrap();
    assert_eq!(data_dir(&t.paths.hostfiles_dir), t.paths.hostfiles_dir);
    assert_eq!(data_dir(Path::new("/")), Path::new("/"));
}

#[test]
fn services_carry_the_last_exit_and_restarts() {
    let t = TempLayout::new("sys-services");
    let scan = t.root.join("service");
    std::fs::create_dir_all(&t.paths.rendered_dir).unwrap();
    // `dmrgateway` was killed once and is up again with a new process.
    write_status(&scan, "dmrgateway", &status(100, 0));
    metrics::global().sample_services(&metrics::statuses(Some(&scan)));
    write_status(&scan, "dmrgateway", &status(101, 0x09));
    write_status(&scan, "mosquitto", &status(50, 0));
    let statuses = metrics::statuses(Some(&scan));
    metrics::global().sample_services(&statuses);
    let rows = services(Some(&scan), &t.paths.rendered_dir, 1_797_563_010, &statuses);
    let dmr = rows.iter().find(|s| s.name == "dmrgateway").unwrap();
    assert_eq!(dmr.last_exit.and_then(|e| e.signal), Some(9));
    assert!(dmr.restarts >= 1, "{dmr:?}");
    assert_eq!(dmr.for_secs, Some(10));
    let mosq = rows.iter().find(|s| s.name == "mosquitto").unwrap();
    assert_eq!(mosq.last_exit, None);
    let ysf = rows.iter().find(|s| s.name == "ysfgateway").unwrap();
    assert_eq!((ysf.state, ysf.last_exit), (RunState::Unknown, None));
}

async fn get_json(app: axum::Router) -> (StatusCode, Value) {
    let res = app
        .oneshot(Request::get(PATH).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let code = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (code, serde_json::from_slice(&bytes).unwrap_or_default())
}

#[tokio::test]
async fn the_endpoint_answers_every_section() {
    let t = TempLayout::new("sys-http");
    let scan = t.root.join("service");
    write_status(&scan, "mosquitto", &status(77, 0));
    let s6: Arc<dyn crate::apply::Services> = Arc::new(S6::new(scan));
    let app = crate::app::router(State::new(t.paths.clone(), s6));
    let (code, body) = get_json(app).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(
        body["services"].as_array().unwrap().len(),
        crate::apply::MANAGED.len()
    );
    assert_eq!(body["services"][0]["name"], "mosquitto");
    assert!(body["resources"]["rss_bytes"].as_f64().unwrap() > 0.0);
    assert!(body["resources"]["uptime_secs"].as_f64().is_some());
    assert!(body["resources"]["data"]["total_bytes"].as_u64().unwrap() > 0);
    assert_eq!(body["resources"]["budgets"]["rss_bytes"], RSS_BUDGET_BYTES);
    assert_eq!(body["hostfiles"].as_array().unwrap().len(), 4);
}

#[tokio::test]
async fn the_endpoint_needs_a_session() {
    assert_eq!(
        crate::auth::policy::access(&axum::http::Method::GET, PATH),
        crate::auth::policy::Access::SignedIn
    );
}

#[tokio::test]
async fn the_sampler_counts_restarts_while_the_server_runs() {
    let t = TempLayout::new("sys-sample");
    let scan: PathBuf = t.root.join("service");
    write_status(&scan, "ysfgateway", &status(300, 0));
    let s6: Arc<dyn crate::apply::Services> = Arc::new(S6::new(scan.clone()));
    let before = metrics::global()
        .restarts()
        .get("ysfgateway")
        .copied()
        .unwrap_or_default();
    let task = tokio::spawn(sample(s6, Duration::from_millis(5)));
    tokio::time::sleep(Duration::from_millis(30)).await;
    write_status(&scan, "ysfgateway", &status(301, 1 << 8));
    let mut seen = before;
    for _ in 0..400 {
        tokio::time::sleep(Duration::from_millis(10)).await;
        seen = metrics::global()
            .restarts()
            .get("ysfgateway")
            .copied()
            .unwrap_or_default();
        if seen > before {
            break;
        }
    }
    task.abort();
    assert!(seen > before);
    // Without a scan directory there is nothing to read, and no panic.
    let none = tokio::spawn(sample(
        Arc::new(Recorder::default()),
        Duration::from_millis(5),
    ));
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(!none.is_finished());
    none.abort();
}
