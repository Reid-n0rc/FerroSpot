//! The resolver on its own, then end to end through [`edge`] and the app
//! router: the `Host` check, the origin guard, the session cookie, the
//! sign-in rate limit and the `/metrics` allowlist.

use std::net::SocketAddr;

use axum::body::Body;
use axum::http::{HeaderValue, StatusCode};
use serde_json::json;
use tower::ServiceExt as _;

use super::*;
use crate::app::{State, router};
use crate::apply::tests::{Recorder, TempLayout};
use crate::auth::{Auth, LocalAccounts, PasswordParams};

const PROXY: &str = "10.0.0.2";

fn ip(s: &str) -> IpAddr {
    s.parse().unwrap()
}

fn web(proxies: &[&str], headers: ForwardedHeaders, public_url: Option<&str>) -> Web {
    Web {
        trusted_proxies: proxies.iter().map(|p| (*p).to_owned()).collect(),
        forwarded_headers: headers,
        public_url: public_url.map(str::to_owned),
        ..Web::default()
    }
}

fn trust(proxies: &[&str], headers: ForwardedHeaders) -> Arc<Trust> {
    let (t, errors) = Trust::effective(&web(proxies, headers, None), &Env::default());
    assert_eq!(errors, [] as [String; 0]);
    Arc::new(t)
}

fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
    let mut h = HeaderMap::new();
    for (k, v) in pairs {
        h.append(
            HeaderName::from_bytes(k.as_bytes()).unwrap(),
            HeaderValue::from_str(v).unwrap(),
        );
    }
    h
}

/// The client a request from `peer` with `pairs` resolves to, trusting the
/// proxy network `10.0.0.0/24` and `fd00::/64`.
fn client(mode: ForwardedHeaders, peer: &str, pairs: &[(&str, &str)]) -> Option<IpAddr> {
    let t = trust(&["10.0.0.0/24", "fd00::/64"], mode);
    resolve(&t, Some(ip(peer)), false, &headers(pairs)).client
}

fn env(pairs: &[(&str, &str)]) -> Env {
    Env::from_lookup(|k| {
        pairs
            .iter()
            .find(|(key, _)| *key == k)
            .map(|(_, v)| (*v).to_owned())
    })
}

// --- Settings and the environment -----------------------------------------

#[test]
fn the_environment_wins_over_the_config() {
    let config = web(
        &["192.168.1.0/24"],
        ForwardedHeaders::Forwarded,
        Some("https://config.example.net"),
    );
    let (t, errors) = Trust::effective(&config, &Env::default());
    assert_eq!(errors, [] as [String; 0]);
    assert!(t.trusts(ip("192.168.1.9")));
    assert_eq!(t.headers, ForwardedHeaders::Forwarded);
    assert_eq!(t.public_url.unwrap().host, "config.example.net");

    let e = env(&[
        ("FSP_TRUSTED_PROXIES", " 10.0.0.0/8, ::1 "),
        ("FSP_PUBLIC_URL", "https://env.example.net:8443/fsp"),
    ]);
    let (t, errors) = Trust::effective(&config, &e);
    assert_eq!(errors, [] as [String; 0]);
    assert!(t.trusts(ip("10.1.2.3")) && t.trusts(ip("::1")));
    assert!(
        !t.trusts(ip("192.168.1.9")),
        "the config's list is replaced"
    );
    assert_eq!(
        t.public_url.unwrap().origin(),
        "https://env.example.net:8443"
    );
    assert_eq!(
        t.headers,
        ForwardedHeaders::Forwarded,
        "no env for this one"
    );

    // Blank values mean "use the config file".
    let blank = env(&[("FSP_TRUSTED_PROXIES", "  "), ("FSP_PUBLIC_URL", "")]);
    assert_eq!(blank, Env::default());
    assert_eq!(
        Env::from_process(),
        Env::from_lookup(|k| std::env::var(k).ok())
    );
}

#[test]
fn a_bad_environment_value_fails_closed() {
    let config = web(
        &["192.168.1.0/24"],
        ForwardedHeaders::Both,
        Some("https://config.example.net"),
    );
    let e = env(&[
        ("FSP_TRUSTED_PROXIES", "10.0.0.0/8, 0.0.0.0/0"),
        ("FSP_PUBLIC_URL", "hotspot.example.net"),
    ]);
    let (t, errors) = Trust::effective(&config, &e);
    assert!(
        t.proxies.is_empty(),
        "no proxy trusted, not even the config's"
    );
    assert_eq!(t.public_url, None);
    assert_eq!(errors.len(), 2);
    assert!(
        errors[0].starts_with("FSP_TRUSTED_PROXIES entry 2: "),
        "{errors:?}"
    );
    assert!(
        errors[1].starts_with("FSP_PUBLIC_URL must start"),
        "{errors:?}"
    );
}

/// A config file edited by hand can hold more than validation allows: the
/// live list takes the first [`MAX_TRUSTED_PROXIES`], as from the
/// environment.
#[test]
fn the_config_files_list_is_capped() {
    let many: Vec<String> = (1..=MAX_TRUSTED_PROXIES + 8)
        .map(|i| format!("10.0.{i}.1"))
        .collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    let (t, errors) = Trust::effective(&web(&refs, X, None), &Env::default());
    assert_eq!(errors, [] as [String; 0]);
    assert_eq!(t.proxies.len(), MAX_TRUSTED_PROXIES);
    let last = format!("10.0.{MAX_TRUSTED_PROXIES}.1");
    assert!(t.trusts(ip(&last)));
    let first_dropped = format!("10.0.{}.1", MAX_TRUSTED_PROXIES + 1);
    assert!(!t.trusts(ip(&first_dropped)));
    // Exactly the cap is kept whole.
    let (t, _) = Trust::effective(&web(&refs[..MAX_TRUSTED_PROXIES], X, None), &Env::default());
    assert_eq!(t.proxies.len(), MAX_TRUSTED_PROXIES);
}

#[test]
fn settings_start_with_no_trust_and_follow_the_config() {
    let s = Settings::new(Env::default());
    assert_eq!(*s.current(), Trust::default());
    s.set(&Web::default());
    assert_eq!(*s.current(), Trust::default());
    let w = web(
        &["10.0.0.0/24"],
        ForwardedHeaders::Both,
        Some("https://h.example.net"),
    );
    s.set(&w);
    let first = s.current();
    assert!(first.trusts(ip("10.0.0.7")));
    s.set(&w);
    assert!(Arc::ptr_eq(&first, &s.current()), "unchanged: kept as is");
    // A bad environment value is reported once, and trusts no one.
    let s = Settings::new(env(&[("FSP_TRUSTED_PROXIES", "junk")]));
    s.set(&w);
    assert_eq!(s.current().proxies, []);
}

