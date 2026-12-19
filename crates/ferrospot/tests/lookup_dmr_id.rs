//! `--lookup-dmr-id`, the troubleshooting command: it reads the DMR ID
//! database in `/data/hostfiles`, which a test machine doesn't have.

use std::process::Command;

#[test]
fn says_where_it_looked_when_there_is_no_database() {
    if std::path::Path::new("/data/hostfiles/dmrids.idx").exists() {
        return; // a hotspot: nothing to check here
    }
    let out = Command::new(env!("CARGO_BIN_EXE_ferrospot"))
        .args(["--lookup-dmr-id", "3212661", "W1AW"])
        .output()
        .expect("runs");
    let log = String::from_utf8_lossy(&out.stderr);
    assert!(!out.status.success(), "{log}");
    assert!(
        log.contains("no usable DMR ID database at /data/hostfiles/dmrids.idx"),
        "{log}"
    );
}
