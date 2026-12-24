use super::super::reader::read;
use super::super::report::{Outcome, Report};
use super::*;
use crate::model::{BeaconMode, Modem};

const PISTAR: &str = include_str!("../../../tests/fixtures/import/pistar-mmdvmhost");
const WPSD: &str = include_str!("../../../tests/fixtures/import/wpsd-mmdvmhost");

fn run(text: &str) -> (Result<Draft, Refused>, Report) {
    let file = read(FILE, text.as_bytes()).unwrap();
    let mut report = Report::new(std::slice::from_ref(&file));
    (map(&file, &mut report), report)
}

/// The draft (secrets redacted, as the preview shows it) and the report,
/// against `tests/golden/import/<name>.{toml,report}`.
fn golden(name: &str, text: &str) -> Draft {
    let (draft, report) = run(text);
    let draft = draft.unwrap();
    let toml = crate::secrets::to_toml(&crate::secrets::redact(&draft.config));
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/golden/import");
    let report = report.to_string();
    // Regenerate with `UPDATE_GOLDEN=1 cargo test`, then review the diff.
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(format!("{dir}/{name}.toml"), &toml).unwrap();
        std::fs::write(format!("{dir}/{name}.report"), &report).unwrap();
    }
    let read = |ext| std::fs::read_to_string(format!("{dir}/{name}.{ext}")).unwrap();
    assert_eq!(toml, read("toml"));
    assert_eq!(report, read("report"));
    // The draft is a config FerroSpot reads back as it is.
    let back: Config = toml::from_str(&crate::secrets::to_toml(&draft.config)).unwrap();
    assert_eq!(back, draft.config);
    draft
}

#[test]
fn pistar_file_maps_to_the_expected_draft() {
    let draft = golden("pistar-mmdvmhost", PISTAR);
    let config = &draft.config;
    assert_eq!(draft.login_suffix, None);
    assert_eq!((config.station.dmr_id, config.rf.region), (1_234_567, None));
    assert!(config.dmr.enabled && config.ysf.enabled && config.dstar.enabled);
    assert!(matches!(
        config.modem,
        Modem::Serial {
            rx_offset_hz: -150,
            tx_offset_hz: 200,
            ..
        }
    ));
    let paths: Vec<String> = crate::validate(config)
        .into_iter()
        .map(|e| e.path)
        .collect();
    assert_eq!(paths, [] as [&str; 0]);
}

#[test]
fn wpsd_file_maps_to_the_expected_draft() {
    let draft = golden("wpsd-mmdvmhost", WPSD);
    let config = &draft.config;
    assert_eq!(
        (config.station.dmr_id, draft.login_suffix),
        (1_234_567, Some(1))
    );
    assert_eq!(config.dmr.beacons.mode, BeaconMode::Timed);
    assert!(config.m17.enabled && !config.ysf.enabled);
    assert_eq!(config.station.cw_id.callsign, None);
}

/// Every key is mapped or ignored with a reason, except in sections the
/// import doesn't know, and the display, `[DMR] Id` and `[DMR Network]`
/// (part B).
#[test]
fn only_unknown_sections_and_part_b_stay_unknown() {
    let later = [
        "Mobile GPS",
        "DMR Network",
        "Nextion",
        "NextionDriver",
        "OLED",
        "HD44780",
        "TFT Serial",
        "LCDproc",
    ];
    for text in [PISTAR, WPSD] {
        let (_, report) = run(text);
        for row in report.rows() {
            if row.outcome == Outcome::Unknown {
                let section = row.section.as_deref().unwrap_or_default();
                let part_b = matches!(
                    (section, row.key.as_str()),
                    ("General", "Display") | ("DMR", "Id")
                );
                assert!(part_b || later.contains(&section), "{row:?}");
            }
        }
    }
}

