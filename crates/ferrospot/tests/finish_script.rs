//! The s6 `finish` script of the `ferrospot` service, run with plain `sh`
//! (its `with-contenv` shebang only exists in the image). The smoke test checks
//! the 78 case inside the container; this checks every branch.
#![allow(clippy::expect_used)] // test helper outside #[test]

use std::process::Command;

fn finish(args: &[&str]) -> (Option<i32>, String) {
    let script = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../rootfs/etc/s6-overlay/s6-rc.d/ferrospot/finish"
    );
    let out = Command::new("sh")
        .arg(script)
        .args(args)
        .env_clear()
        .output()
        .expect("sh runs");
    (
        out.status.code(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

/// 78 (`EX_CONFIG`, a refused `FSP_LISTEN`): 125 tells s6-supervise to keep
/// the service down, with one line saying why.
#[test]
fn a_refused_listen_address_keeps_the_service_down() {
    let (code, stderr) = finish(&["78", "0"]);
    assert_eq!(code, Some(125));
    assert_eq!(stderr.matches("staying down until").count(), 1, "{stderr}");
    assert!(stderr.contains("FSP_LISTEN"), "{stderr}");
}

/// Anything else (a crash, a signal, a clean exit) restarts as before.
#[test]
fn any_other_exit_restarts_the_service() {
    for args in [
        &["0", "0"][..],
        &["1", "0"],
        &["77", "0"],
        &["178", "0"],
        &["256", "15"],
        &["256", "78"],
        &[],
    ] {
        let (code, stderr) = finish(args);
        assert_eq!(code, Some(0), "{args:?}: {stderr}");
        assert!(stderr.is_empty(), "{args:?}: {stderr}");
    }
}