#[test]
fn the_trust_in_effect_is_summed_up_for_the_log() {
    let e = env(&[("FSP_TRUSTED_PROXIES", "10.0.0.0/24, fd00::/64")]);
    let (t, _) = Trust::effective(&web(&[], X, Some("https://h.example.net:8443")), &e);
    let line = trust_summary(&t, &e);
    for want in [
        "2 trusted (10.0.0.0/24, fd00::/64, from FSP_TRUSTED_PROXIES)",
        "forwarded_headers x-forwarded",
        "public_url https://h.example.net:8443",
    ] {
        assert!(line.contains(want), "{want} in {line}");
    }
    assert!(line.ends_with(", base path /"), "{line}");
    let (t, _) = Trust::effective(&web(&["::1"], F, None), &Env::default());
    let line = trust_summary(&t, &Env::default());
    assert!(
        line.contains("1 trusted (::1/128), forwarded_headers forwarded, public_url none"),
        "{line}"
    );
    let line = trust_summary(&Trust::default(), &Env::default());
    assert!(
        line.contains(
            "no trusted proxies, forwarded headers are ignored (public_url none, base path /)"
        ),
        "{line}"
    );
    // The base path in effect, and public_url's path with it.
    let e = env(&[("FSP_BASE_PATH", "/ferrospot/")]);
    let (t, _) = Trust::effective(&web(&[], X, Some("https://h.example.net/ferrospot")), &e);
    let line = trust_summary(&t, &e);
    assert!(
        line.contains("public_url https://h.example.net/ferrospot, base path /ferrospot)"),
        "{line}"
    );
}

// --- The resolver -----------------------------------------------------------

const X: ForwardedHeaders = ForwardedHeaders::XForwarded;
const F: ForwardedHeaders = ForwardedHeaders::Forwarded;
const B: ForwardedHeaders = ForwardedHeaders::Both;

#[test]
fn x_forwarded_is_the_default_family() {
    assert_eq!(Web::default().forwarded_headers, X);
}

#[test]
fn an_untrusted_peer_cannot_forward_anything() {
    let t = trust(&["10.0.0.0/24"], X);
    let h = headers(&[
        ("x-forwarded-for", "203.0.113.7"),
        ("x-forwarded-proto", "https"),
        ("x-forwarded-host", "evil.example"),
        (
            "forwarded",
            "for=198.51.100.1;proto=https;host=evil.example",
        ),
    ]);
    let r = resolve(&t, Some(ip("192.168.1.50")), false, &h);
    assert_eq!(r.client, Some(ip("192.168.1.50")));
    assert_eq!(
        (r.forwarded_https, r.forwarded_host.as_deref()),
        (None, None)
    );
    assert!(!r.https());
    // The default trusts no one, not even loopback.
    let none = Arc::new(Trust::default());
    let r = resolve(&none, Some(ip("127.0.0.1")), true, &h);
    assert_eq!(r.client, Some(ip("127.0.0.1")));
    assert!(r.https(), "its own TLS still counts");
    // Without a socket peer there is nothing to trust.
    assert_eq!(resolve(&t, None, false, &h).client, None);
}

#[test]
fn one_trusted_hop_names_the_client() {
    assert_eq!(
        client(X, PROXY, &[("x-forwarded-for", "203.0.113.7")]),
        Some(ip("203.0.113.7"))
    );
    assert_eq!(
        client(X, "::ffff:10.0.0.2", &[("x-forwarded-for", "203.0.113.7")]),
        Some(ip("203.0.113.7")),
        "an IPv4-mapped peer is its IPv4 address"
    );
}

#[test]
fn a_proxy_that_names_no_client_leaves_it_unknown() {
    // Never the proxy's own address: that could pass `[metrics] allow` and
    // would put everyone in the proxy's sign-in bucket.
    assert_eq!(client(X, PROXY, &[]), None);
    assert_eq!(client(X, PROXY, &[("x-forwarded-for", " , ")]), None);
    assert_eq!(client(F, PROXY, &[]), None);
}

#[test]
fn trusted_hops_are_skipped_from_the_right() {
    let chain = [("x-forwarded-for", "203.0.113.7, 10.0.0.9, 10.0.0.3")];
    assert_eq!(client(X, PROXY, &chain), Some(ip("203.0.113.7")));
    let lines = [
        ("x-forwarded-for", "203.0.113.7"),
        ("x-forwarded-for", "10.0.0.9, 10.0.0.3"),
    ];
    assert_eq!(client(X, PROXY, &lines), Some(ip("203.0.113.7")));
}

