//! Every MQTT topic the pinned G4KLX programs subscribe to (i.e. every topic
//! that can control the hotspot) must be listed in the README section
//! "External broker: protect these topics". An upstream bump that adds a
//! subscription fails here until the docs say who may publish to it.

use std::path::PathBuf;

const SOURCES: &[(&str, &str)] = &[
    ("mmdvm-host", "MMDVMHost/MMDVM-Host.cpp"),
    ("dmr-gateway", "DMRGateway/DMRGateway.cpp"),
    ("ysf-gateway", "YSFClients/YSFGateway/YSFGateway.cpp"),
];

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Topic names in `subscriptions.push_back(std::make_pair("<topic>", ...))`.
fn subscriptions(source: &str) -> Vec<String> {
    source
        .lines()
        .filter(|l| l.contains("subscriptions.push_back"))
        .filter_map(|l| {
            l.split("make_pair(\"")
                .nth(1)?
                .split('"')
                .next()
                .map(str::to_owned)
        })
        .collect()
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
    for (service, file) in SOURCES {
        let path = root().join("upstream").join(file);
        let text = std::fs::read_to_string(&path).unwrap_or_else(|e| {
            panic!(
                "{}: {e} (initialise submodules: git submodule update --init)",
                path.display()
            )
        });
        let topics = subscriptions(&text);
        assert!(
            !topics.is_empty(),
            "no subscriptions found in {file}: parser out of date?"
        );
        for topic in topics {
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
