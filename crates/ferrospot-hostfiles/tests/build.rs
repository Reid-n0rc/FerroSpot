//! End to end over captured `DVRef` responses (`tests/fixtures/dvref`).

#![allow(clippy::unwrap_used)]

use std::path::PathBuf;

use ferrospot_hostfiles::model::Snapshot;
use ferrospot_hostfiles::render;
use ferrospot_hostfiles::snapshot::{Gates, Outcome, build};
use serde_json::Value;

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/dvref")
}

fn lenient() -> Gates {
    Gates {
        min_entries: Some(1),
        max_drop: 0.25,
        max_rejected: 1.0,
    }
}

fn ok_build(previous: Option<&Snapshot>) -> (Snapshot, Outcome) {
    let mut o = build(&fixtures(), previous, &lenient(), "2026-12-17T12:00:00Z");
    assert!(o.failures.is_empty(), "{:?}\n{}", o.failures, o.report);
    (o.snapshot.take().unwrap(), o)
}

#[test]
fn builds_every_list_and_rejects_bad_records() {
    let (s, o) = ok_build(None);
    let counts: Vec<_> = s.lists.counts();
    assert_eq!(
        counts,
        [
            ("ysf", 6),
            ("p25", 3),
            ("nxdn", 3),
            ("m17", 3),
            ("urf", 3),
            ("dmr_networks", 3)
        ],
        "{}",
        o.report
    );
    // Synthetic YSF records: numeric user_count, no port, duplicate designator.
    for needle in [
        "`99902`",
        "`99904`",
        "duplicate designator",
        "brand_new_field",
    ] {
        assert!(
            o.report.contains(needle),
            "{needle} missing from report:\n{}",
            o.report
        );
    }
    assert_eq!(s.source.license, "CC-BY-4.0");
    assert!(s.source.attribution.contains("DVRef"));
    // Written JSON reads back under deny_unknown_fields.
    let text = serde_json::to_string(&s).unwrap();
    assert_eq!(serde_json::from_str::<Snapshot>(&text).unwrap(), s);
}

#[test]
fn ysf_hosts_satisfy_every_ysfgateway_read() {
    let (s, _) = ok_build(None);
    let (text, skipped) = render::ysf_hosts_json(&s);
    let doc: Value = serde_json::from_str(&text).unwrap();
    let refl = doc["reflectors"].as_array().unwrap();
    // Null country and the dns-only record are left out; the other four stay.
    assert_eq!(refl.len(), 4, "{skipped:?}");
    let reasons: Vec<_> = skipped.iter().map(|(_, r)| *r).collect();
    assert_eq!(reasons, ["no country", "no IPv4/IPv6 address"]);
    for r in refl {
        // Mirrors the typed reads in the pinned YSFReflectors.cpp.
        assert!(
            r["designator"].is_string() && r["name"].is_string() && r["country"].is_string(),
            "{r}"
        );
        assert!(r["use_xx_prefix"].is_boolean(), "{r}");
        assert!(
            r["user_count"].as_str().is_some_and(|c| c.len() == 3),
            "{r}"
        );
        assert!(
            r["port"].as_u64().is_some_and(|p| p > 0 && p <= 65_535),
            "{r}"
        );
        for k in ["description", "ipv4", "ipv6"] {
            assert!(r[k].is_null() || r[k].is_string(), "{k} in {r}");
        }
        assert!(r["ipv4"].is_string() || r["ipv6"].is_string(), "{r}");
    }
    assert!(doc["_attribution"].as_str().unwrap().contains("DVRef"));
}

#[test]
fn gates_catch_thin_or_shrinking_lists() {
    // Real floors: three entries per list is a broken response.
    let o = build(&fixtures(), None, &Gates::default(), "t");
    assert!(o.snapshot.is_none());
    assert!(
        o.failures
            .iter()
            .any(|f| f.starts_with("ysf: 6 entries, below the floor")),
        "{:?}",
        o.failures
    );
    assert!(
        o.failures
            .iter()
            .any(|f| f.contains("rejected (limit 5 %)")),
        "{:?}",
        o.failures
    );

    // A list that halves since the previous snapshot fails.
    let (mut prev, _) = ok_build(None);
    prev.lists.p25.as_mut().unwrap().count = 6;
    let o = build(&fixtures(), Some(&prev), &lenient(), "t");
    assert_eq!(
        o.failures,
        ["p25: dropped 50.0 % since the previous snapshot (limit 25 %)"]
    );
}

#[test]
fn content_hash_ignores_volatile_fields_only() {
    let (a, _) = ok_build(None);
    let mut b = a.clone();
    b.lists.ysf.as_mut().unwrap().entries[0].last_verified_at = Some("2030-01-01T00:00:00Z".into());
    b.lists.ysf.as_mut().unwrap().upstream_generated_at = "later".into();
    assert_eq!(a.lists.content_hash(), b.lists.content_hash());
    b.lists.ysf.as_mut().unwrap().entries[0].port = Some(42_001);
    assert_ne!(a.lists.content_hash(), b.lists.content_hash());
    // Rebuilding unchanged data says so.
    let (_, o) = ok_build(Some(&a));
    assert!(
        o.report.contains("unchanged since the previous snapshot"),
        "{}",
        o.report
    );
}

#[test]
fn committed_schema_is_current() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("reflectors.schema.json");
    let mut want = serde_json::to_string_pretty(&schemars::schema_for!(Snapshot)).unwrap();
    want.push('\n');
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        std::fs::write(&path, &want).unwrap();
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have == want,
        "reflectors.schema.json is stale: run `UPDATE_GOLDEN=1 cargo test -p ferrospot-hostfiles`"
    );
}
