//! Every MQTT topic the pinned G4KLX programs subscribe to (i.e. every topic
//! that can control the hotspot) must be listed in the README section
//! "External broker: protect these topics". An upstream bump that adds a
//! subscription — or changes how subscriptions are registered — fails here
//! until the docs (and, if needed, this scanner) are updated.

use std::path::{Path, PathBuf};

const SERVICE_DIRS: &[(&str, &str)] = &[
    ("mmdvm-host", "MMDVMHost"),
    ("dmr-gateway", "DMRGateway"),
    ("ysf-gateway", "YSFClients/YSFGateway"),
];

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn collect_cpp_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries = std::fs::read_dir(dir).map_err(|e| {
        format!(
            "{}: {e} (initialise submodules: git submodule update --init)",
            dir.display()
        )
    })?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("{}: {e}", dir.display()))?;
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|e| format!("{}: {e}", path.display()))?;
        if file_type.is_dir() {
            collect_cpp_files(&path, out)?;
        } else if file_type.is_file() && path.extension().is_some_and(|ext| ext == "cpp") {
            out.push(path);
        }
    }
    Ok(())
}

/// Remove `//` and `/* ... */` comments while preserving line numbers and string literals.
fn strip_cpp_comments(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = String::with_capacity(source.len());
    let mut i = 0;
    let mut in_string = false;
    let mut in_char = false;
    let mut in_block_comment = false;

    while i < bytes.len() {
        let b = bytes[i];
        if in_block_comment {
            if b == b'*' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                in_block_comment = false;
                i += 2;
            } else {
                if b == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            continue;
        }
        if in_string {
            out.push(b as char);
            if b == b'\\' && i + 1 < bytes.len() {
                out.push(bytes[i + 1] as char);
                i += 2;
            } else {
                if b == b'"' {
                    in_string = false;
                }
                i += 1;
            }
            continue;
        }
        if in_char {
            out.push(b as char);
            if b == b'\\' && i + 1 < bytes.len() {
                out.push(bytes[i + 1] as char);
                i += 2;
            } else {
                if b == b'\'' {
                    in_char = false;
                }
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            in_block_comment = true;
            i += 2;
            continue;
        }
        if b == b'"' {
            in_string = true;
        } else if b == b'\'' {
            in_char = true;
        }
        out.push(b as char);
        i += 1;
    }
    out
}

fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Find every index in `haystack` where `needle` starts on a non-identifier boundary.
fn find_ident_occurrences<'a>(
    haystack: &'a str,
    needle: &'a str,
) -> impl Iterator<Item = usize> + 'a {
    let bytes = haystack.as_bytes();
    haystack.match_indices(needle).filter_map(move |(idx, _)| {
        if idx > 0 && is_ident_char(bytes[idx - 1]) {
            None
        } else {
            Some(idx)
        }
    })
}

/// Extract a string literal topic from `subscriptions.push_back(std::make_pair("<topic>", ...))`.
fn parse_subscription_mutation(rest: &str) -> Option<String> {
    let after_push = rest
        .strip_prefix("subscriptions.push_back")?
        .trim_start()
        .strip_prefix('(')?
        .trim_start();
    let after_pair = after_push
        .strip_prefix("std::make_pair")
        .or_else(|| after_push.strip_prefix("make_pair"))?
        .trim_start()
        .strip_prefix('(')?
        .trim_start()
        .strip_prefix('"')?;
    let end = after_pair.find('"')?;
    let topic = &after_pair[..end];
    if topic.is_empty() {
        return None;
    }
    Some(topic.to_owned())
}

/// Known `CMQTTConnection::onConnect` loop calls in `MQTTConnection.cpp` that
/// subscribe exclusively to the `subscriptions` vector passed to the constructor.
fn is_known_mqtt_connection_dispatch(file_name: &str, rest: &str) -> bool {
    if file_name != "MQTTConnection.cpp" {
        return false;
    }
    let Some(args) = rest
        .strip_prefix("mosquitto_subscribe")
        .and_then(|s| s.trim_start().strip_prefix('('))
    else {
        return false;
    };
    let compact: String = args.chars().filter(|c| !c.is_whitespace()).collect();
    compact.starts_with("mosq,nullptr,topicEx,")
        || compact.starts_with("mosq,nullptr,topic.c_str(),")
}

