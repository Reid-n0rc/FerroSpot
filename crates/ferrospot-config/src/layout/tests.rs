use super::*;
use crate::secrets::redacted_toml;

const EXAMPLE: &str = include_str!("../../../../examples/ferrospot.toml");

/// A hand-written file: comments, an unusual order, formatted values and
/// two networks with comments of their own.
const STORED: &str = r#"# My hotspot. Edited by hand.

[rf]
# 70 cm simplex
rx_frequency_hz = 438_800_000 # the calling channel
tx_frequency_hz = 438_800_000
# Region 2: the Americas
region = "itu2"

[station]
callsign = 'N0CALL'   # mine
dmr_id = 1234567

[modem]
kind = "serial"
port = "/dev/ttyAMA0"

[dmr]
enabled = true
beacons = { mode = "timed", interval_s = 60, duration_s = 3 }

# BrandMeister first
[[dmr.networks]]
name = "BM"
address = "bm.example.org"
password = "bm-secret"

# then TGIF
[[dmr.networks]]
name = "TGIF"
address = "tgif.example.org"
password = "tgif-secret"

# trailing notes stay too
"#;

fn config(text: &str) -> Config {
    toml::from_str(text).unwrap()
}

/// What a client sends back after reading the file through the API, with
/// `edit` applied to the text it got.
fn round_trip(stored: &str, edit: impl Fn(String) -> String) -> String {
    let shown = redacted_toml(stored).unwrap();
    // The placeholders are filled in by `secrets::restore` before this module
    // runs; do the same here.
    let filled = crate::secrets::restore(&edit(shown), Some(stored))
        .unwrap()
        .into_owned();
    assert!(!filled.contains(crate::secrets::PLACEHOLDER));
    filled
}

#[test]
fn a_changed_value_keeps_every_comment_and_the_order() {
    let submitted = round_trip(STORED, |t| t.replace("N0CALL", "N0RC"));
    assert!(
        !submitted.contains('#'),
        "the API drops comments: {submitted}"
    );
    let saved = keep_layout(Some(STORED), &submitted);
    let want = STORED.replace("'N0CALL'", "\"N0RC\"");
    assert_eq!(saved, want);
    assert_eq!(config(&saved), config(&submitted));
}

#[test]
fn the_example_file_survives_a_round_trip_unchanged() {
    let submitted = round_trip(EXAMPLE, |t| t);
    assert_eq!(keep_layout(Some(EXAMPLE), &submitted), EXAMPLE);
}

#[test]
fn a_removed_key_goes_and_an_added_key_comes() {
    let submitted = round_trip(STORED, |t| {
        t.replace("region = \"itu2\"\n", "")
            .replace("[ysf]\n", "[ysf]\nstartup = \"US-KCWide\"\n")
    });
    assert!(submitted.contains("US-KCWide"), "{submitted}");
    let saved = keep_layout(Some(STORED), &submitted);
    assert!(!saved.contains("region ="), "{saved}");
    assert!(saved.contains("startup = \"US-KCWide\""), "{saved}");
    assert!(saved.contains("# 70 cm simplex"), "{saved}");
    assert_eq!(config(&saved), config(&submitted));
}

#[test]
fn defaults_written_out_by_the_round_trip_are_not_added() {
    let submitted = round_trip(STORED, |t| t);
    assert!(submitted.contains("band_check"), "{submitted}");
    let saved = keep_layout(Some(STORED), &submitted);
    assert!(!saved.contains("band_check"), "{saved}");
    assert_eq!(saved, STORED);
}

#[test]
fn an_added_key_that_matters_is_kept_even_inside_a_network() {
    let submitted = round_trip(STORED, |t| {
        t.replacen("name = \"TGIF\"", "name = \"TGIF\"\nid = 123456701", 1)
    });
    let saved = keep_layout(Some(STORED), &submitted);
    assert!(saved.contains("id = 123456701"), "{saved}");
    assert_eq!(config(&saved), config(&submitted));
}

