//! Tests for the radio id (#181 part A): its form, and its file.

use std::os::unix::fs::PermissionsExt as _;
use std::path::PathBuf;

use super::*;

/// A fresh, empty directory for one test.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("fsp-radio-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn fixed() -> RadioId {
    RadioId::from_bytes([0xab; 16])
}

#[test]
fn ids_are_26_crockford_characters() {
    assert_eq!(RadioId::from_bytes([0; 16]).as_str(), "0".repeat(LEN));
    assert_eq!(
        RadioId::from_bytes([0xff; 16]).as_str(),
        format!("7{}", "Z".repeat(LEN - 1))
    );
    let one = RadioId::from_bytes(1u128.to_be_bytes());
    assert_eq!(one.to_string(), format!("{}1", "0".repeat(LEN - 1)));
    let a = RadioId::random();
    let b = RadioId::random();
    assert_ne!(a, b);
    for id in [&a, &b] {
        assert_eq!(id.as_str().len(), LEN);
        assert!(id.as_str().bytes().all(|c| ALPHABET.contains(&c)), "{id}");
        assert_eq!(RadioId::parse(id.as_str()).as_ref(), Some(id));
    }
}

#[test]
fn the_fallback_source_differs_each_time() {
    assert_ne!(fallback_bytes(), fallback_bytes());
    assert_eq!(RadioId::from_bytes(fallback_bytes()).as_str().len(), LEN);
}

#[test]
fn parsing_takes_only_an_id() {
    let id = fixed();
    let lower = format!("  {}\n", id.as_str().to_ascii_lowercase());
    assert_eq!(RadioId::parse(&lower), Some(id.clone()));
    let short = &id.as_str()[1..];
    let long = format!("{id}0");
    // `U` is not in the alphabet; `8` first would be more than 128 bits.
    let bad_char = format!("U{}", &id.as_str()[1..]);
    let too_big = format!("8{}", &id.as_str()[1..]);
    for bad in [
        "",
        short,
        &long,
        &bad_char,
        &too_big,
        "not a radio id at all xxxxx",
    ] {
        assert_eq!(RadioId::parse(bad), None, "{bad:?}");
    }
}

#[test]
fn a_missing_file_gets_a_new_id_that_the_next_start_keeps() {
    let dir = temp_dir("missing");
    let path = dir.join("data/radio-id");
    let (id, outcome) = resolve(&path, fixed);
    assert_eq!((id.clone(), outcome), (fixed(), Outcome::Created));
    assert_eq!(
        std::fs::read_to_string(&path).expect("saved"),
        format!("{id}\n")
    );
    let mode = std::fs::metadata(&path).expect("meta").permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    // A restart reads the same id; the new one offered goes unused.
    let (again, outcome) = resolve(&path, || RadioId::from_bytes([1; 16]));
    assert_eq!((again, outcome), (id.clone(), Outcome::Kept));
    assert_eq!(load(&path), id);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_corrupt_file_is_replaced() {
    let dir = temp_dir("corrupt");
    let path = dir.join("radio-id");
    for corrupt in [&b"garbage\n"[..], &[0xff, 0xfe, 0x00][..]] {
        std::fs::write(&path, corrupt).expect("write");
        let (id, outcome) = resolve(&path, fixed);
        assert_eq!(id, fixed());
        assert!(matches!(outcome, Outcome::Replaced(_)), "{outcome:?}");
        assert_eq!(
            RadioId::parse(&std::fs::read_to_string(&path).expect("read")),
            Some(id)
        );
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_read_only_data_dir_keeps_the_id_in_memory() {
    let dir = temp_dir("readonly");
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).expect("chmod");
    let path = dir.join("radio-id");
    let (id, outcome) = resolve(&path, fixed);
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).expect("chmod");
    assert_eq!(id, fixed());
    assert!(
        matches!(&outcome, Outcome::Unsaved { why: None, error } if error.contains("radio-id")),
        "{outcome:?}"
    );
    assert!(!path.exists());
    // Never fails: a new id each time, until the directory can be written.
    std::fs::write(dir.join("data"), "a file, not a directory").expect("write");
    let blocked = dir.join("data/radio-id");
    assert_eq!(load(&blocked).as_str().len(), LEN);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn an_unreadable_file_that_cant_be_replaced_is_both_reasons() {
    let dir = temp_dir("unreadable");
    // A directory where the file should be: it can't be read or replaced.
    let path = dir.join("radio-id");
    std::fs::create_dir_all(path.join("x")).expect("dir");
    let (id, outcome) = resolve(&path, fixed);
    assert_eq!(id, fixed());
    assert!(
        matches!(&outcome, Outcome::Unsaved { why: Some(_), .. }),
        "{outcome:?}"
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn each_outcome_says_what_happened() {
    assert_eq!(message(&Outcome::Kept), None);
    assert_eq!(
        message(&Outcome::Created),
        Some((false, "new radio id saved".to_owned()))
    );
    let (warn, text) = message(&Outcome::Replaced("bad".into())).expect("message");
    assert!(warn);
    assert_eq!(
        text,
        "the radio id file can't be used (bad): a new id is saved, so a fleet hub sees this \
         hotspot as a new radio"
    );
    let unsaved = |why: Option<&str>| {
        message(&Outcome::Unsaved {
            why: why.map(str::to_owned),
            error: "read-only".into(),
        })
        .expect("message")
    };
    let tail = "a new radio id can't be saved (read-only): it lasts until the next restart. \
                Make the data directory writable to keep it";
    assert_eq!(unsaved(None), (true, tail.to_owned()));
    assert_eq!(
        unsaved(Some("bad")),
        (
            true,
            format!("the radio id file can't be used (bad), and {tail}")
        )
    );
}