#[test]
fn an_empty_file_gets_the_defaults() {
    let (draft, report) = run("");
    let config = draft.unwrap().config;
    assert_eq!(config.modem, Modem::Null);
    assert_eq!((config.rf.rx_frequency_hz, config.rf.region), (0, None));
    assert_eq!(config.station.cw_id.interval_min, 10);
    for field in [
        "station.callsign",
        "station.dmr_id",
        "rf.region",
        "modem.port",
    ] {
        assert!(report.defaults_used().iter().any(|f| f == field), "{field}");
    }
    assert!(
        report
            .to_string()
            .starts_with("default used: station.dmr_id, ")
    );
}

#[test]
fn unreadable_values_get_the_default_with_a_reason() {
    let text = "[General]\nId=\nDuplex=yes\n[Info]\nRXFrequency=438.8\n[Modem]\nPort=\n";
    let (draft, report) = run(text);
    let config = draft.unwrap().config;
    assert!(!config.station.duplex);
    assert_eq!((config.rf.rx_frequency_hz, config.station.dmr_id), (0, 0));
    assert_eq!(config.modem, Modem::Null);
    let shown = report.to_string();
    for key in ["Id", "Duplex", "RXFrequency", "Port"] {
        assert!(
            shown.contains(&format!("{key}: ignored (invalid_value)")),
            "{shown}"
        );
    }
    // Beacons on with no interval: network mode, as MMDVM-Host reads it.
    let (draft, _) = run("[DMR]\nBeacons=1\n");
    assert_eq!(draft.unwrap().config.dmr.beacons.mode, BeaconMode::Network);
}

/// MMDVM-Host reads a flag as on only when it is 1 (`atoi(value) == 1`).
#[test]
fn flags_are_on_only_when_1() {
    let modes: String = ["DMR", "D-Star", "System Fusion", "M17"]
        .map(|section| format!("[{section}]\nEnable=2\n"))
        .concat();
    let text = format!("[General]\nDuplex=2\n[CW Id]\nEnable=2\n[DMR]\nBeacons=2\n{modes}");
    let config = run(&text).0.unwrap().config;
    assert!(!config.station.duplex && !config.station.cw_id.enabled);
    assert_eq!(config.dmr.beacons.mode, BeaconMode::Off);
    let modes = [config.dmr.enabled, config.dstar.enabled, config.ysf.enabled];
    assert_eq!((modes, config.m17.enabled), ([false; 3], false));
}

#[test]
fn ids_that_cant_be_split_are_refused() {
    for (id, reason) in [
        (
            "123456700",
            "a 9-digit ID is a 7-digit DMR ID and a suffix from 01 to 99",
        ),
        ("012345601", "the first 7 digits aren't a DMR ID"),
        ("1234567890", "a DMR ID has at most 9 digits"),
        ("N0CALL", "a DMR ID has digits only"),
    ] {
        let (draft, _) = run(&format!("[General]\nId={id}\n"));
        let refused = draft.unwrap_err();
        assert_eq!(
            (refused.field, refused.value.as_str()),
            ("station.dmr_id", id)
        );
        assert_eq!(refused.reason, reason);
        assert_eq!(
            refused.to_string(),
            format!("station.dmr_id: {id:?} can't be imported: {reason}")
        );
    }
    // Short IDs are mapped as they are; the validation checks them.
    let (draft, report) = run("[General]\nId=310999\n");
    assert_eq!(draft.unwrap().config.station.dmr_id, 310_999);
    assert!(
        report
            .to_string()
            .contains("Id: mapped to station.dmr_id\n")
    );
}

/// NFR-4: a secret this part doesn't map reaches neither the draft nor the
/// report.
#[test]
fn unmapped_secrets_are_never_shown() {
    let sentinel = "PW-SENTINEL-494";
    let (draft, report) = run(&WPSD.replace("fakepass", sentinel));
    let draft = draft.unwrap();
    assert_eq!(report.secrets_filled(), [] as [&str; 0]);
    for shown in [
        report.to_string(),
        format!("{report:?}"),
        serde_json::to_string(&report).unwrap(),
        format!("{draft:?}"),
        crate::secrets::to_toml(&draft.config),
    ] {
        assert!(!shown.contains(sentinel), "{shown}");
    }
}
