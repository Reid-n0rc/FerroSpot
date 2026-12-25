//! The reflector lists' source and the format check.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use super::{Source, check};
use crate::dmrid::fetch::AddressPolicy;

/// A `reflectors.json` with `ysf` YSF reflectors and `m17` M17 ones.
fn doc(ysf: usize, m17: usize) -> String {
    let entries = |n: usize| {
        let mut s = String::new();
        for i in 0..n {
            write!(
                s,
                "{}{{\"designator\": \"{i:05}\"}}",
                if i > 0 { "," } else { "" }
            )
            .unwrap();
        }
        s
    };
    format!(
        r#"{{"format": 1, "generated_at": "2026-12-24T12:00:00Z", "content_hash": "x",
        "source": {{"name": "DVRef", "license": "CC-BY-4.0"}},
        "lists": {{"ysf": {{"count": {ysf}, "entries": [{}]}},
                   "m17": {{"count": {m17}, "entries": [{}]}},
                   "dmr_networks": {{"entries": [{{"network": "BM"}}]}},
                   "later": {{"entries": [1, 2]}}}}}}"#,
        entries(ysf),
        entries(m17)
    )
}

fn counts(pairs: &[(&str, usize)]) -> BTreeMap<String, usize> {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), *v)).collect()
}

// --- the format check -------------------------------------------------------

#[test]
fn a_reflectors_json_is_accepted_with_its_counts() {
    let got = check(doc(8, 4).as_bytes(), None).unwrap();
    // Only the lists this build knows are counted.
    assert_eq!(
        got.counts,
        counts(&[("dmr_networks", 1), ("m17", 4), ("ysf", 8)])
    );
    assert_eq!(got.generated_at.as_deref(), Some("2026-12-24T12:00:00Z"));
    // An overlong `generated_at` isn't kept; the file is still good.
    let long = doc(1, 0).replace("2026-12-24T12:00:00Z", &"9".repeat(65));
    assert_eq!(check(long.as_bytes(), None).unwrap().generated_at, None);
}

#[test]
fn a_list_this_build_does_not_count_is_ignored_whatever_its_shape() {
    let plain = check(doc(8, 4).as_bytes(), None).unwrap().counts;
    for other in [r#"{"rows": 3}"#, "[1, 2]", "null", r#""text""#] {
        let body = doc(8, 4).replace(
            r#""later": {"entries": [1, 2]}"#,
            &format!(r#""later": {other}"#),
        );
        assert_ne!(body, doc(8, 4));
        assert_eq!(
            check(body.as_bytes(), None).unwrap().counts,
            plain,
            "{other}"
        );
    }
    // A known list given twice is not a file the generator writes.
    let twice = doc(8, 4).replace(r#""later":"#, r#""ysf":"#);
    assert!(check(twice.as_bytes(), None).is_err());
    // Every list the file is read for is counted under its own name.
    let all = r#"{"format": 1, "source": {"license": "CC-BY-4.0"}, "lists": {
        "ysf": {"entries": [1]}, "p25": {"entries": [1, 2]}, "nxdn": {"entries": [1, 2, 3]},
        "m17": {"entries": [1, 2, 3, 4]}, "urf": {"entries": [1, 2, 3, 4, 5]},
        "dmr_networks": {"entries": [1, 2, 3, 4, 5, 6]}}}"#;
    let want = counts(&[
        ("ysf", 1),
        ("p25", 2),
        ("nxdn", 3),
        ("m17", 4),
        ("urf", 5),
        ("dmr_networks", 6),
    ]);
    assert_eq!(check(all.as_bytes(), None).unwrap().counts, want);
    let named: Vec<&str> = super::REFLECTOR_LISTS
        .into_iter()
        .chain([super::DMR_NETWORKS])
        .collect();
    assert_eq!(want.len(), named.len());
    assert!(named.iter().all(|name| want.contains_key(*name)));
}

