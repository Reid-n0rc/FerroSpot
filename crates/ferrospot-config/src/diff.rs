//! What changes between the current config and a candidate, setting by
//! setting, for the preview before an apply (#40, FR-7).
//!
//! The diff is a pure function of two [`Config`]s, so defaults are filled in:
//! leaving out a key that holds its default is no change. Paths use the same
//! form as [`crate::Diagnostic::path`] (`station.callsign`,
//! `dmr.networks[1].password`). Arrays of tables (`dmr.networks`) are compared
//! entry by entry, by position, because their order is the routing order; any
//! other array is one value.
//!
//! Secret settings (any key [`crate::diagnostic`] treats as secret, such as
//! `password`, and everything below one) never carry a value: a change to one
//! is reported with `secret: true` and `old` and `new` left out. The JSON
//! Schema marks the same settings `writeOnly`.
//! In an `options` string only the passphrase items are hidden
//! ([`crate::options::mask`]), so the talkgroups stay readable; a change to
//! the passphrase alone shows as `changed` with equal masked values.
//!
//! Linear in the size of both configs; at most [`MAX_CHANGES`] changes are
//! returned and the rest are only counted in `more`.

use serde::Serialize;
use serde_json::Value;

use crate::Config;
use crate::diagnostic::is_secret_key;

/// Most changes [`diff`] returns; the rest are only counted.
pub const MAX_CHANGES: usize = 500;

/// How a setting changes. Serialised in `snake_case`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    /// Set in the candidate only.
    Added,
    /// Set in the current config only.
    Removed,
    /// Set in both, to different values.
    Changed,
}

/// One changed setting.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    /// Dotted path of the setting, e.g. `dmr.networks[0].port`.
    pub path: String,
    pub kind: ChangeKind,
    /// The current value; `null` when added or secret.
    pub old: Option<Value>,
    /// The candidate's value; `null` when removed or secret.
    pub new: Option<Value>,
    /// The setting is secret: only the fact that it changed is reported.
    pub secret: bool,
}

/// The first [`MAX_CHANGES`] changes, sorted by setting name within each
/// table (arrays by position), and how many more there are.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Changes {
    pub changes: Vec<Change>,
    /// Changes left out of `changes`.
    pub more: usize,
}

/// The settings that differ between `old` (`None`: there is no valid current
/// config, so every setting is added) and `new`.
#[must_use]
pub fn diff(old: Option<&Config>, new: &Config) -> Changes {
    let old = old.map(to_value);
    let new = to_value(new);
    let mut walker = Walker::default();
    walker.walk(&mut String::new(), old.as_ref(), Some(&new), false);
    walker.out
}

fn to_value(config: &Config) -> Value {
    // Every field is a plain string, number, bool, array or table, so this
    // can't fail; `Null` would only make every setting look added.
    serde_json::to_value(config).unwrap_or(Value::Null)
}

#[derive(Default)]
struct Walker {
    out: Changes,
}

/// A value the diff descends into: a table, or an array holding tables.
fn is_container(v: &Value) -> bool {
    match v {
        Value::Object(_) => true,
        Value::Array(items) => items.iter().any(Value::is_object),
        _ => false,
    }
}

impl Walker {
    fn walk(&mut self, path: &mut String, old: Option<&Value>, new: Option<&Value>, secret: bool) {
        // An unset optional setting serialises as `null`: treat it as absent.
        let old = old.filter(|v| !v.is_null());
        let new = new.filter(|v| !v.is_null());
        let old_c = old.filter(|v| is_container(v));
        let new_c = new.filter(|v| is_container(v));
        if old_c.is_none() && new_c.is_none() {
            self.leaf(path, old, new, secret);
            return;
        }
        // A plain value on one side and a table on the other: the plain
        // value goes away (or appears) whole.
        if old_c.is_none() {
            self.leaf(path, old, None, secret);
        }
        if new_c.is_none() {
            self.leaf(path, None, new, secret);
        }
        self.children(path, old_c, new_c, secret);
    }

