//! Apply and rollback cases the first coverage report showed untested
//! (issue #72): syntax errors, missing or unreadable files, failed writes,
//! a failing reconcile and best-effort rollback.

use super::tests::{EXAMPLE, Recorder, TempLayout};
use super::*;

#[test]
fn toml_syntax_error_is_invalid_with_an_empty_path() {
    let t = TempLayout::new("syntax");
    match apply("[station", &t.paths, &Recorder::default()) {
        Err(ApplyError::Invalid(errors)) => {
            assert_eq!(errors.len(), 1);
            assert_eq!(errors[0].path, "");
        }
        other => panic!("expected Invalid, got {other:?}"),
    }
    assert!(!t.paths.config.exists());
}

#[test]
fn missing_internal_password_file_is_an_io_error() {
    let t = TempLayout::new("nopass");
    std::fs::remove_file(&t.paths.mqtt_internal_pass).unwrap();
    match apply(EXAMPLE, &t.paths, &Recorder::default()) {
        Err(ApplyError::Io(msg)) => assert!(msg.starts_with("reading "), "{msg}"),
        other => panic!("expected Io, got {other:?}"),
    }
    assert!(!t.paths.config.exists());
    assert!(!t.paths.rendered_dir.exists());
}

#[test]
fn unreadable_rendered_file_stops_the_apply_before_writing() {
    let t = TempLayout::new("unreadable");
    std::fs::create_dir_all(t.paths.rendered_dir.join("MMDVM-Host.ini")).unwrap();
    let svc = Recorder::default();
    match apply(EXAMPLE, &t.paths, &svc) {
        Err(ApplyError::Io(msg)) => assert!(msg.contains("MMDVM-Host.ini"), "{msg}"),
        other => panic!("expected Io, got {other:?}"),
    }
    assert!(!t.paths.config.exists());
    assert!(!t.paths.rendered_dir.join("mqtt-mode").exists());
    assert!(svc.restarted.lock().unwrap().is_empty());
}

#[test]
fn disabled_mode_on_a_fresh_layout_writes_and_restarts_nothing_for_it() {
    let t = TempLayout::new("freshoff");
    let no_ysf = EXAMPLE.replace("[ysf]\nenabled = true\n", "[ysf]\nenabled = false\n");
    let svc = Recorder::default();
    let r = apply(&no_ysf, &t.paths, &svc).unwrap();
    assert!(!r.changed.contains(&"YSFGateway.ini".to_owned()));
    assert!(!t.paths.rendered_dir.join("YSFGateway.ini").exists());
    assert!(
        !svc.restarted
            .lock()
            .unwrap()
            .contains(&"ysfgateway".to_owned())
    );
}

#[test]
fn failed_rename_removes_the_temp_file() {
    let t = TempLayout::new("rename");
    // A non-empty directory where the file should go: open succeeds, rename fails.
    let target = t.root.join("out/target");
    std::fs::create_dir_all(target.join("keep")).unwrap();
    match write_atomic(&target, b"data") {
        Err(ApplyError::Io(msg)) => assert!(msg.starts_with("writing "), "{msg}"),
        other => panic!("expected Io, got {other:?}"),
    }
    let left: Vec<_> = std::fs::read_dir(t.root.join("out"))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(left, ["target"], "temp file left behind");
}

#[test]
fn rollback_restore_is_best_effort() {
    let t = TempLayout::new("rollback");
    let blocker = t.root.join("not-a-dir");
    std::fs::write(&blocker, b"x").unwrap();
    let busy_dir = t.root.join("busy");
    std::fs::create_dir_all(busy_dir.join("inner")).unwrap();
    let restored = t.root.join("restored");
    std::fs::write(&restored, b"new").unwrap();
    let created = t.root.join("created");
    std::fs::write(&created, b"new").unwrap();

    let mut rollback = Rollback::default();
    // Restored last-to-first; each failure is logged and skipped.
    rollback.record(restored.clone(), Some(b"old".to_vec()));
    rollback.record(created.clone(), None);
    rollback.record(blocker.join("child"), Some(b"old".to_vec()));
    rollback.record(t.root.join("never-existed"), None);
    rollback.record(busy_dir.clone(), None);
    rollback.restore();

    assert_eq!(std::fs::read(&restored).unwrap(), b"old");
    assert!(!created.exists());
    assert!(busy_dir.join("inner").exists());
}

#[test]
fn s6_reports_a_missing_svc_binary() {
    let t = TempLayout::new("nos6");
    let s6 = S6 {
        scan_dir: t.root.clone(),
        svc_bin: t.root.join("no-such-s6-svc"),
        timeout: Duration::from_secs(1),
    };
    let err = s6.restart("mmdvm-host").unwrap_err();
    assert!(err.contains("no-such-s6-svc"), "{err}");
    let default = S6::new(t.root.clone()).with_timeout(Duration::from_millis(5));
    assert_eq!(default.timeout, Duration::from_millis(5));
}

#[test]
fn reconcile_reports_an_unreadable_config() {
    let t = TempLayout::new("recdir");
    std::fs::create_dir_all(&t.paths.config).unwrap();
    match reconcile(&t.paths, &Recorder::default()) {
        Err(ApplyError::Io(msg)) => assert!(msg.starts_with("reading "), "{msg}"),
        other => panic!("expected Io, got {other:?}"),
    }
}

#[test]
fn reconcile_write_failure_restarts_nothing() {
    let t = TempLayout::new("recfail");
    apply(EXAMPLE, &t.paths, &Recorder::default()).unwrap();
    let edited = EXAMPLE.replace(
        "[ysf]\nenabled = true\n",
        "[ysf]\nenabled = true\nstartup = \"FCS00120\"\n",
    );
    std::fs::write(&t.paths.config, edited).unwrap();
    let dir = &t.paths.rendered_dir;
    let before = std::fs::read(dir.join("YSFGateway.ini")).unwrap();
    // reconcile makes the rendered directory writable for its owner, so a
    // read-only directory can't make the write fail: inject the failure.
    let write = |path: &Path, contents: &[u8]| {
        if path.ends_with("YSFGateway.ini") {
            return Err(io_err("writing", path, &std::io::Error::other("injected")));
        }
        write_atomic(path, contents)
    };
    let services = Recorder::default();
    match reconcile_with(&t.paths, &services, write, remove_managed) {
        Err(ApplyError::Io(msg)) => assert!(msg.contains("YSFGateway.ini"), "{msg}"),
        other => panic!("expected Io, got {other:?}"),
    }
    assert_eq!(std::fs::read(dir.join("YSFGateway.ini")).unwrap(), before);
    assert!(services.restarted.lock().unwrap().is_empty());
}