#[test]
fn what_is_not_a_reflectors_json_is_refused() {
    const NOT_OURS: &str = "the file is not a reflectors.json as dvHostFileGeneration writes it";
    let refused = |body: &str| check(body.as_bytes(), None).unwrap_err();
    assert_eq!(
        refused("<html>Checking your browser</html>"),
        "the file is not JSON"
    );
    assert_eq!(refused(""), "the file is not JSON");
    assert_eq!(refused(&doc(8, 4)[..200]), "the file is not JSON");
    assert_eq!(refused("[1, 2]"), NOT_OURS);
    assert_eq!(refused(r#"{"message": "Not found"}"#), NOT_OURS);
    assert_eq!(refused(r#"{"format": "secret words"}"#), NOT_OURS);
    // The right format number, but not the shape.
    assert_eq!(refused(r#"{"format": 1, "lists": []}"#), NOT_OURS);
    assert_eq!(
        refused(&doc(8, 4).replace("\"entries\": [{", "\"entries\": 7, \"x\": [{")),
        NOT_OURS
    );
    assert_eq!(
        refused(&doc(8, 4).replace("\"format\": 1", "\"format\": 2")),
        "the file has format 2, and this version reads format 1"
    );
    assert_eq!(
        refused(&doc(8, 4).replace("CC-BY-4.0", "All rights reserved")),
        "the file's licence is not CC BY 4.0"
    );
    // DMR networks alone are not reflector lists.
    assert_eq!(refused(&doc(0, 0)), "the file lists no reflectors");
}

#[test]
fn a_list_may_shrink_by_a_quarter_and_no_more() {
    let last = counts(&[("ysf", 8), ("m17", 4), ("p25", 0)]);
    assert!(check(doc(6, 3).as_bytes(), Some(&last)).is_ok(), "25 %");
    assert!(check(doc(80, 40).as_bytes(), Some(&last)).is_ok(), "grown");
    assert_eq!(
        check(doc(5, 4).as_bytes(), Some(&last)).unwrap_err(),
        "the new ysf list has 5 entries, the last one 8: more than 25 % fewer, so it is not used"
    );
    // A list that is gone has shrunk to nothing.
    let last = counts(&[("ysf", 8), ("urf", 2)]);
    assert!(
        check(doc(8, 4).as_bytes(), Some(&last))
            .unwrap_err()
            .starts_with("the new urf list has 0 entries, the last one 2")
    );
}

/// `last` comes from the status file on disk: a name this build doesn't
/// count is ignored, and no count overflows (the 32-bit image aborts on a
/// panic).
#[test]
fn the_last_counts_are_read_for_the_known_lists_only() {
    let last = counts(&[("ysf", 8), ("xlx", 500)]);
    assert!(check(doc(8, 4).as_bytes(), Some(&last)).is_ok());
    let last = counts(&[("ysf", usize::MAX)]);
    assert!(
        check(doc(8, 4).as_bytes(), Some(&last))
            .unwrap_err()
            .starts_with("the new ysf list has 8 entries")
    );
    let last = counts(&[("m17", usize::MAX / 100 + 1)]);
    assert!(check(doc(8, 4).as_bytes(), Some(&last)).is_err());
}

/// The file is a download (SR-10): any content is accepted or refused
/// without a panic, and a refusal never quotes the file.
#[test]
fn arbitrary_files_are_checked_without_a_panic() {
    let fixture = doc(3, 2).into_bytes();
    let last = counts(&[("ysf", 3), ("m17", 2), ("xlx", 9)]);
    let mut state: u32 = 0x741C;
    let mut next = move || {
        state = state.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        state.to_be_bytes()[1]
    };
    for at in 0..=fixture.len() {
        let _ = check(&fixture[..at], None);
    }
    for _ in 0..3_000 {
        let mut body = fixture.clone();
        for _ in 0..=next() % 3 {
            let at = (usize::from(next()) << 8 | usize::from(next())) % body.len();
            body[at] = if next() % 2 == 0 {
                next()
            } else {
                b"{}[],:\"01 "[usize::from(next()) % 10]
            };
        }
        if let Err(reason) = check(&body, None) {
            assert!(reason.starts_with("the file"), "{reason}");
            assert!(reason.len() < 100, "{reason}");
        }
        // The drop check too, with a name this build doesn't count.
        if let Err(reason) = check(&body, Some(&last)) {
            assert!(
                reason.starts_with("the file") || reason.starts_with("the new "),
                "{reason}"
            );
            assert!(!reason.contains("xlx"), "{reason}");
        }
    }
}

// --- the source ---------------------------------------------------------------

#[test]
fn the_source_takes_its_address_policy_from_the_config() {
    let config = |extra: &str| {
        let text = format!("{}\n{extra}", crate::apply::tests::EXAMPLE);
        ferrospot_config::load_toml(&text).unwrap()
    };
    // No table (every config before the setting): the default source.
    let src = Source::from_config(&config(""));
    assert!(src.enabled);
    assert_eq!(src.url, "https://hostfiles.nz0p.com/reflectors.json");
    assert_eq!(src.addresses, AddressPolicy::Any);
    assert!(src.user_agent().ends_with("; N0CALL)"));
    let own = "[hostfiles.reflectors]\nurl = \"https://hosts.example.org/reflectors.json\"\n";
    let src = Source::from_config(&config(own));
    assert_eq!(src.addresses, AddressPolicy::PublicOnly);
    let src = Source::from_config(&config(&format!(
        "{own}allow_local = true\nenabled = false\n"
    )));
    assert_eq!(src.addresses, AddressPolicy::OwnNetwork);
    assert!(!src.enabled);
}