/// Scan a single `.cpp` file for MQTT subscriptions, failing loudly if any
/// `subscriptions.` mutation or `mosquitto_subscribe(` call does not match a
/// recognized pattern.
fn scan_cpp_source(path: &Path, source: &str) -> Result<Vec<String>, String> {
    let stripped = strip_cpp_comments(source);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    let mut topics = Vec::new();

    for (idx, line) in stripped.lines().enumerate() {
        let line_no = idx + 1;

        for pos in find_ident_occurrences(line, "subscriptions.") {
            let rest = &line[pos..];
            match parse_subscription_mutation(rest) {
                Some(topic) => topics.push(topic),
                None => {
                    return Err(format!(
                        "{}:{line_no}: unrecognized `subscriptions.` pattern: {}",
                        path.display(),
                        line.trim()
                    ));
                }
            }
        }

        for pos in find_ident_occurrences(line, "mosquitto_subscribe") {
            let rest = &line[pos..];
            let after_name = &rest["mosquitto_subscribe".len()..];
            // Ignore longer identifiers such as `mosquitto_subscribe_callback_set`.
            if after_name
                .as_bytes()
                .first()
                .is_some_and(|&b| is_ident_char(b))
            {
                continue;
            }
            if !after_name.trim_start().starts_with('(') {
                continue;
            }
            if !is_known_mqtt_connection_dispatch(file_name, rest) {
                return Err(format!(
                    "{}:{line_no}: unrecognized `mosquitto_subscribe` call: {}",
                    path.display(),
                    line.trim()
                ));
            }
        }
    }

    Ok(topics)
}

#[test]
fn readme_lists_every_upstream_control_topic() {
    let readme = std::fs::read_to_string(root().join("README.md")).unwrap();
    let start = readme
        .find("### External broker: protect these topics")
        .expect("README section missing");
    let end = readme[start..]
        .find("\n## ")
        .map_or(readme.len(), |e| start + e);
    let section = &readme[start..end];

    let mut checked = 0;
    for (service, dir) in SERVICE_DIRS {
        let dir_path = root().join("upstream").join(dir);
        let mut cpp_files = Vec::new();
        collect_cpp_files(&dir_path, &mut cpp_files).unwrap_or_else(|e| panic!("{e}"));
        cpp_files.sort();
        assert!(
            !cpp_files.is_empty(),
            "no .cpp files found under {} (initialise submodules: git submodule update --init)",
            dir_path.display()
        );

        let mut service_topics = Vec::new();
        for path in cpp_files {
            let text = std::fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let topics = scan_cpp_source(&path, &text).unwrap_or_else(|e| panic!("{e}"));
            service_topics.extend(topics);
        }

        assert!(
            !service_topics.is_empty(),
            "no subscriptions found under {dir}: parser out of date?"
        );
        for topic in service_topics {
            let specific = format!("`P/{service}/{topic}`");
            let wildcard = format!("`P/+/{topic}`");
            assert!(
                section.contains(&specific) || section.contains(&wildcard),
                "{service} subscribes to `{topic}`, but the README section lists neither {specific} nor {wildcard}"
            );
            checked += 1;
        }
    }
    assert!(checked >= 5, "only {checked} subscriptions found");
}

#[test]
fn scanner_rejects_unrecognized_subscription_mutations() {
    let path = Path::new("MMDVM-Host.cpp");

    let ok = scan_cpp_source(
        path,
        r#"subscriptions.push_back(std::make_pair("command", CMMDVMHost::onCommand));"#,
    )
    .unwrap();
    assert_eq!(ok, vec!["command"]);

    let err_emplace = scan_cpp_source(
        path,
        r#"subscriptions.emplace_back("hidden", CMMDVMHost::onCommand);"#,
    )
    .unwrap_err();
    assert!(err_emplace.contains("unrecognized `subscriptions.` pattern"));

    let err_dynamic = scan_cpp_source(
        path,
        "subscriptions.push_back(std::make_pair(dynamicTopic, CMMDVMHost::onCommand));",
    )
    .unwrap_err();
    assert!(err_dynamic.contains("unrecognized `subscriptions.` pattern"));

    let err_multiline = scan_cpp_source(
        path,
        "subscriptions.push_back(\n    std::make_pair(\"split\", cb));",
    )
    .unwrap_err();
    assert!(err_multiline.contains("unrecognized `subscriptions.` pattern"));
}

#[test]
fn scanner_rejects_unexpected_mosquitto_subscribe_calls() {
    let mqtt_conn = Path::new("MQTTConnection.cpp");
    let other = Path::new("Other.cpp");

    // Known wrapper calls and callback registration pass.
    let ok = scan_cpp_source(
        mqtt_conn,
        "::mosquitto_subscribe_callback_set(m_mosq, onSubscribe);\n\
         rc = ::mosquitto_subscribe(mosq, nullptr, topicEx, static_cast<int>(p->m_qos));\n\
         rc = ::mosquitto_subscribe(mosq, nullptr, topic.c_str(), static_cast<int>(p->m_qos));\n",
    )
    .unwrap();
    assert_eq!(ok, Vec::<String>::new());

    // Direct mosquitto_subscribe in another .cpp file fails loudly.
    let err_other = scan_cpp_source(
        other,
        r#"rc = ::mosquitto_subscribe(mosq, nullptr, "secret/cmd", 0);"#,
    )
    .unwrap_err();
    assert!(err_other.contains("unrecognized `mosquitto_subscribe` call"));

    // Hardcoded mosquitto_subscribe even inside MQTTConnection.cpp fails loudly.
    let err_hardcoded = scan_cpp_source(
        mqtt_conn,
        r#"rc = ::mosquitto_subscribe(mosq, nullptr, "extra/cmd", 0);"#,
    )
    .unwrap_err();
    assert!(err_hardcoded.contains("unrecognized `mosquitto_subscribe` call"));
}