#[test]
fn reordered_networks_keep_their_own_comments() {
    let submitted = round_trip(STORED, |t| {
        let (head, nets) = t.split_once("[[dmr.networks]]").unwrap();
        let mut parts: Vec<&str> = nets.split("[[dmr.networks]]").collect();
        parts.reverse();
        let nets: Vec<String> = parts
            .iter()
            .map(|p| {
                format!(
                    "[[dmr.networks]]{}",
                    p.trim_end_matches('\n').to_owned() + "\n\n"
                )
            })
            .collect();
        format!("{head}{}", nets.concat())
    });
    let saved = keep_layout(Some(STORED), &submitted);
    assert_eq!(config(&saved), config(&submitted));
    let tgif = saved.find("# then TGIF").unwrap();
    let bm = saved.find("# BrandMeister first").unwrap();
    assert!(tgif < bm, "{saved}");
    assert!(saved[tgif..bm].contains("tgif-secret"), "{saved}");
    assert!(saved[bm..].contains("bm-secret"), "{saved}");
}

#[test]
fn a_new_network_is_added_after_the_stored_ones_and_a_removed_one_goes() {
    let submitted = round_trip(STORED, |t| {
        t.replace("name = \"BM\"", "name = \"DMR+\"")
            .replace("bm.example.org", "plus.example.org")
            .replacen(crate::secrets::PLACEHOLDER, "plus-secret", 1)
    });
    let saved = keep_layout(Some(STORED), &submitted);
    assert_eq!(config(&saved), config(&submitted));
    assert!(!saved.contains("bm-secret"), "{saved}");
    assert!(saved.contains("# then TGIF"), "{saved}");
}

#[test]
fn a_network_added_at_the_end_comes_after_the_stored_ones() {
    let submitted = round_trip(STORED, |t| {
        format!(
            "{t}\n[[dmr.networks]]\nname = \"FreeDMR\"\naddress = \"free.example.org\"\npassword = \"free-secret\"\n"
        )
    });
    let saved = keep_layout(Some(STORED), &submitted);
    assert_eq!(config(&saved), config(&submitted));
    let tgif = saved.find("tgif-secret").unwrap();
    let free = saved.find("free-secret").unwrap();
    assert!(tgif < free, "{saved}");
    assert!(saved.contains("# then TGIF"), "{saved}");
}

#[test]
fn an_inline_table_stays_inline_and_takes_the_new_values() {
    let submitted = round_trip(STORED, |t| t.replace("interval_s = 60", "interval_s = 120"));
    let saved = keep_layout(Some(STORED), &submitted);
    assert!(
        saved.contains("beacons = { mode = \"timed\", interval_s = 120, duration_s = 3 }"),
        "{saved}"
    );
}

#[test]
fn a_hand_written_comment_in_the_submitted_document_wins() {
    // Edited after the placeholders were filled: `restore` writes the
    // document out again (apply.rs puts its comments back first).
    let submitted = round_trip(STORED, |t| t).replace(
        "dmr_id = 1234567",
        "# from radioid.net\ndmr_id = 1234567 # checked",
    );
    let saved = keep_layout(Some(STORED), &submitted);
    assert!(
        saved.contains("# from radioid.net\ndmr_id = 1234567 # checked"),
        "{saved}"
    );
    // The table header's own comment is kept: the submitted one has none.
    assert!(saved.contains("# BrandMeister first"), "{saved}");
}

#[test]
fn a_whole_table_can_be_added_or_removed() {
    let with_mqtt = format!("{STORED}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\n");
    let plain = round_trip(STORED, |t| t);
    let without = keep_layout(Some(&with_mqtt), &plain);
    assert!(!without.contains("broker.lan"), "{without}");
    assert_eq!(config(&without), config(&plain));
    let submitted = round_trip(&with_mqtt, |t| t);
    let added = keep_layout(Some(STORED), &submitted);
    assert!(added.contains("host = \"broker.lan\""), "{added}");
    assert_eq!(config(&added), config(&submitted));
}