    fn children(
        &mut self,
        path: &mut String,
        old: Option<&Value>,
        new: Option<&Value>,
        secret: bool,
    ) {
        let len = path.len();
        let empty = serde_json::Map::new();
        let (old_obj, new_obj) = (
            old.and_then(Value::as_object),
            new.and_then(Value::as_object),
        );
        if old_obj.is_some() || new_obj.is_some() {
            let old_map = old_obj.unwrap_or(&empty);
            let new_map = new_obj.unwrap_or(&empty);
            let keys = old_map
                .keys()
                .chain(new_map.keys().filter(|k| !old_map.contains_key(*k)));
            for key in keys {
                if !path.is_empty() {
                    path.push('.');
                }
                path.push_str(key);
                let secret = secret || is_secret_key(key);
                self.walk(path, old_map.get(key), new_map.get(key), secret);
                path.truncate(len);
            }
        }
        let old_items = old.and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
        let new_items = new.and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
        for i in 0..old_items.len().max(new_items.len()) {
            use std::fmt::Write as _;
            let _ = write!(path, "[{i}]");
            self.walk(path, old_items.get(i), new_items.get(i), secret);
            path.truncate(len);
        }
    }

    fn leaf(&mut self, path: &str, old: Option<&Value>, new: Option<&Value>, secret: bool) {
        let kind = match (old, new) {
            (None, None) => return,
            (Some(a), Some(b)) if a == b => return,
            (None, Some(_)) => ChangeKind::Added,
            (Some(_), None) => ChangeKind::Removed,
            (Some(_), Some(_)) => ChangeKind::Changed,
        };
        if self.out.changes.len() >= MAX_CHANGES {
            self.out.more += 1;
            return;
        }
        let options = path.rsplit('.').next() == Some("options");
        let shown = |v: Option<&Value>| match v {
            _ if secret => None,
            // Hide the passphrase inside a network's options (#134). The
            // kind was decided on the real values above, so a change to the
            // passphrase alone is still reported, with equal masked values.
            Some(Value::String(text)) if options => {
                Some(Value::String(crate::options::mask(text).into_owned()))
            }
            v => v.cloned(),
        };
        self.out.changes.push(Change {
            path: path.to_owned(),
            kind,
            old: shown(old),
            new: shown(new),
            secret,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::load_toml;
    use serde_json::json;

    const FULL: &str = include_str!("../tests/fixtures/full.toml");
    const SECRET: &str = "fixture-secret-value-99";

    fn full() -> Config {
        load_toml(FULL).unwrap()
    }

    fn paths(c: &Changes) -> Vec<&str> {
        c.changes.iter().map(|c| c.path.as_str()).collect()
    }

    fn one(c: &Changes) -> &Change {
        assert_eq!(c.changes.len(), 1, "{c:?}");
        &c.changes[0]
    }

    #[test]
    fn same_config_has_no_changes() {
        assert_eq!(diff(Some(&full()), &full()), Changes::default());
    }

    #[test]
    fn a_changed_scalar_shows_both_values() {
        let mut new = full();
        new.station.callsign = "N0CALM".into();
        let c = diff(Some(&full()), &new);
        assert_eq!(
            *one(&c),
            Change {
                path: "station.callsign".into(),
                kind: ChangeKind::Changed,
                old: Some(json!("N0CALL")),
                new: Some(json!("N0CALM")),
                secret: false,
            }
        );
    }

    #[test]
    fn nested_table_fields_get_dotted_paths() {
        let mut new = full();
        new.dmr.networks[1].port = 62032;
        new.dmr.networks[0].pass_all_tg = vec![2];
        let c = diff(Some(&full()), &new);
        assert_eq!(
            paths(&c),
            ["dmr.networks[0].pass_all_tg", "dmr.networks[1].port"]
        );
        // Arrays of numbers are one value.
        assert_eq!(c.changes[0].old, Some(json!([1, 2])));
        assert_eq!(c.changes[0].new, Some(json!([2])));
    }

    #[test]
    fn an_added_network_lists_each_setting_and_hides_its_password() {
        let old = full();
        let mut new = full();
        let mut net = new.dmr.networks[0].clone();
        net.name = "XLX".into();
        net.password = Some(SECRET.into());
        new.dmr.networks.push(net);
        let c = diff(Some(&old), &new);
        assert!(
            c.changes
                .iter()
                .all(|c| c.kind == ChangeKind::Added && c.path.starts_with("dmr.networks[2].")),
            "{c:?}"
        );
        let name = c
            .changes
            .iter()
            .find(|c| c.path.rsplit('.').next() == Some("name"))
            .unwrap();
        assert_eq!(name.new, Some(json!("XLX")));
        let pw = c
            .changes
            .iter()
            .find(|c| c.path == "dmr.networks[2].password")
            .unwrap();
        assert!(pw.secret && pw.old.is_none() && pw.new.is_none());
        assert!(!serde_json::to_string(&c).unwrap().contains(SECRET));
    }

    #[test]
    fn a_removed_network_lists_each_setting() {
        let mut new = full();
        new.dmr.networks.truncate(1);
        let c = diff(Some(&full()), &new);
        assert!(c.changes.len() > 5, "{c:?}");
        for change in &c.changes {
            assert_eq!(change.kind, ChangeKind::Removed, "{change:?}");
            assert!(change.path.starts_with("dmr.networks[1]."), "{change:?}");
            assert!(change.new.is_none());
        }
        let name = c
            .changes
            .iter()
            .find(|c| c.path.rsplit('.').next() == Some("name"))
            .unwrap();
        assert_eq!(name.old, Some(json!("TGIF")));
        assert!(
            !serde_json::to_string(&c)
                .unwrap()
                .contains("fixture-tgif-password")
        );
    }

    #[test]
    fn optional_settings_are_added_and_removed() {
        let mut new = full();
        new.ysf.options = None;
        new.dmr.networks[0].id = Some(123_456_799);
        let c = diff(Some(&full()), &new);
        assert_eq!(c.changes.len(), 2, "{c:?}");
        let id = &c.changes[0];
        assert_eq!(
            (id.path.as_str(), id.kind, &id.old, &id.new),
            (
                "dmr.networks[0].id",
                ChangeKind::Added,
                &None,
                &Some(json!(123_456_799))
            )
        );
        let opt = &c.changes[1];
        assert_eq!(
            (opt.path.as_str(), opt.kind, &opt.old, &opt.new),
            (
                "ysf.options",
                ChangeKind::Removed,
                &Some(json!("20;21;")),
                &None
            )
        );
    }

    #[test]
    fn changed_passwords_are_masked_everywhere() {
        let mut old = full();
        old.mqtt = crate::model::Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some("old-mqtt-secret".into()),
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        let mut new = old.clone();
        new.mqtt = crate::model::Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some(SECRET.into()),
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        new.dmr.networks[0].password = Some(SECRET.into());
        new.dmr.networks[1].password = None;
        let c = diff(Some(&old), &new);
        assert_eq!(
            paths(&c),
            [
                "dmr.networks[0].password",
                "dmr.networks[1].password",
                "mqtt.password"
            ]
        );
        assert_eq!(
            c.changes.iter().map(|c| c.kind).collect::<Vec<_>>(),
            [
                ChangeKind::Changed,
                ChangeKind::Removed,
                ChangeKind::Changed
            ]
        );
        for change in &c.changes {
            assert!(change.secret && change.old.is_none() && change.new.is_none());
        }
        let shown = format!("{}{c:?}", serde_json::to_string(&c).unwrap());
        for secret in [
            SECRET,
            "old-mqtt-secret",
            "fixture-bm-password",
            "fixture-tgif-password",
        ] {
            assert!(!shown.contains(secret), "leaked {secret}: {shown}");
        }
    }

    #[test]
    fn passphrases_inside_options_are_masked() {
        let mut old = full();
        old.dmr.networks[0].options = Some("TS1=1;PASS=old-pass-phrase;TS2=91".into());
        let mut new = old.clone();
        // Only the passphrase changes.
        new.dmr.networks[0].options = Some("TS1=1;pass=fixture-new-phrase;TS2=91".into());
        let c = diff(Some(&old), &new);
        let change = one(&c);
        assert_eq!(
            *change,
            Change {
                path: "dmr.networks[0].options".into(),
                kind: ChangeKind::Changed,
                old: Some(json!("TS1=1;PASS=[hidden];TS2=91")),
                new: Some(json!("TS1=1;pass=[hidden];TS2=91")),
                secret: false,
            }
        );
        // Talkgroups and the passphrase change together: both are visible
        // where they aren't secret.
        new.dmr.networks[0].options = Some("TS1=2;PASS=old-pass-phrase;TS2=91;".into());
        let c = diff(Some(&old), &new);
        assert_eq!(one(&c).new, Some(json!("TS1=2;PASS=[hidden];TS2=91;")));
        // Added and removed options are masked too, and so is every other
        // options string (ysf.options).
        let mut added = full();
        added.dmr.networks[1].options = Some("KEY=fixture-key;TS2=235".into());
        added.ysf.options = Some("PASS=fixture-ysf;20".into());
        let mut removed = added.clone();
        removed.dmr.networks[1].options = None;
        removed.ysf.options = None;
        let mut shown = String::new();
        for c in [
            diff(Some(&full()), &added),
            diff(Some(&added), &removed),
            diff(None, &added),
        ] {
            shown += &serde_json::to_string(&c).unwrap();
        }
        assert!(shown.contains("KEY=[hidden];TS2=235"), "{shown}");
        assert!(shown.contains("PASS=[hidden];20"), "{shown}");
        for secret in [
            "old-pass-phrase",
            "fixture-new-phrase",
            "fixture-key",
            "fixture-ysf",
        ] {
            assert!(!shown.contains(secret), "leaked {secret}: {shown}");
        }
        let c = diff(Some(&old), &new);
        assert!(!format!("{c:?}").contains("old-pass-phrase"));
    }

    #[test]
    fn options_without_a_passphrase_are_shown_as_they_are() {
        let mut new = full();
        new.dmr.networks[0].options = Some("TS1=1;TS2=91;PASS=".into());
        assert_eq!(
            one(&diff(Some(&full()), &new)).new,
            Some(json!("TS1=1;TS2=91;PASS="))
        );
        // Only a key called `options` is parsed: a value elsewhere is not.
        let mut w = Walker::default();
        w.walk(&mut "x.note".into(), None, Some(&json!("PASS=abc")), false);
        assert_eq!(w.out.changes[0].new, Some(json!("PASS=abc")));
    }

    #[test]
    fn an_unchanged_password_is_not_reported() {
        let mut new = full();
        new.dmr.networks[0].name = "BM2".into();
        assert_eq!(paths(&diff(Some(&full()), &new)), ["dmr.networks[0].name"]);
    }

    #[test]
    fn switching_the_broker_mode_reports_each_setting() {
        let old = full();
        let mut new = full();
        new.mqtt = crate::model::Mqtt::External {
            host: "broker.lan".into(),
            port: 1883,
            username: Some("hotspot".into()),
            password: Some(SECRET.into()),
            topic_prefix: None,
            tls: false,
            tls_port: None,
            ca_file: None,
        };
        let c = diff(Some(&old), &new);
        assert_eq!(
            paths(&c),
            [
                "mqtt.mode",
                "mqtt.host",
                "mqtt.password",
                "mqtt.port",
                "mqtt.tls",
                "mqtt.username"
            ]
        );
        assert_eq!(c.changes[0].kind, ChangeKind::Changed);
        assert_eq!(c.changes[0].new, Some(json!("external")));
        assert!(c.changes[2].secret && c.changes[2].new.is_none());
        // And back: the external settings go away.
        let back = diff(Some(&new), &old);
        assert_eq!(back.changes.len(), 6);
        for c in &back.changes {
            let want = if c.path == "mqtt.mode" {
                ChangeKind::Changed
            } else {
                ChangeKind::Removed
            };
            assert_eq!(c.kind, want, "{c:?}");
        }
    }

    #[test]
    fn without_a_current_config_every_setting_is_added() {
        let c = diff(None, &full());
        assert!(c.changes.len() > 20);
        assert!(c.changes.iter().all(|c| c.kind == ChangeKind::Added));
        assert!(c.changes.iter().any(|c| c.path == "station.callsign"));
        let pw = c
            .changes
            .iter()
            .filter(|c| c.path.ends_with("password"))
            .collect::<Vec<_>>();
        assert_eq!(pw.len(), 2);
        assert!(pw.iter().all(|c| c.secret && c.new.is_none()));
    }

    #[test]
    fn a_table_replacing_a_plain_value_reports_both() {
        let mut w = Walker::default();
        w.walk(
            &mut "x".into(),
            Some(&json!(1)),
            Some(&json!({ "a": 2, "password": "p" })),
            false,
        );
        let got: Vec<_> = w
            .out
            .changes
            .iter()
            .map(|c| (c.path.as_str(), c.kind, c.secret))
            .collect();
        assert_eq!(
            got,
            [
                ("x", ChangeKind::Removed, false),
                ("x.a", ChangeKind::Added, false),
                ("x.password", ChangeKind::Added, true),
            ]
        );
        let mut w = Walker::default();
        w.walk(
            &mut "x".into(),
            Some(&json!([{ "a": 1 }])),
            Some(&json!(2)),
            false,
        );
        let got: Vec<_> = w
            .out
            .changes
            .iter()
            .map(|c| (c.path.as_str(), c.kind))
            .collect();
        assert_eq!(
            got,
            [("x", ChangeKind::Added), ("x[0].a", ChangeKind::Removed)]
        );
    }

    #[test]
    fn changes_are_capped() {
        let mut w = Walker::default();
        let old: serde_json::Map<_, _> = (0..MAX_CHANGES + 7)
            .map(|i| (format!("k{i:04}"), json!(i)))
            .collect();
        let new: serde_json::Map<_, _> = old
            .iter()
            .map(|(k, v)| (k.clone(), json!(v.as_u64().unwrap() + 1)))
            .collect();
        w.walk(
            &mut String::new(),
            Some(&Value::Object(old)),
            Some(&Value::Object(new)),
            false,
        );
        assert_eq!(w.out.changes.len(), MAX_CHANGES);
        assert_eq!(w.out.more, 7);
        assert_eq!(w.out.changes[0].path, "k0000");
    }

    #[test]
    fn changes_serialise_with_every_field() {
        let mut new = full();
        new.rf.tx_frequency_hz = 438_800_001;
        let v = serde_json::to_value(diff(Some(&full()), &new)).unwrap();
        assert_eq!(
            v,
            json!({
                "changes": [{
                    "path": "rf.tx_frequency_hz",
                    "kind": "changed",
                    "old": 438_800_000,
                    "new": 438_800_001,
                    "secret": false,
                }],
                "more": 0,
            })
        );
    }

    /// The schema marks as `writeOnly` exactly the settings the diff masks, so
    /// an editor can show password inputs for the same fields.
    #[test]
    fn schema_write_only_fields_are_the_masked_ones() {
        fn walk(v: &Value, masked: &mut Vec<String>, write_only: &mut Vec<String>) {
            match v {
                Value::Object(map) => {
                    if let Some(Value::Object(props)) = map.get("properties") {
                        for (name, prop) in props {
                            if is_secret_key(name) {
                                masked.push(name.clone());
                            }
                            if prop.get("writeOnly") == Some(&Value::Bool(true)) {
                                write_only.push(name.clone());
                            }
                        }
                    }
                    map.values().for_each(|v| walk(v, masked, write_only));
                }
                Value::Array(items) => items.iter().for_each(|v| walk(v, masked, write_only)),
                _ => {}
            }
        }
        let (mut masked, mut write_only) = (Vec::new(), Vec::new());
        walk(&crate::json_schema(), &mut masked, &mut write_only);
        assert_eq!(masked, ["password", "key_file", "password"]);
        assert_eq!(write_only, masked);
    }
}
