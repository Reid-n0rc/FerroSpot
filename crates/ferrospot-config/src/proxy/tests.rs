use super::*;
use crate::model::ForwardedHeaders;

#[test]
fn trusted_proxies_take_addresses_and_ranges_of_both_families() {
    for (text, shown) in [
        ("127.0.0.1", "127.0.0.1/32"),
        (" 10.10.10.0/24 ", "10.10.10.0/24"),
        ("172.16.0.0/12", "172.16.0.0/12"),
        ("::1", "::1/128"),
        ("fd00::/8", "fd00::/8"),
        ("2001:db8::/32", "2001:db8::/32"),
    ] {
        assert_eq!(parse_trusted_proxy(text).unwrap().to_string(), shown);
    }
}

#[test]
fn trusted_proxies_refuse_junk_and_every_address() {
    for (text, why) in [
        ("proxy.lan", "IP address"),
        ("", "IP address"),
        ("10.0.0.0/33", "0 to 32"),
        ("fd00::/129", "0 to 128"),
        ("10.0.0.1/8", "host bits"),
        ("0.0.0.0/0", "every address"),
        ("::/0", "every address"),
    ] {
        let err = parse_trusted_proxy(text).unwrap_err();
        assert!(err.contains(why), "{text}: {err}");
    }
}

#[test]
fn the_env_list_is_comma_separated_and_bounded() {
    let list = parse_trusted_proxy_list(" 10.0.0.0/8, ,::1,").unwrap();
    let shown: Vec<_> = list.iter().map(ToString::to_string).collect();
    assert_eq!(shown, ["10.0.0.0/8", "::1/128"]);
    assert_eq!(parse_trusted_proxy_list("  ").unwrap(), []);
    let err = parse_trusted_proxy_list("10.0.0.1, secret-name").unwrap_err();
    assert!(err.starts_with("entry 2: "), "{err}");
    assert!(
        !err.contains("secret-name"),
        "never quotes the value: {err}"
    );
    let many = vec!["10.0.0.1"; MAX_TRUSTED_PROXIES + 1].join(",");
    assert!(
        parse_trusted_proxy_list(&many)
            .unwrap_err()
            .contains("at most 32")
    );
}

#[test]
fn public_urls_parse_to_an_origin() {
    for (text, origin, path) in [
        (
            "https://Hotspot.Example.NET",
            "https://hotspot.example.net",
            "",
        ),
        (
            "https://hotspot.example.net/",
            "https://hotspot.example.net",
            "",
        ),
        (
            "https://hotspot.example.net:443/",
            "https://hotspot.example.net",
            "",
        ),
        (
            "http://hotspot.lan:8080/ferrospot/",
            "http://hotspot.lan:8080",
            "/ferrospot",
        ),
        ("https://h.example.net/a/b", "https://h.example.net", "/a/b"),
        (
            "https://hotspot.example.net./x",
            "https://hotspot.example.net",
            "/x",
        ),
        ("http://192.168.1.5", "http://192.168.1.5", ""),
        (
            "https://[2001:DB8::1]:8443",
            "https://[2001:db8::1]:8443",
            "",
        ),
        (" https://h.example.net ", "https://h.example.net", ""),
    ] {
        let url = PublicUrl::parse(text).unwrap();
        assert_eq!(url.origin(), origin, "{text}");
        assert_eq!(url.path, path, "{text}");
    }
    assert_eq!(
        PublicUrl::parse("https://h.lan:8443/x")
            .unwrap()
            .authority(),
        "h.lan:8443"
    );
    assert_eq!(
        PublicUrl::parse("https://[::1]").unwrap().authority(),
        "[::1]"
    );
    let url = PublicUrl::parse("http://h.lan:81").unwrap();
    assert_eq!(
        (url.https, url.host.as_str(), url.port),
        (false, "h.lan", 81)
    );
}

#[test]
fn bad_public_urls_say_why() {
    for (text, why) in [
        ("hotspot.example.net", "https:// or http://"),
        ("ftp://hotspot.example.net", "https:// or http://"),
        ("https://user:pw@hotspot.example.net", "user name"),
        ("https://hotspot.example.net/?a=1", "query"),
        ("https://hotspot.example.net/#top", "fragment"),
        ("https://hotspot.example.net:0", "port"),
        ("https://", "host name"),
        ("https://-bad-.example", "invalid host"),
        ("https://hotspot.example.net/a/../b", "path"),
        ("https://hotspot.example.net/a//b", "path"),
        ("https://hotspot.example.net/a%20b", "path"),
        ("https://hotspot.example.net/./b", "path"),
        ("https://hot spot", "spaces"),
    ] {
        let err = PublicUrl::parse(text).unwrap_err();
        assert!(err.contains(why), "{text}: {err}");
    }
}

#[test]
fn validation_names_the_setting() {
    let ok = Web {
        trusted_proxies: vec!["172.16.0.0/12".into(), "::1".into()],
        forwarded_headers: ForwardedHeaders::Forwarded,
        public_url: Some("https://hotspot.example.net".into()),
        ..Web::default()
    };
    assert_eq!(validate_web(&ok), []);
    assert_eq!(validate_web(&Web::default()), [], "the defaults are valid");

    let bad = Web {
        trusted_proxies: vec!["10.0.0.1".into(), "0.0.0.0/0".into()],
        public_url: Some("hotspot.example.net".into()),
        ..Web::default()
    };
    let paths: Vec<_> = validate_web(&bad).into_iter().map(|e| e.path).collect();
    assert_eq!(paths, ["web.trusted_proxies[1]", "web.public_url"]);

    let many = Web {
        trusted_proxies: vec!["junk".into(); MAX_TRUSTED_PROXIES + 5],
        ..Web::default()
    };
    let errors = validate_web(&many);
    assert_eq!(errors[0].path, "web.trusted_proxies");
    assert_eq!(
        errors.len(),
        1 + MAX_TRUSTED_PROXIES,
        "no error per extra entry"
    );
}