#[test]
fn a_table_written_inline_or_the_other_way_round() {
    // The file writes [modem] inline: it stays inline.
    let inline = STORED
        .replace(
            "[modem]\nkind = \"serial\"\nport = \"/dev/ttyAMA0\"\n\n",
            "",
        )
        .replacen(
            "\n[rf]",
            "modem = { kind = \"serial\", port = \"/dev/ttyAMA1\" }\n\n[rf]",
            1,
        );
    let submitted = round_trip(STORED, |t| t);
    let saved = keep_layout(Some(&inline), &submitted);
    assert!(
        saved.contains("modem = { kind = \"serial\", port = \"/dev/ttyAMA0\""),
        "{saved}"
    );
    assert_eq!(config(&saved), config(&submitted));
    // A value where the submitted document has a table: the table replaces it.
    let odd = STORED.replace(
        "[dmr]\nenabled = true\n",
        "[dmr]\nenabled = true\nnetworks = 1\n",
    );
    let odd = odd.replace("[[dmr.networks]]", "[[dmr.other]]");
    let saved = keep_layout(Some(&odd), &submitted);
    assert_eq!(config(&saved), config(&submitted));
}

#[test]
fn nothing_to_merge_onto_keeps_the_submitted_text() {
    let submitted = round_trip(STORED, |t| t);
    assert!(matches!(keep_layout(None, &submitted), Cow::Borrowed(_)));
    assert!(matches!(
        keep_layout(Some("not = [toml"), &submitted),
        Cow::Borrowed(_)
    ));
    // A submitted document that doesn't load (an unknown key) is left alone:
    // validation reports it.
    let unknown = format!("{submitted}\n[extra]\nfoo = 1\n");
    assert!(matches!(keep_layout(Some(STORED), &unknown), Cow::Borrowed(t) if t == unknown));
}

#[test]
fn an_unknown_key_in_the_stored_file_is_removed_with_its_value() {
    let stored = STORED.replace("[modem]\n", "[modem]\nlegacy = true\n");
    let submitted = round_trip(STORED, |t| t);
    let saved = keep_layout(Some(&stored), &submitted);
    assert_eq!(saved, STORED);
}

#[test]
fn table_paths_that_dont_exist_find_nothing() {
    let mut doc: DocumentMut = STORED.parse().unwrap();
    let t = doc.as_table_mut();
    assert!(table_at(t, &[Seg::Index(0)]).is_none());
    assert!(table_at(t, &[Seg::Key("nope".into())]).is_none());
    assert!(table_at(t, &[Seg::Key("rf".into()), Seg::Key("region".into())]).is_none());
    let net = [
        Seg::Key("dmr".into()),
        Seg::Key("networks".into()),
        Seg::Index(1),
    ];
    assert_eq!(entry_name(table_at(t, &net).unwrap()), Some("TGIF"));
}

#[test]
fn values_compare_by_content_not_formatting() {
    let v = |s: &str| s.parse::<Value>().unwrap();
    assert!(same_value(&v("'a'"), &v("\"a\"")));
    assert!(same_value(&v("1_000"), &v("1000")));
    assert!(same_value(&v("1.5"), &v("1.50")));
    assert!(same_value(&v("true"), &v("true")));
    assert!(same_value(&v("1979-05-27"), &v("1979-05-27")));
    assert!(same_value(&v("[1, 2]"), &v("[1,2]")));
    assert!(!same_value(&v("[1, 2]"), &v("[1]")));
    assert!(same_value(&v("{ a = 1 }"), &v("{a=1}")));
    assert!(!same_value(&v("{ a = 1 }"), &v("{ b = 1 }")));
    assert!(!same_value(&v("1"), &v("\"1\"")));
}
