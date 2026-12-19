//! Naming callers from the DMR ID database (#184).

use std::collections::HashMap;
use std::sync::Arc;

use super::*;
use crate::dmrid::{Caller, Lookup};

/// A database in memory; `broken` makes every lookup fail.
#[derive(Debug, Default)]
struct Fake {
    ids: HashMap<u32, Caller>,
    broken: bool,
}

impl Fake {
    fn with(callers: &[(u32, &str, &str, &str)]) -> Self {
        let ids = callers
            .iter()
            .map(|&(id, callsign, name, city)| {
                (
                    id,
                    Caller {
                        id,
                        callsign: callsign.into(),
                        name: name.into(),
                        city: city.into(),
                        state: if city.is_empty() {
                            String::new()
                        } else {
                            "Missouri".into()
                        },
                        country: if city.is_empty() {
                            String::new()
                        } else {
                            "United States".into()
                        },
                    },
                )
            })
            .collect();
        Self { ids, broken: false }
    }
}

impl Lookup for Fake {
    fn by_id(&self, id: u32) -> std::io::Result<Option<Caller>> {
        if self.broken {
            return Err(std::io::Error::other("disk gone"));
        }
        Ok(self.ids.get(&id).cloned())
    }

    fn by_callsign(&self, callsign: &str) -> std::io::Result<Option<Caller>> {
        if self.broken {
            return Err(std::io::Error::other("disk gone"));
        }
        let cs = callsign
            .split('/')
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase();
        Ok(self.ids.values().find(|c| c.callsign == cs).cloned())
    }
}

fn dmr_start(src: u64, info: &str) -> String {
    format!(
        r#"{{"DMR":{{"timestamp":"2026-12-19T12:00:00Z","source":"network","action":"start","slot":2,"src_id":{src},"dst_id":313136,"group":"yes","src_info":"{info}"}}}}"#
    )
}

fn ysf_start(callsign: &str) -> String {
    format!(
        r#"{{"YSF":{{"timestamp":"2026-12-19T12:01:00Z","source":"rf","action":"start","src_callsign":"{callsign}","dg-id":0}}}}"#
    )
}

fn fake() -> Fake {
    Fake::with(&[
        (3_212_661, "W6IDK", "Jason", "Frenchtown"),
        (3_027_335, "K0ABC", "", ""),
        (3_100_000, "NZ0P", "Derek", "Kansas City"),
    ])
}

#[test]
fn a_dmr_call_gets_callsign_name_and_location() {
    let ids = fake();
    let mut s = Snapshot::default();
    assert!(s.apply_with(
        "mmdvm-host",
        dmr_start(3_212_661, "3212661").as_bytes(),
        "t",
        Some(&ids)
    ));
    let c = &s.last_heard[0];
    assert_eq!(c.from, "W6IDK");
    assert_eq!(c.from_id, Some(3_212_661));
    assert_eq!(c.name.as_deref(), Some("Jason"));
    assert_eq!(
        c.location.as_deref(),
        Some("Frenchtown, Missouri, United States")
    );
    assert_eq!(c.lookup, Some(CallerLookup::Found));
    let json = serde_json::to_value(c).unwrap();
    assert_eq!(json["lookup"], "found");
    assert_eq!(json["name"], "Jason");
    // No name or location in the database: left out.
    s.apply_with(
        "mmdvm-host",
        dmr_start(3_027_335, "").as_bytes(),
        "t",
        Some(&ids),
    );
    let c = &s.last_heard[0];
    assert_eq!(
        (c.from.as_str(), &c.name, &c.location),
        ("K0ABC", &None, &None)
    );
}

#[test]
fn unknown_ids_stay_numeric_and_say_so() {
    let ids = fake();
    let mut s = Snapshot::default();
    s.apply_with(
        "mmdvm-host",
        dmr_start(1_234_567, "1234567").as_bytes(),
        "t",
        Some(&ids),
    );
    let c = &s.last_heard[0];
    assert_eq!(
        (c.from.as_str(), c.lookup),
        ("1234567", Some(CallerLookup::NotFound))
    );
    assert_eq!(serde_json::to_value(c).unwrap()["lookup"], "not_found");
    // An ID past 32 bits can't be in the database.
    s.apply_with(
        "mmdvm-host",
        dmr_start(1 << 40, "").as_bytes(),
        "t",
        Some(&ids),
    );
    assert_eq!(s.last_heard[0].lookup, Some(CallerLookup::NotFound));
    // Without a database nothing is claimed.
    s.apply_with(
        "mmdvm-host",
        dmr_start(3_212_661, "3212661").as_bytes(),
        "t",
        None,
    );
    let c = &s.last_heard[0];
    assert_eq!((c.from.as_str(), c.lookup), ("3212661", None));
    assert!(serde_json::to_value(c).unwrap().get("lookup").is_none());
}

#[test]
fn a_failing_database_leaves_the_call_alone() {
    let ids = Fake {
        broken: true,
        ..fake()
    };
    let mut s = Snapshot::default();
    s.apply_with(
        "mmdvm-host",
        dmr_start(3_212_661, "3212661").as_bytes(),
        "t",
        Some(&ids),
    );
    assert_eq!(
        (s.last_heard[0].from.as_str(), s.last_heard[0].lookup),
        ("3212661", None)
    );
}

#[test]
fn ysf_callers_get_name_and_location_by_callsign() {
    let ids = fake();
    let mut s = Snapshot::default();
    s.apply_with(
        "mmdvm-host",
        ysf_start("nz0p/m").as_bytes(),
        "t",
        Some(&ids),
    );
    let c = &s.last_heard[0];
    assert_eq!(c.from, "nz0p/m", "the callsign as sent");
    assert_eq!(c.name.as_deref(), Some("Derek"));
    assert_eq!(c.lookup, Some(CallerLookup::Found));
    s.apply_with(
        "mmdvm-host",
        ysf_start("KD0SIM").as_bytes(),
        "t",
        Some(&ids),
    );
    assert_eq!(s.last_heard[0].lookup, Some(CallerLookup::NotFound));
    // A call without a callsign isn't looked up.
    s.apply_with("mmdvm-host", ysf_start("").as_bytes(), "t", Some(&ids));
    assert_eq!(s.last_heard[0].lookup, None);
}

#[test]
fn a_new_database_names_the_calls_already_listed() {
    let feed = Feed::default();
    feed.apply(
        "mmdvm-host",
        dmr_start(3_212_661, "3212661").as_bytes(),
        "t",
    );
    feed.apply("mmdvm-host", ysf_start("").as_bytes(), "t");
    assert!(feed.callers().is_none());
    assert_eq!(
        feed.busy_modes(std::time::Duration::ZERO),
        ["DMR".to_owned(), "YSF".to_owned()].into()
    );
    let mut changes = feed.subscribe();
    feed.set_callers(Some(Arc::new(fake())));
    assert!(changes.try_recv().is_ok(), "the change is announced");
    let calls = feed.snapshot().last_heard;
    assert_eq!(calls[1].from, "W6IDK");
    assert_eq!(calls[0].lookup, None, "nothing to look up");
    // Calls already named are not looked up again; nothing changes.
    feed.set_callers(Some(Arc::new(fake())));
    assert!(changes.try_recv().is_err());
    // New calls use the database.
    feed.apply("mmdvm-host", dmr_start(3_100_000, "").as_bytes(), "t2");
    assert_eq!(feed.snapshot().last_heard[0].from, "NZ0P");
    feed.set_callers(None);
    assert!(feed.callers().is_none());
}
