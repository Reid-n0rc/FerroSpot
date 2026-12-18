//! Guards the release profile settings that decision 20 depends on: tests run
//! in the dev profile, so nothing else would notice if they were removed.

const WORKSPACE_MANIFEST: &str = include_str!("../../../Cargo.toml");

/// The `key = value` lines of the `[profile.release]` table, without comments.
fn release_profile() -> Vec<(String, String)> {
    let mut in_release = false;
    let mut settings = Vec::new();
    for line in WORKSPACE_MANIFEST.lines() {
        let line = line.split('#').next().unwrap_or_default().trim();
        if line.starts_with('[') {
            in_release = line == "[profile.release]";
        } else if in_release && let Some((key, value)) = line.split_once('=') {
            settings.push((key.trim().to_owned(), value.trim().to_owned()));
        }
    }
    settings
}

fn setting(key: &str) -> Option<String> {
    release_profile()
        .into_iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v)
}

#[test]
fn release_builds_abort_on_integer_overflow() {
    assert_eq!(setting("overflow-checks").as_deref(), Some("true"));
    assert_eq!(setting("panic").as_deref(), Some("\"abort\""));
}

#[test]
fn reader_ignores_other_tables_and_comments() {
    let keys: Vec<String> = release_profile().into_iter().map(|(k, _)| k).collect();
    assert!(keys.contains(&"lto".to_owned()), "{keys:?}");
    assert!(
        !keys.iter().any(|k| k.is_empty() || k.starts_with('#')),
        "{keys:?}"
    );
    assert!(!keys.contains(&"members".to_owned()), "{keys:?}");
}