#[test]
fn spoofed_left_entries_are_never_read() {
    // The client sent `1.2.3.4, 10.0.0.5` (or junk); the proxy appended the
    // real address. None of the client's entries counts.
    for sent in ["1.2.3.4, 10.0.0.5", "unknown", "not an address"] {
        let h = format!("{sent}, 198.51.100.20");
        assert_eq!(
            client(X, PROXY, &[("x-forwarded-for", &h)]),
            Some(ip("198.51.100.20")),
            "{sent}"
        );
    }
    for sent in ["for=1.2.3.4", "for=a;for=b", "junk"] {
        let h = format!("{sent}, for=198.51.100.20");
        assert_eq!(
            client(F, PROXY, &[("forwarded", &h)]),
            Some(ip("198.51.100.20")),
            "{sent}"
        );
    }
    // A broken header line of the client's, before the proxy's own line.
    let lines = [
        ("forwarded", r#"for="open"#),
        ("forwarded", "for=198.51.100.20"),
    ];
    assert_eq!(client(F, PROXY, &lines), Some(ip("198.51.100.20")));
}

#[test]
fn when_every_hop_is_trusted_the_leftmost_is_the_client() {
    let h = [("x-forwarded-for", "10.0.0.50, 10.0.0.9")];
    assert_eq!(client(X, PROXY, &h), Some(ip("10.0.0.50")));
}

#[test]
fn ipv6_hops_with_brackets_and_ports() {
    for (value, want) in [
        (r#"for="[2001:db8:cafe::17]:4711""#, "2001:db8:cafe::17"),
        (r#"for="[2001:db8:cafe::17]""#, "2001:db8:cafe::17"),
        (r#"for="192.0.2.43:47011""#, "192.0.2.43"),
        (r#"for="192.0.2.43:_hidden""#, "192.0.2.43"),
        ("for=192.0.2.43", "192.0.2.43"),
        (r#"for="2001:db8::5""#, "2001:db8::5"),
        (r#"for="[fd00::9]", for="[2001:db8::1]:80""#, "2001:db8::1"),
        (r#"for="[2001:db8::1]:80", for="[fd00::9]""#, "2001:db8::1"),
    ] {
        assert_eq!(
            client(F, PROXY, &[("forwarded", value)]),
            Some(ip(want)),
            "{value}"
        );
    }
    for (value, want) in [
        ("[2001:db8::1]:51000", "2001:db8::1"),
        ("2001:db8::1", "2001:db8::1"),
        ("203.0.113.7:8080", "203.0.113.7"),
        ("203.0.113.7, [fd00::3]", "203.0.113.7"),
    ] {
        assert_eq!(
            client(X, "fd00::2", &[("x-forwarded-for", value)]),
            Some(ip(want)),
            "{value}"
        );
    }
}

#[test]
fn unknown_obfuscated_or_malformed_hops_make_the_client_unknown() {
    for value in [
        "for=unknown",
        "for=_hidden",
        r#"for="_x:80""#,
        "proto=https",
        r#"for="""#,
        r#"for="[2001:db8::1]x""#,
        r#"for="[192.0.2.1]""#,
        r#"for="192.0.2.1:""#,
        r#"for="192.0.2.1:123456""#,
        r#"for="hostname:80""#,
        "for=203.0.113.7;proto=https, for=",
        r#"for=203.0.113.7, for="open"#,
    ] {
        assert_eq!(client(F, PROXY, &[("forwarded", value)]), None, "{value}");
    }
    // Behind an unknown hop: unknown, not the trusted hop before it.
    let h = [("x-forwarded-for", "203.0.113.7, unknown, 10.0.0.9")];
    assert_eq!(client(X, PROXY, &h), None);
    let t = trust(&["10.0.0.0/24"], X);
    for (name, bytes) in [
        (X_FORWARDED_FOR, &b"203.0.113.\xff"[..]),
        (header::FORWARDED, &b"for=\xff"[..]),
    ] {
        let mut bad = HeaderMap::new();
        bad.append(name.clone(), HeaderValue::from_bytes(bytes).unwrap());
        for mode in [X, F] {
            let t = trust(&["10.0.0.0/24"], mode);
            assert_eq!(
                resolve(&t, Some(ip(PROXY)), false, &bad).client,
                None,
                "{name}"
            );
        }
    }
    assert_eq!(
        resolve(&t, Some(ip(PROXY)), false, &HeaderMap::new()).client,
        None
    );
}

#[test]
fn quoted_forwarded_values_and_parameters() {
    let t = trust(&["10.0.0.0/24"], F);
    let h = headers(&[(
        "forwarded",
        r#"for=198.51.100.1;proto=http, For="[2001:db8::7]:443" ; PROTO=HTTPS;host="hotspot.example.net:8443";by=_proxy"#,
    )]);
    let r = resolve(&t, Some(ip(PROXY)), false, &h);
    assert_eq!(r.client, Some(ip("2001:db8::7")));
    assert_eq!(r.forwarded_https, Some(true));
    assert_eq!(
        r.forwarded_host.as_deref(),
        Some("hotspot.example.net:8443")
    );
    // Scheme and host come from the nearest element only, never from one
    // further left that a client could have sent.
    let h = headers(&[(
        "forwarded",
        "for=198.51.100.1;proto=https;host=a.example, for=10.0.0.9",
    )]);
    let r = resolve(&t, Some(ip(PROXY)), false, &h);
    assert_eq!(r.client, Some(ip("198.51.100.1")));
    assert_eq!(
        (r.forwarded_https, r.forwarded_host.as_deref()),
        (None, None)
    );
    // A comma inside a quoted value doesn't split the element.
    let h = headers(&[("forwarded", r#"for=198.51.100.1;host="a,b", for=10.0.0.9"#)]);
    assert_eq!(
        resolve(&t, Some(ip(PROXY)), false, &h).client,
        Some(ip("198.51.100.1"))
    );
}

#[test]
fn forwarded_parsing_follows_rfc_7239() {
    let parse = |text: &str| {
        let mut out = Vec::new();
        parse_forwarded(text, &mut out).map(|()| out)
    };
    let e = parse(r#" for=a ;; proto="x\"y\\z" ,, for=b, "#).unwrap();
    assert_eq!(e.len(), 2);
    assert_eq!(e[0].get("proto"), Some(r#"x"y\z"#));
    assert_eq!(e[1].get("for"), Some("b"));
    assert_eq!(e[1].get("proto"), None);
    assert_eq!(parse("").unwrap().len(), 0);
    for bad in [
        "for",
        "for=",
        "=a",
        "for =a",
        "for=a;for=b",
        r#"for="open"#,
        r#"for="a\"#,
        "for=a b",
        r#"for="a"b"#,
        "for=a@b",
    ] {
        assert!(parse(bad).is_none(), "{bad}");
    }
    assert_eq!(
        split_elements(r#"for=a;host="x,\"y", for=b,"#),
        [r#"for=a;host="x,\"y""#, " for=b", ""]
    );
    // Empty elements (`;`) are skipped.
    assert_eq!(
        client(F, PROXY, &[("forwarded", "for=203.0.113.7, ;")]),
        Some(ip("203.0.113.7"))
    );
}

#[test]
fn oversized_forwarded_headers_are_read_from_the_right_only() {
    // The nearest proxy's element counts; the oversized client part doesn't.
    let line = format!("for=1.2.3.4;x={}", "a".repeat(MAX_FORWARDED_BYTES));
    let h = [
        ("forwarded", line.as_str()),
        ("forwarded", "for=198.51.100.20"),
    ];
    assert_eq!(client(F, PROXY, &h), Some(ip("198.51.100.20")));
    // Too long before a client is found: unknown.
    let h = [("forwarded", line.as_str())];
    assert_eq!(client(F, PROXY, &h), None);
    let ours = vec!["for=10.0.0.9"; MAX_HOPS + 1].join(",");
    assert_eq!(client(F, PROXY, &[("forwarded", &ours)]), None);
}

#[test]
fn long_x_forwarded_for_chains_are_read_from_the_right_only() {
    let mut long = vec!["1.2.3.4"; 10_000].join(",");
    long.push_str(", 198.51.100.20");
    assert_eq!(
        client(X, PROXY, &[("x-forwarded-for", &long)]),
        Some(ip("198.51.100.20"))
    );
    // Only our own proxies could make a chain this long; past the bound the
    // client is unknown.
    let ours: Vec<String> = (0..=MAX_HOPS)
        .map(|i| format!("10.0.0.{}", 100 + i))
        .collect();
    let ours = ours.join(",");
    assert_eq!(client(X, PROXY, &[("x-forwarded-for", &ours)]), None);
}

#[test]
fn the_configured_family_is_read_whatever_the_request_carries() {
    let mixed = [
        ("x-forwarded-for", "203.0.113.7"),
        ("x-forwarded-proto", "http"),
        ("forwarded", "for=198.51.100.1;proto=https"),
    ];
    let r = |m, pairs: &[(&str, &str)]| {
        resolve(
            &trust(&["10.0.0.0/24"], m),
            Some(ip(PROXY)),
            false,
            &headers(pairs),
        )
    };
    let x = r(X, &mixed);
    assert_eq!(
        (x.client, x.forwarded_https),
        (Some(ip("203.0.113.7")), Some(false))
    );
    let f = r(F, &mixed);
    assert_eq!(
        (f.client, f.forwarded_https),
        (Some(ip("198.51.100.1")), Some(true))
    );
    // A client adds X-Forwarded-For behind a proxy that writes only
    // Forwarded: with `forwarded` configured, it is ignored.
    let added = [
        ("x-forwarded-for", "6.6.6.6"),
        ("forwarded", "for=198.51.100.1"),
    ];
    assert_eq!(r(F, &added).client, Some(ip("198.51.100.1")));
    // And the other way round.
    let added = [
        ("forwarded", "for=6.6.6.6"),
        ("x-forwarded-for", "198.51.100.1"),
    ];
    assert_eq!(r(X, &added).client, Some(ip("198.51.100.1")));
}

#[test]
fn both_needs_the_two_families_to_agree() {
    let r = |pairs: &[(&str, &str)]| {
        resolve(
            &trust(&["10.0.0.0/24"], B),
            Some(ip(PROXY)),
            false,
            &headers(pairs),
        )
    };
    let agree = r(&[
        ("x-forwarded-for", "203.0.113.7, 10.0.0.9"),
        ("x-forwarded-proto", "https"),
        ("x-forwarded-host", "Hotspot.example.net"),
        (
            "forwarded",
            "for=203.0.113.7;proto=https;host=hotspot.example.net, for=10.0.0.9",
        ),
    ]);
    assert_eq!(agree.client, Some(ip("203.0.113.7")));
    // Scheme and host here come from different elements, so they don't agree.
    assert_eq!(
        (agree.forwarded_https, agree.forwarded_host.as_deref()),
        (None, None)
    );
    let same = r(&[
        ("x-forwarded-for", "203.0.113.7"),
        ("x-forwarded-proto", "https"),
        ("x-forwarded-host", "Hotspot.example.net"),
        (
            "forwarded",
            "for=203.0.113.7;proto=HTTPS;host=hotspot.example.net",
        ),
    ]);
    assert_eq!(same.forwarded_https, Some(true));
    assert_eq!(same.forwarded_host.as_deref(), Some("Hotspot.example.net"));
    // A client that adds one family can't make it agree.
    for pairs in [
        &[
            ("x-forwarded-for", "6.6.6.6"),
            ("forwarded", "for=198.51.100.1"),
        ][..],
        &[
            ("forwarded", "for=6.6.6.6"),
            ("x-forwarded-for", "198.51.100.1"),
        ][..],
        &[("x-forwarded-for", "198.51.100.1")][..],
    ] {
        assert_eq!(r(pairs).client, None, "{pairs:?}");
    }
}

#[test]
fn scheme_and_host_come_from_the_nearest_proxy() {
    let t = trust(&["10.0.0.0/24"], X);
    let r = |pairs: &[(&str, &str)]| resolve(&t, Some(ip(PROXY)), true, &headers(pairs));
    let x = r(&[
        ("x-forwarded-proto", "http, HTTPS"),
        ("x-forwarded-host", "spoof.example, Hotspot.Example.net"),
    ]);
    assert_eq!(x.forwarded_https, Some(true));
    assert_eq!(x.forwarded_host.as_deref(), Some("Hotspot.Example.net"));
    assert!(x.via_tls, "ViaTls is kept as it is");
    let x = r(&[("x-forwarded-proto", "wss"), ("x-forwarded-host", "a b")]);
    assert_eq!(
        (x.forwarded_https, x.forwarded_host.as_deref()),
        (None, None)
    );
    assert!(x.https(), "falls back to FerroSpot's own TLS");
    let x = r(&[("x-forwarded-proto", "http")]);
    assert!(!x.https(), "the proxy's word wins over its link to us");
}

#[test]
fn the_public_url_wins_over_forwarded_host_and_scheme() {
    let w = web(
        &["10.0.0.0/24"],
        X,
        Some("https://hotspot.example.net:8443"),
    );
    let (t, _) = Trust::effective(&w, &Env::default());
    let t = Arc::new(t);
    let h = headers(&[
        ("x-forwarded-for", "203.0.113.7"),
        ("x-forwarded-proto", "http"),
        ("x-forwarded-host", "evil.example"),
    ]);
    let r = resolve(&t, Some(ip(PROXY)), false, &h);
    assert_eq!(r.client, Some(ip("203.0.113.7")));
    assert_eq!(r.forwarded_https, Some(true));
    assert_eq!(
        r.forwarded_host.as_deref(),
        Some("hotspot.example.net:8443")
    );
    // Direct requests keep their own Host and scheme.
    let r = resolve(&t, Some(ip("192.168.1.9")), false, &h);
    assert_eq!(
        (r.forwarded_https, r.forwarded_host.as_deref()),
        (None, None)
    );
}

#[test]
fn without_the_layer_a_request_resolves_as_direct() {
    let mut ext = Extensions::new();
    let r = Resolved::of(&ext);
    assert_eq!((r.client, r.via_tls, r.public_url()), (None, false, None));
    ext.insert(ConnectInfo("192.0.2.9:5000".parse::<SocketAddr>().unwrap()));
    ext.insert(ViaTls);
    let r = Resolved::of(&ext);
    assert_eq!(r.client, Some(ip("192.0.2.9")));
    assert!(r.https());
    assert!(!r.is_public_host("hotspot.example.net"));
}

// --- End to end ---------------------------------------------------------------

struct Edge {
    _t: TempLayout,
    _shutdown: tokio::sync::watch::Sender<bool>,
    app: Router,
}

/// The app behind [`edge`], as `main` serves it: listening on
/// 127.0.0.1:8080 with `allowed_hosts`, trusting `web`'s proxies.
fn edge_app(
    name: &str,
    w: &Web,
    allowed_hosts: &str,
    auth: Option<Arc<Auth>>,
) -> (Edge, Arc<Auth>) {
    let t = TempLayout::new(name);
    let auth = auth.unwrap_or_else(Auth::for_tests);
    let (tx, rx) = tokio::sync::watch::channel(false);
    let mut state = State::with_shutdown(
        t.paths.clone(),
        Arc::new(Recorder::default()),
        rx,
        Arc::clone(&auth),
    );
    state.proxy = Arc::new(Settings::new(Env::default()));
    state.proxy.set(w);
    state.metrics.set(&ferrospot_config::model::Metrics {
        enabled: true,
        // The proxy's own address too: a request that names no client must
        // never pass as the proxy.
        allow: vec!["203.0.113.7".into(), PROXY.into()],
    });
    let proxy = Arc::clone(&state.proxy);
    let allow = Arc::new(Allowlist::new(
        "127.0.0.1:8080".parse().unwrap(),
        allowed_hosts,
    ));
    let app = edge(router(state), allow, proxy);
    (
        Edge {
            _t: t,
            _shutdown: tx,
            app,
        },
        auth,
    )
}

fn req(method: &str, path: &str, peer: &str, pairs: &[(&str, &str)]) -> Request {
    let mut b = Request::builder().method(method).uri(path);
    for (k, v) in pairs {
        b = b.header(*k, *v);
    }
    let mut r = b.body(Body::empty()).unwrap();
    r.extensions_mut().insert(ConnectInfo(
        format!("{peer}:40000").parse::<SocketAddr>().unwrap(),
    ));
    r
}

async fn status(e: &Edge, r: Request) -> StatusCode {
    e.app.clone().oneshot(r).await.unwrap().status()
}

fn proxied() -> Web {
    web(&["10.0.0.0/24"], X, None)
}

#[tokio::test]
async fn the_host_check_reads_the_forwarded_host_from_trusted_proxies_only() {
    let (e, _) = edge_app("proxy-host", &proxied(), "hotspot.example.net", None);
    let health = "/api/v1/health";
    // The proxy talks to us at our loopback address; the browser asked for
    // the public name.
    let fwd = [
        ("host", "127.0.0.1:8080"),
        ("x-forwarded-host", "hotspot.example.net"),
    ];
    assert_eq!(
        status(&e, req("GET", health, PROXY, &fwd)).await,
        StatusCode::OK
    );
    // The proxy's own `Host` must pass as well.
    let internal = [
        ("host", "ferrospot:8080"),
        ("x-forwarded-host", "hotspot.example.net"),
    ];
    assert_eq!(
        status(&e, req("GET", health, PROXY, &internal)).await,
        StatusCode::FORBIDDEN
    );
    // From anyone else the forwarded host means nothing: `Host` is checked.
    let foreign = [
        ("host", "evil.example"),
        ("x-forwarded-host", "hotspot.example.net"),
    ];
    assert_eq!(
        status(&e, req("GET", health, "192.168.1.9", &foreign)).await,
        StatusCode::FORBIDDEN
    );
    // A forwarded name not on the list is refused even from the proxy.
    let evil = [
        ("host", "hotspot.example.net"),
        ("x-forwarded-host", "evil.example"),
    ];
    assert_eq!(
        status(&e, req("GET", health, PROXY, &evil)).await,
        StatusCode::FORBIDDEN
    );
    // Without a forwarded host, the proxy's `Host` is checked.
    let plain = [("host", "hotspot.example.net")];
    assert_eq!(
        status(&e, req("GET", health, PROXY, &plain)).await,
        StatusCode::OK
    );

    // An omitted port is the browser's scheme's default, not our listener's.
    let (e, _) = edge_app(
        "proxy-host-port",
        &proxied(),
        "hotspot.example.net:443",
        None,
    );
    let https = [
        ("host", "127.0.0.1:8080"),
        ("x-forwarded-host", "hotspot.example.net"),
        ("x-forwarded-proto", "https"),
    ];
    assert_eq!(
        status(&e, req("GET", health, PROXY, &https)).await,
        StatusCode::OK
    );
    let http = [
        ("host", "127.0.0.1:8080"),
        ("x-forwarded-host", "hotspot.example.net"),
        ("x-forwarded-proto", "http"),
    ];
    assert_eq!(
        status(&e, req("GET", health, PROXY, &http)).await,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn the_public_url_host_passes_the_host_check() {
    let w = web(
        &[],
        ForwardedHeaders::Both,
        Some("https://Hotspot.Example.net"),
    );
    let (e, _) = edge_app("proxy-public-host", &w, "", None);
    let health = "/api/v1/health";
    for host in [
        "hotspot.example.net",
        "hotspot.example.net:8080",
        "127.0.0.1:8080",
    ] {
        let r = req("GET", health, "192.168.1.9", &[("host", host)]);
        assert_eq!(status(&e, r).await, StatusCode::OK, "{host}");
    }
    let r = req(
        "GET",
        health,
        "192.168.1.9",
        &[("host", "other.example.net")],
    );
    assert_eq!(status(&e, r).await, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn the_origin_check_compares_against_the_external_origin() {
    let (e, _) = edge_app("proxy-origin", &proxied(), "hotspot.example.net", None);
    let health = "/api/v1/health";
    let via = |origin: &'static str| {
        req(
            "GET",
            health,
            PROXY,
            &[
                ("host", "127.0.0.1:8080"),
                ("x-forwarded-host", "hotspot.example.net"),
                ("x-forwarded-proto", "https"),
                ("origin", origin),
            ],
        )
    };
    assert_eq!(
        status(&e, via("https://hotspot.example.net")).await,
        StatusCode::OK
    );
    assert_eq!(
        status(&e, via("https://hotspot.example.net:443")).await,
        StatusCode::OK
    );
    assert_eq!(
        status(&e, via("http://hotspot.example.net")).await,
        StatusCode::FORBIDDEN,
        "scheme"
    );
    assert_eq!(
        status(&e, via("https://127.0.0.1:8080")).await,
        StatusCode::FORBIDDEN
    );
    // Without a proxy, as before: host and port only.
    let direct = req(
        "GET",
        health,
        "127.0.0.1",
        &[
            ("host", "127.0.0.1:8080"),
            ("origin", "http://127.0.0.1:8080"),
        ],
    );
    assert_eq!(status(&e, direct).await, StatusCode::OK);
}

#[tokio::test]
async fn the_public_url_is_an_accepted_origin() {
    let w = web(
        &[],
        ForwardedHeaders::Both,
        Some("https://hotspot.example.net:8443/fsp"),
    );
    let (e, _) = edge_app("proxy-origin-public", &w, "", None);
    let from = |origin: &'static str| {
        req(
            "GET",
            "/api/v1/health",
            "192.168.1.9",
            &[("host", "127.0.0.1:8080"), ("origin", origin)],
        )
    };
    assert_eq!(
        status(&e, from("https://hotspot.example.net:8443")).await,
        StatusCode::OK
    );
    for bad in [
        "https://hotspot.example.net",
        "http://hotspot.example.net:8443",
        "https://other.example.net:8443",
        "https://[bad]:8443",
        "null",
    ] {
        assert_eq!(status(&e, from(bad)).await, StatusCode::FORBIDDEN, "{bad}");
    }
}

/// The `Set-Cookie` of a sign-out, which any request may do.
async fn logout_cookie(e: &Edge, peer: &str, pairs: &[(&str, &str)]) -> String {
    let res = e
        .app
        .clone()
        .oneshot(req("POST", "/api/v1/auth/logout", peer, pairs))
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NO_CONTENT);
    res.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .to_owned()
}

#[tokio::test]
async fn the_cookie_is_secure_when_the_browser_used_https() {
    let (e, _) = edge_app("proxy-cookie", &proxied(), "hotspot.example.net", None);
    let tls_at_proxy = [
        ("host", "hotspot.example.net"),
        ("x-forwarded-proto", "https"),
    ];
    assert!(
        logout_cookie(&e, PROXY, &tls_at_proxy)
            .await
            .contains("; Secure")
    );
    // The family in effect is x-forwarded: a `Forwarded` header isn't
    // read, and since decision 74 it no longer counts from anyone.
    let forwarded = [
        ("host", "hotspot.example.net"),
        ("forwarded", "for=203.0.113.7;proto=https"),
    ];
    assert!(
        !logout_cookie(&e, PROXY, &forwarded)
            .await
            .contains("Secure")
    );
    // Nor does any forwarded scheme from a peer that isn't a trusted proxy.
    for untrusted in [
        [("host", "127.0.0.1:8080"), ("x-forwarded-proto", "https")],
        [("host", "127.0.0.1:8080"), ("forwarded", "proto=https")],
    ] {
        assert!(
            !logout_cookie(&e, "192.168.1.9", &untrusted)
                .await
                .contains("Secure"),
            "{untrusted:?}"
        );
    }
    let http = [
        ("host", "hotspot.example.net"),
        ("x-forwarded-proto", "http"),
    ];
    assert!(!logout_cookie(&e, PROXY, &http).await.contains("Secure"));
    let direct = [("host", "127.0.0.1:8080")];
    assert!(
        !logout_cookie(&e, "127.0.0.1", &direct)
            .await
            .contains("Secure")
    );

    // The public URL: for requests to its host only.
    let w = web(
        &[],
        ForwardedHeaders::Both,
        Some("https://hotspot.example.net"),
    );
    let (e, _) = edge_app("proxy-cookie-public", &w, "", None);
    let public = [("host", "hotspot.example.net")];
    assert!(
        logout_cookie(&e, "192.168.1.9", &public)
            .await
            .contains("; Secure")
    );
    let lan = [("host", "127.0.0.1:8080")];
    assert!(
        !logout_cookie(&e, "127.0.0.1", &lan)
            .await
            .contains("Secure")
    );
    // An http public URL never adds it.
    let w = web(&[], ForwardedHeaders::Both, Some("http://hotspot.lan"));
    let (e, _) = edge_app("proxy-cookie-http", &w, "", None);
    let lan = [("host", "hotspot.lan")];
    assert!(
        !logout_cookie(&e, "127.0.0.1", &lan)
            .await
            .contains("Secure")
    );
}

#[tokio::test]
async fn sign_in_limits_count_per_forwarded_client() {
    let auth = Arc::new(Auth::new(Box::new(LocalAccounts::in_memory(
        PasswordParams::TEST,
    ))));
    auth.identities
        .create_admin("admin", "correct horse battery")
        .unwrap();
    let (e, _) = edge_app("proxy-limit", &proxied(), "", Some(auth));
    let login = |client: &str| {
        let mut r = req(
            "POST",
            "/api/v1/auth/login",
            PROXY,
            &[
                ("host", "127.0.0.1:8080"),
                ("content-type", "application/json"),
                ("x-forwarded-for", client),
            ],
        );
        // One account per client, so the per-account limit stays out of it.
        let user = format!("u{client}");
        *r.body_mut() = Body::from(json!({ "username": user, "password": "wrong" }).to_string());
        r
    };
    for _ in 0..crate::auth::MAX_FAILS_PER_ADDRESS {
        assert_eq!(
            status(&e, login("203.0.113.7")).await,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        status(&e, login("203.0.113.7")).await,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Another client behind the same proxy isn't locked out.
    assert_eq!(
        status(&e, login("198.51.100.20")).await,
        StatusCode::UNAUTHORIZED
    );
    // Clients the proxy doesn't name share one `unknown` bucket, apart from
    // the proxy's own address.
    for _ in 0..crate::auth::MAX_FAILS_PER_ADDRESS {
        assert_eq!(status(&e, login("unknown")).await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        status(&e, login("_hidden")).await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        status(&e, login("10.0.0.2, 198.51.100.21")).await,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn the_metrics_allowlist_checks_the_forwarded_client() {
    let (e, _) = edge_app("proxy-metrics", &proxied(), "", None);
    let path = crate::metrics::PATH;
    let host = ("host", "127.0.0.1:8080");
    let r = req(
        "GET",
        path,
        PROXY,
        &[host, ("x-forwarded-for", "203.0.113.7")],
    );
    assert_eq!(status(&e, r).await, StatusCode::OK);
    let r = req(
        "GET",
        path,
        PROXY,
        &[host, ("x-forwarded-for", "198.51.100.20")],
    );
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED);
    // Not from a trusted proxy: the header means nothing.
    let r = req(
        "GET",
        path,
        "192.168.1.9",
        &[host, ("x-forwarded-for", "203.0.113.7")],
    );
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn by_default_nothing_changes_behind_a_proxy() {
    // No trusted proxies: a request through a proxy is the proxy's.
    let (e, _) = edge_app(
        "proxy-default",
        &Web::default(),
        "hotspot.example.net",
        None,
    );
    let r = req(
        "GET",
        crate::metrics::PATH,
        "10.0.0.3",
        &[
            ("host", "127.0.0.1:8080"),
            ("x-forwarded-for", "203.0.113.7"),
        ],
    );
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED);
    let r = req(
        "GET",
        "/api/v1/health",
        PROXY,
        &[
            ("host", "evil.example"),
            ("x-forwarded-host", "hotspot.example.net"),
        ],
    );
    assert_eq!(status(&e, r).await, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_malformed_forwarded_header_never_passes_as_the_proxy() {
    let (e, _) = edge_app("proxy-malformed", &proxied(), "", None);
    let path = crate::metrics::PATH;
    let host = ("host", "127.0.0.1:8080");
    // The proxy's own scrape without a forwarded client: unknown, refused,
    // although the proxy's address is on the list.
    assert_eq!(
        status(&e, req("GET", path, PROXY, &[host])).await,
        StatusCode::UNAUTHORIZED
    );
    for xff in ["unknown", "203.0.113.7, junk", "_hidden"] {
        let r = req("GET", path, PROXY, &[host, ("x-forwarded-for", xff)]);
        assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED, "{xff}");
    }
    let mut r = req("GET", path, PROXY, &[host]);
    r.headers_mut().insert(
        X_FORWARDED_FOR,
        HeaderValue::from_bytes(b"203.0.113.7\xff").unwrap(),
    );
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED, "non-UTF-8");
    let w = web(&["10.0.0.0/24"], F, None);
    let (e, _) = edge_app("proxy-malformed-f", &w, "", None);
    let r = req(
        "GET",
        path,
        PROXY,
        &[host, ("forwarded", r#"for=203.0.113.7, for="open"#)],
    );
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED);
    let r = req(
        "GET",
        path,
        PROXY,
        &[host, ("forwarded", "for=203.0.113.7")],
    );
    assert_eq!(status(&e, r).await, StatusCode::OK);
}

#[tokio::test]
async fn with_a_public_url_forwarded_host_and_scheme_are_not_read() {
    let w = web(&["10.0.0.0/24"], X, Some("https://hotspot.example.net"));
    let (e, _) = edge_app("proxy-public-wins", &w, "", None);
    let health = "/api/v1/health";
    let via = |pairs: &[(&'static str, &'static str)]| {
        let mut all = vec![
            ("host", "127.0.0.1:8080"),
            ("x-forwarded-for", "203.0.113.7"),
        ];
        all.extend_from_slice(pairs);
        req("GET", health, PROXY, &all)
    };
    // An injected host or scheme changes nothing.
    let injected = [
        ("x-forwarded-host", "evil.example"),
        ("x-forwarded-proto", "http"),
    ];
    assert_eq!(status(&e, via(&injected)).await, StatusCode::OK);
    let origin = [("origin", "https://hotspot.example.net")];
    assert_eq!(status(&e, via(&origin)).await, StatusCode::OK);
    let evil = [
        ("x-forwarded-host", "evil.example"),
        ("origin", "https://evil.example"),
    ];
    assert_eq!(status(&e, via(&evil)).await, StatusCode::FORBIDDEN);
    let http = [
        ("x-forwarded-proto", "http"),
        ("origin", "http://hotspot.example.net"),
    ];
    assert_eq!(status(&e, via(&http)).await, StatusCode::FORBIDDEN);
    // The cookie follows the public URL's scheme, not the forwarded one.
    let cookie = logout_cookie(
        &e,
        PROXY,
        &[("host", "127.0.0.1:8080"), ("x-forwarded-proto", "http")],
    )
    .await;
    assert!(cookie.contains("; Secure"), "{cookie}");
}

// --- Base path (#205 part B) ------------------------------------------------

fn based(base: Option<&str>, proxies: &[&str], h: ForwardedHeaders, url: Option<&str>) -> Web {
    Web {
        base_path: base.map(str::to_owned),
        ..web(proxies, h, url)
    }
}

fn effective(w: &Web, e: &Env) -> (Arc<Trust>, Vec<String>) {
    let (t, errors) = Trust::effective(w, e);
    (Arc::new(t), errors)
}

/// `(mount, base)` of a request from `peer` with `pairs`.
fn prefixes(t: &Arc<Trust>, peer: &str, pairs: &[(&str, &str)]) -> (String, String) {
    let r = resolve(t, Some(ip(peer)), false, &headers(pairs));
    (r.mount, r.base)
}

fn pair(mount: &str, base: &str) -> (String, String) {
    (mount.to_owned(), base.to_owned())
}

#[test]
fn the_base_path_setting_is_where_requests_arrive_and_browsers_look() {
    let (t, errors) = effective(&based(Some("ferrospot/"), &[], X, None), &Env::default());
    assert_eq!(errors, [] as [String; 0]);
    assert_eq!(t.mount(), "/ferrospot");
    assert_eq!(
        prefixes(&t, "192.0.2.1", &[]),
        pair("/ferrospot", "/ferrospot")
    );
    // Unset or the root: none.
    for w in [based(None, &[], X, None), based(Some("/"), &[], X, None)] {
        let (t, _) = effective(&w, &Env::default());
        assert_eq!(prefixes(&t, "192.0.2.1", &[]), pair("", ""));
    }
    // A file edited by hand past validation: ignored.
    let (t, _) = effective(&based(Some("/a/../b"), &[], X, None), &Env::default());
    assert_eq!(t.mount(), "");
}

#[test]
fn fsp_base_path_wins_and_a_bad_one_is_ignored() {
    let w = based(Some("/file"), &[], X, None);
    let (t, errors) = effective(&w, &env(&[("FSP_BASE_PATH", " /env/ ")]));
    assert_eq!((t.mount(), errors.len()), ("/env", 0));
    let (t, errors) = effective(&w, &env(&[("FSP_BASE_PATH", "/")]));
    assert_eq!((t.mount(), errors.len()), ("", 0), "the root, explicitly");
    // Blank is unset: the file's.
    let (t, _) = effective(&w, &env(&[("FSP_BASE_PATH", "  ")]));
    assert_eq!(t.mount(), "/file");
    let (t, errors) = effective(&w, &env(&[("FSP_BASE_PATH", "/a//b")]));
    assert_eq!(
        t.mount(),
        "",
        "fails closed to no base path, as FSP_PUBLIC_URL does"
    );
    assert_eq!(errors.len(), 1);
    assert!(errors[0].starts_with("FSP_BASE_PATH must not have empty parts"));
    assert!(errors[0].contains("ignored until fixed"));
}

#[test]
fn public_urls_path_counts_and_a_mismatch_is_reported() {
    let url = Some("https://h.example.net/ferrospot/");
    // Unset base path: public_url's path is the mount too.
    let (t, errors) = effective(&based(None, &[PROXY], X, url), &Env::default());
    assert_eq!(errors, [] as [String; 0]);
    assert_eq!(
        prefixes(&t, "192.0.2.1", &[]),
        pair("/ferrospot", "/ferrospot")
    );
    assert_eq!(prefixes(&t, PROXY, &[]), pair("/ferrospot", "/ferrospot"));
    // The root: a proxy that strips the path. Direct requests use the root,
    // the proxy's the public path.
    let (t, _) = effective(&based(Some("/"), &[PROXY], X, url), &Env::default());
    assert_eq!(prefixes(&t, "192.0.2.1", &[]), pair("", ""));
    assert_eq!(prefixes(&t, PROXY, &[]), pair("", "/ferrospot"));
    // public_url wins over a forwarded prefix, as over host and scheme.
    let fwd = [("x-forwarded-prefix", "/other")];
    assert_eq!(prefixes(&t, PROXY, &fwd), pair("", "/ferrospot"));
    // An environment value that disagrees is reported (the file's can't be).
    let (t, errors) = effective(
        &based(None, &[PROXY], X, url),
        &env(&[("FSP_BASE_PATH", "/other")]),
    );
    assert_eq!(t.mount(), "/other");
    assert_eq!(errors.len(), 1);
    assert!(errors[0].contains("public_url's path differ"), "{errors:?}");
}

#[test]
fn x_forwarded_prefix_comes_from_trusted_proxies_only() {
    let (t, _) = effective(&based(None, &[PROXY], X, None), &Env::default());
    let fwd = [("x-forwarded-prefix", "/ferrospot/")];
    assert_eq!(prefixes(&t, PROXY, &fwd), pair("", "/ferrospot"));
    assert_eq!(prefixes(&t, "192.0.2.1", &fwd), pair("", ""), "untrusted");
    // The nearest proxy's value; it must overwrite.
    let two = [("x-forwarded-prefix", "/spoof, /ferrospot")];
    assert_eq!(prefixes(&t, PROXY, &two), pair("", "/ferrospot"));
    // In front of a mount the proxy passes through.
    let (t, _) = effective(&based(Some("/inner"), &[PROXY], X, None), &Env::default());
    assert_eq!(
        prefixes(&t, PROXY, &fwd),
        pair("/inner", "/ferrospot/inner")
    );
    // `both` reads it; `forwarded` has none and ignores it.
    let (t, _) = effective(&based(None, &[PROXY], B, None), &Env::default());
    assert_eq!(prefixes(&t, PROXY, &fwd), pair("", "/ferrospot"));
    let (t, _) = effective(&based(None, &[PROXY], F, None), &Env::default());
    assert_eq!(prefixes(&t, PROXY, &fwd), pair("", ""));
}

#[test]
fn a_malformed_forwarded_prefix_is_ignored() {
    let (t, _) = effective(&based(Some("/m"), &[PROXY], X, None), &Env::default());
    for bad in [
        "/../etc",
        "/a/..",
        "//evil.example",
        "/a%2Fb",
        "/a%2fb",
        "/a?b",
        "/a#b",
        "/a b",
        "/\"><script>",
        "/x\\y",
    ] {
        let fwd = [("x-forwarded-prefix", bad)];
        assert_eq!(prefixes(&t, PROXY, &fwd), pair("/m", "/m"), "{bad}");
    }
    // Not even a header value as text: as absent.
    let mut h = HeaderMap::new();
    h.insert(
        X_FORWARDED_PREFIX,
        HeaderValue::from_bytes(b"/f\xc3\xa9").unwrap(),
    );
    let r = resolve(&t, Some(ip(PROXY)), false, &h);
    assert_eq!(r.base, "/m");
    let long = format!("/{}", "a".repeat(64));
    let fwd = [("x-forwarded-prefix", long.as_str())];
    assert_eq!(prefixes(&t, PROXY, &fwd), pair("/m", "/m"));
}

#[test]
fn the_cookie_path_is_the_base_or_the_root() {
    let (t, _) = effective(&based(None, &[PROXY], X, None), &Env::default());
    let r = resolve(&t, Some(ip(PROXY)), false, &HeaderMap::new());
    assert_eq!(r.cookie_path(), "/");
    let r = resolve(
        &t,
        Some(ip(PROXY)),
        false,
        &headers(&[("x-forwarded-prefix", "/hs")]),
    );
    assert_eq!(r.cookie_path(), "/hs");
    assert_eq!(Resolved::of(&Extensions::new()).cookie_path(), "/");
}

/// The app under `/ferrospot`, as `main` serves it.
fn mounted(name: &str) -> Edge {
    let w = based(Some("/ferrospot"), &["10.0.0.0/24"], X, None);
    edge_app(name, &w, "hotspot.example.net", None).0
}

async fn send(e: &Edge, r: Request) -> Response {
    e.app.clone().oneshot(r).await.unwrap()
}

async fn text(res: Response) -> String {
    let bytes = http_body_util::BodyExt::collect(res.into_body())
        .await
        .unwrap()
        .to_bytes();
    String::from_utf8_lossy(&bytes).into_owned()
}

const LOCAL: [(&str, &str); 1] = [("host", "127.0.0.1:8080")];

#[tokio::test]
async fn every_route_is_served_under_the_mount_and_nothing_outside() {
    let e = mounted("base-routes");
    let get = |path: &str| req("GET", path, "127.0.0.1", &LOCAL);
    // The API.
    let res = send(&e, get("/ferrospot/api/v1/auth/session")).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(text(res).await.contains("authenticated"));
    // A stream, with its headers.
    let res = send(&e, get("/ferrospot/api/v1/status/stream")).await;
    assert_eq!(res.headers()[header::CONTENT_TYPE], "text/event-stream");
    assert_eq!(
        res.headers()[header::CACHE_CONTROL],
        "no-cache, no-transform"
    );
    // The web app, also for a deep link, with the CSP unchanged: the page
    // (or, with no web build, the static handler's own answer).
    for path in [
        "/ferrospot/",
        "/ferrospot/activity",
        "/ferrospot/system/about",
    ] {
        let res = send(&e, get(path)).await;
        assert_eq!(
            res.headers()[header::CONTENT_SECURITY_POLICY]
                .to_str()
                .unwrap(),
            crate::app::CSP_HEADER_VALUE,
            "{path}"
        );
        let status = res.status();
        let body = text(res).await;
        assert!(
            (status == StatusCode::OK && body.contains("ferrospot-base"))
                || body == "web UI not built",
            "{path}: {status} {body}"
        );
    }
    // Outside the mount: 404, also for a path that only starts like it.
    for path in [
        "/api/v1/auth/session",
        "/api/v1/status/stream",
        "/",
        "/activity",
        "/ferrospotx/api/v1/health",
        "/FerroSpot/api/v1/health",
        "/%66errospot/api/v1/health",
        "/metrics",
    ] {
        let res = send(&e, get(path)).await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path}");
        assert_eq!(text(res).await, "", "{path}");
    }
}

#[tokio::test]
async fn the_health_check_answers_at_the_mount_and_the_root() {
    let e = mounted("base-health");
    for path in ["/api/v1/health", "/ferrospot/api/v1/health"] {
        let res = send(&e, req("GET", path, "127.0.0.1", &LOCAL)).await;
        assert_eq!(res.status(), StatusCode::OK, "{path}");
        assert!(text(res).await.contains("\"status\":\"ok\""), "{path}");
    }
    // The root's is the health check only.
    let res = send(&e, req("GET", "/api/v1/health/x", "127.0.0.1", &LOCAL)).await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_mount_without_its_slash_is_redirected_to_it() {
    let e = mounted("base-slash");
    let location = |res: &Response| {
        res.headers()
            .get(header::LOCATION)
            .map(|l| l.to_str().unwrap().to_owned())
    };
    let res = send(&e, req("GET", "/ferrospot", "127.0.0.1", &LOCAL)).await;
    // Temporary: the target depends on the request's forwarded prefix.
    assert_eq!(res.status(), StatusCode::TEMPORARY_REDIRECT);
    assert_eq!(location(&res).as_deref(), Some("/ferrospot/"));
    let res = send(&e, req("GET", "/ferrospot?x=1", "127.0.0.1", &LOCAL)).await;
    assert_eq!(location(&res).as_deref(), Some("/ferrospot/?x=1"));
    // Through a proxy that adds its own prefix: the browser's path.
    let fwd = [
        ("host", "hotspot.example.net"),
        ("x-forwarded-prefix", "/radio"),
    ];
    let res = send(&e, req("GET", "/ferrospot", PROXY, &fwd)).await;
    assert_eq!(location(&res).as_deref(), Some("/radio/ferrospot/"));
}

#[tokio::test]
async fn the_checks_see_the_path_without_the_mount() {
    let auth = Arc::new(Auth::new(Box::new(LocalAccounts::in_memory(
        PasswordParams::TEST,
    ))));
    auth.identities
        .create_admin("admin", "correct horse battery")
        .unwrap();
    let w = based(Some("/ferrospot"), &["10.0.0.0/24"], X, None);
    let (e, _) = edge_app("base-checks", &w, "hotspot.example.net", Some(auth));
    // The Host check.
    let evil = [("host", "evil.example")];
    let r = req("GET", "/ferrospot/api/v1/health", "127.0.0.1", &evil);
    assert_eq!(status(&e, r).await, StatusCode::FORBIDDEN);
    // The origin guard on /api.
    let cross = [
        ("host", "127.0.0.1:8080"),
        ("origin", "http://evil.example"),
    ];
    let r = req("POST", "/ferrospot/api/v1/auth/logout", "127.0.0.1", &cross);
    assert_eq!(status(&e, r).await, StatusCode::FORBIDDEN);
    // The sign-in policy: a signed-in-only route.
    let r = req("GET", "/ferrospot/api/v1/config", "127.0.0.1", &LOCAL);
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED);
    // `/metrics` and its address list.
    let allowed = [("host", "127.0.0.1:8080")];
    let r = req("GET", "/ferrospot/metrics", "203.0.113.7", &allowed);
    assert_eq!(status(&e, r).await, StatusCode::OK);
    let r = req("GET", "/ferrospot/metrics", "192.0.2.50", &allowed);
    assert_eq!(status(&e, r).await, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn the_cookie_path_follows_the_base() {
    let e = mounted("base-cookie");
    let set = |path: &'static str, peer: &'static str, pairs: Vec<(&'static str, &'static str)>| {
        let app = e.app.clone();
        async move {
            let res = app.oneshot(req("POST", path, peer, &pairs)).await.unwrap();
            assert_eq!(res.status(), StatusCode::NO_CONTENT, "{path}");
            res.headers()[header::SET_COOKIE]
                .to_str()
                .unwrap()
                .to_owned()
        }
    };
    let direct = set("/ferrospot/api/v1/auth/logout", "127.0.0.1", LOCAL.to_vec()).await;
    assert!(direct.contains("; Path=/ferrospot;"), "{direct}");
    let fwd = vec![
        ("host", "hotspot.example.net"),
        ("x-forwarded-prefix", "/radio"),
    ];
    let proxied = set("/ferrospot/api/v1/auth/logout", PROXY, fwd).await;
    assert!(proxied.contains("; Path=/radio/ferrospot;"), "{proxied}");
    // Without a base path: the root, as before.
    let (plain, _) = edge_app("base-cookie-root", &proxied_web(), "", None);
    let res = plain
        .app
        .clone()
        .oneshot(req("POST", "/api/v1/auth/logout", "127.0.0.1", &LOCAL))
        .await
        .unwrap();
    let cookie = res.headers()[header::SET_COOKIE].to_str().unwrap();
    assert!(cookie.contains("; Path=/;"), "{cookie}");
}

fn proxied_web() -> Web {
    proxied()
}
