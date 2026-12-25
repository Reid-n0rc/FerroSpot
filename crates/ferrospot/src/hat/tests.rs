//! Tests for the HAT ID EEPROM reader (#751), on fixture `hat` directories.

use std::path::{Path, PathBuf};

use serde_json::json;

use super::*;

/// A fixture `/proc/device-tree/hat`, removed when dropped.
struct Fixture(PathBuf);

impl Fixture {
    fn new(tag: &str) -> Self {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("fsp-hat-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create the fixture directory");
        Self(dir)
    }

    fn set(&self, name: &str, raw: &[u8]) -> &Self {
        std::fs::write(self.0.join(name), raw).expect("write a fixture property");
        self
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The rev A retrofit on rig-pi5sx, as the firmware writes it (UUID made up).
fn sx1255(f: &Fixture) {
    f.set("product", b"SX1255 HAT rev A\0")
        .set("product_id", b"0x1255\0")
        .set("product_ver", b"0x0001\0")
        .set("vendor", b"M17 Foundation\0")
        .set("uuid", b"00000000-0000-4000-8000-000000001255\0");
}

#[test]
fn an_sx1255_shield_with_its_eeprom() {
    let f = Fixture::new("present");
    sx1255(&f);
    let hat = read(f.path()).expect("a HAT");
    assert_eq!(
        serde_json::to_value(&hat).unwrap(),
        json!({
            "product": "SX1255 HAT rev A",
            "product_id": "0x1255",
            "product_ver": "0x0001",
            "vendor": "M17 Foundation",
            "uuid": "00000000-0000-4000-8000-000000001255",
        })
    );
}

#[test]
fn no_directory_or_nothing_readable_is_no_hat() {
    let f = Fixture::new("absent");
    assert_eq!(read(&f.path().join("missing")), None, "no directory");
    assert_eq!(read(f.path()), None, "an empty directory");
    // Files that hold nothing printable, and a property that is a directory.
    f.set("product", b"\0").set("vendor", b" \n\t\0");
    std::fs::create_dir(f.path().join("uuid")).unwrap();
    assert_eq!(read(f.path()), None);
}

#[test]
fn some_properties_missing_leaves_them_out() {
    let f = Fixture::new("partial");
    f.set("product", b"SX1255 HAT rev B\0");
    let hat = read(f.path()).expect("a HAT");
    assert_eq!(
        serde_json::to_value(&hat).unwrap(),
        json!({ "product": "SX1255 HAT rev B" })
    );
}

#[test]
fn a_truncated_or_overlong_value_is_bounded() {
    let f = Fixture::new("truncated");
    // No terminating NUL (a short read, or a property cut off).
    f.set("product", b"SX1255 HAT r");
    // Far longer than any name: only the first MAX_FILE_BYTES are read.
    let long = vec![b'A'; 10_000];
    f.set("vendor", &long);
    let hat = read(f.path()).expect("a HAT");
    assert_eq!(hat.product.as_deref(), Some("SX1255 HAT r"));
    assert_eq!(
        hat.vendor.as_ref().map(String::len),
        Some(usize::try_from(MAX_FILE_BYTES).unwrap())
    );
}

#[test]
fn odd_bytes_never_reach_the_status() {
    let f = Fixture::new("odd");
    // Control characters (a key or line injection), invalid UTF-8, padding,
    // and a second string after the NUL (a string list).
    f.set("product", b"  SX1255\r\n HAT\x1b[31m rev A\0second\0")
        .set("vendor", b"M17 \xff\xfe Foundation\0")
        .set("product_id", b"\x00\x12\x55");
    let hat = read(f.path()).expect("a HAT");
    assert_eq!(hat.product.as_deref(), Some("SX1255 HAT[31m rev A"));
    assert_eq!(
        hat.vendor.as_deref(),
        Some("M17 \u{fffd}\u{fffd} Foundation")
    );
    assert_eq!(hat.product_id, None, "nothing before the first NUL");
}

#[test]
fn another_hat_is_reported_as_it_is() {
    // A PoE HAT, say: the web UI, not the reader, decides what names the radio.
    let f = Fixture::new("other");
    f.set("product", b"PoE+ HAT\0")
        .set("product_id", b"0x0102\0")
        .set("vendor", b"Raspberry Pi Ltd\0");
    let hat = read(f.path()).expect("a HAT");
    assert_eq!(hat.product_id.as_deref(), Some("0x0102"));
    assert_eq!(hat.product.as_deref(), Some("PoE+ HAT"));
    assert_eq!(hat.uuid, None);
}

#[test]
fn find_looks_at_the_bind_then_proc() {
    // Neither exists on a CI runner; on a Pi either may. Same answer both ways.
    let expected = read(Path::new(BIND_DIR)).or_else(|| read(Path::new(PROC_DIR)));
    assert_eq!(find(), expected);
}