#[test]
fn the_settings_load_from_toml_with_defaults() {
    let base = include_str!("../../../../examples/ferrospot.toml");
    let config = crate::load_toml(base).unwrap();
    assert_eq!(config.web.trusted_proxies, [] as [String; 0]);
    assert_eq!(config.web.forwarded_headers, ForwardedHeaders::XForwarded);
    assert_eq!(config.web.public_url, None);

    let text = format!(
        "{base}\n[web]\ntrusted_proxies = [\"10.0.0.0/8\"]\nforwarded_headers = \"both\"\n\
         public_url = \"https://h.example.net\"\n"
    );
    let config = crate::load_toml(&text).unwrap();
    assert_eq!(config.web.forwarded_headers, ForwardedHeaders::Both);
    assert_eq!(ForwardedHeaders::XForwarded.as_str(), "x-forwarded");
    assert_eq!(ForwardedHeaders::Forwarded.as_str(), "forwarded");
    assert_eq!(ForwardedHeaders::Both.as_str(), "both");

    let bad = format!("{base}\n[web]\ntrusted_proxies = [\"0.0.0.0/0\"]\n");
    assert!(matches!(
        crate::load_toml(&bad),
        Err(crate::LoadError::Invalid(e)) if e[0].path == "web.trusted_proxies[0]"
    ));
    let bad = format!("{base}\n[web]\nforwarded_headers = \"all\"\n");
    assert!(matches!(
        crate::load_toml(&bad),
        Err(crate::LoadError::Parse(_))
    ));
}

#[test]
fn base_paths_are_normalised() {
    for (text, want) in [
        ("", ""),
        ("/", ""),
        ("  /  ", ""),
        ("/ferrospot", "/ferrospot"),
        ("/ferrospot/", "/ferrospot"),
        ("ferrospot", "/ferrospot"),
        ("ferrospot/", "/ferrospot"),
        (" /radio/hotspot-1 ", "/radio/hotspot-1"),
        ("/a.b_c~d", "/a.b_c~d"),
    ] {
        assert_eq!(parse_base_path(text).as_deref(), Ok(want), "{text:?}");
    }
    let longest = format!("/{}", "a".repeat(MAX_BASE_PATH - 1));
    assert_eq!(parse_base_path(&longest).as_deref(), Ok(longest.as_str()));
}

#[test]
fn bad_base_paths_say_why_without_quoting_them() {
    for (text, why) in [
        ("/fërrospot", "ASCII"),
        ("/ferro\u{7}spot", "control"),
        ("/ferro spot", "spaces"),
        ("/ferrospot?x=1", "query"),
        ("/ferrospot#top", "fragment"),
        ("/ferro%2Fspot", "percent"),
        ("/ferro%2fspot", "percent"),
        ("/a//b", "empty parts"),
        ("//evil.example", "empty parts"),
        ("/a/../b", ". or .."),
        ("/..", ". or .."),
        ("/./a", ". or .."),
        ("/a\\b", "letters, digits"),
        ("/<script>", "letters, digits"),
        ("/a\"b", "letters, digits"),
    ] {
        let err = parse_base_path(text).unwrap_err();
        assert!(err.contains(why), "{text:?}: {err}");
        assert!(!err.contains(text.trim()), "never quotes the value: {err}");
    }
    let long = format!("/{}", "a".repeat(MAX_BASE_PATH));
    assert!(parse_base_path(&long).unwrap_err().contains("at most 64"));
}

#[test]
fn base_path_validation_checks_the_value_and_public_url_path() {
    let with = |base: &str, url: Option<&str>| Web {
        base_path: Some(base.into()),
        public_url: url.map(Into::into),
        ..Web::default()
    };
    // Same path as public_url, the root (a proxy that strips it), or no
    // public_url path at all.
    for (base, url) in [
        ("/ferrospot", Some("https://h.example.net/ferrospot")),
        ("/ferrospot/", Some("https://h.example.net/ferrospot/")),
        ("/", Some("https://h.example.net/ferrospot")),
        ("/ferrospot", Some("https://h.example.net")),
        ("/ferrospot", None),
        // A broken public_url is reported on its own key only.
        ("/ferrospot", Some("h.example.net/other")),
    ] {
        let paths: Vec<_> = validate_web(&with(base, url))
            .into_iter()
            .map(|e| e.path)
            .filter(|p| p == "web.base_path")
            .collect();
        assert_eq!(paths, [] as [String; 0], "{base} {url:?}");
    }
    let errors = validate_web(&with("/other", Some("https://h.example.net/ferrospot")));
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0].path, "web.base_path");
    assert!(errors[0].message.contains("public_url's path"));
    let errors = validate_web(&with("/a/../b", None));
    assert_eq!(errors[0].path, "web.base_path");
}

#[test]
fn base_path_loads_from_toml() {
    let base = include_str!("../../../../examples/ferrospot.toml");
    assert_eq!(crate::load_toml(base).unwrap().web.base_path, None);
    let text = format!("{base}\n[web]\nbase_path = \"/ferrospot/\"\n");
    assert_eq!(
        crate::load_toml(&text).unwrap().web.base_path.as_deref(),
        Some("/ferrospot/"),
        "stored as written, normalised where it is used"
    );
    let bad = format!("{base}\n[web]\nbase_path = \"/a//b\"\n");
    assert!(matches!(
        crate::load_toml(&bad),
        Err(crate::LoadError::Invalid(e)) if e[0].path == "web.base_path"
    ));
}
