use super::*;

fn bundled() -> Vec<Preset> {
    parse(PRESETS_TOML).unwrap()
}

/// A one-preset file; `extra` lines go into the `[[network]]` table.
fn file(extra: &str) -> String {
    format!(
        "schema = 1\n[[network]]\nid = \"x\"\nname = \"X\"\nshort_name = \"X\"\n\
         description = \"An example.\"\nport = 62031\ndocs_site = \"X\"\n\
         docs_url = \"https://x.example\"\nid_rule = \"suffix\"\nprefix = 8\n\
         checked = \"2026-12-22\"\nsources = [\"https://x.example\"]\n{extra}\n\
         [[network.server]]\nlabel = \"X\"\naddress = \"x.example\"\n"
    )
}

#[test]
fn the_bundled_file_loads_with_its_eight_networks() {
    let ids: Vec<_> = presets().iter().map(|p| p.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "brandmeister",
            "tgif",
            "hamthings",
            "systemx",
            "amcomm",
            "adn",
            "bctrbo",
            "freedmr"
        ]
    );
    assert_eq!(presets(), bundled().as_slice());
    // Decision 110: DMR+ and DVSPh are left out, VKDMR waits for part 3.
    for gone in ["dmr+", "dvsph", "vkdmr"] {
        assert!(
            !PRESETS_TOML.contains(&format!("id = \"{gone}\"")),
            "{gone}"
        );
    }
    let servers: usize = presets().iter().map(|p| p.server.len()).sum();
    assert_eq!(servers, 143);
}

#[test]
fn a_broken_file_is_refused_with_the_reason() {
    assert!(parse(&file("password = \"user\"")).is_ok());
    let shared = "password = \"shared\"\nshared_password = \"p\"";
    assert!(parse(&file(shared)).is_ok());
    let cases = [
        (
            "password = \"user\"\nshared_password = \"p\"",
            "shared password",
        ),
        ("password = \"shared\"", "shared password"),
        (
            "password = \"user\"\nrecommended = \"y.example\"",
            "recommended address",
        ),
        (
            "password = \"user\"\nrecommend = \"spread\"",
            "number to spread",
        ),
        (
            "password = \"user\"\ndetect_hosts = [\"Y.example\"]",
            "Y.example isn't",
        ),
    ];
    for (extra, why) in cases {
        let err = parse(&file(extra)).unwrap_err();
        assert!(err.contains(why), "{extra}: {err}");
    }
    let help = format!(
        "password = \"user\"\npassword_help = \"{}\"",
        "a".repeat(101)
    );
    assert!(parse(&file(&help)).unwrap_err().contains("password help"));
    for (from, to, why) in [
        ("schema = 1", "schema = 2", "schema 2"),
        ("An example.", "a".repeat(61).as_str(), "description"),
        ("prefix = 8", "prefix = 1", "prefix"),
        ("2026-12-22", "22.12.2026", "date"),
        (
            "https://x.example\"\nid_rule",
            "http://x.example\"\nid_rule",
            "docs link",
        ),
        (
            "[[network.server]]\nlabel = \"X\"\naddress = \"x.example\"\n",
            "server = []\n",
            "no servers",
        ),
    ] {
        let err = parse(&file("password = \"user\"").replacen(from, to, 1)).unwrap_err();
        assert!(err.contains(why), "{to}: {err}");
    }
    assert!(parse("schema = 1\nnetwork = 3").is_err());
}

#[test]
fn no_host_is_in_two_presets() {
    let one = file("password = \"user\"");
    let twice = format!("{one}{}", one.replacen("schema = 1\n", "", 1));
    assert_eq!(parse(&twice).unwrap_err(), "x: the id is used twice");
    let other = one
        .replacen("schema = 1\n", "", 1)
        .replacen("id = \"x\"", "id = \"y\"", 1);
    assert_eq!(
        parse(&format!("{one}{other}")).unwrap_err(),
        "x.example is in both x and y"
    );
    let elsewhere = other.replacen("address = \"x.example\"", "address = \"y.example\"", 1);
    assert!(parse(&format!("{one}{elsewhere}")).is_ok());
    let by_suffix = elsewhere.replacen(
        "prefix = 8",
        "prefix = 8\ndetect_suffix = [\".example\"]",
        1,
    );
    assert_eq!(
        parse(&format!("{one}{by_suffix}")).unwrap_err(),
        "x.example is in both x and y"
    );
}

#[test]
fn a_stored_address_finds_its_preset_and_server() {
    let all = bundled();
    let (p, s) = detect(&all, " 3102.Master.BrandMeister.network. ").unwrap();
    assert_eq!(
        (p.id.as_str(), s.unwrap().label.as_str()),
        ("brandmeister", "United States 3102")
    );
    let (p, s) = detect(&all, "74.91.114.19").unwrap();
    assert_eq!(
        (p.id.as_str(), s.map(|s| s.number)),
        ("brandmeister", Some(Some(3102)))
    );
    let (p, s) = detect(&all, "9999.master.brandmeister.network").unwrap();
    assert_eq!(
        (p.id.as_str(), s),
        ("brandmeister", None),
        "the domain, not in the list"
    );
    assert_eq!(detect(&all, "tgif.network").unwrap().0.id, "tgif");
    assert_eq!(
        detect(&all, "2601.adn.systems").unwrap().1.unwrap().port,
        Some(55580)
    );
    assert!(detect(&all, "bm-master.example.net").is_none());
    assert!(detect(&all, "brandmeister.network").is_none());
}
