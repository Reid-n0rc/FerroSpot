//! The keyed calls against a fake `BrandMeister` (never the real API).

use super::*;
use crate::dmrid::tests::fetch_tests::{Reply, Server, status};

/// A key no output may contain.
const PLANTED: &str = "planted.bm-api-key.508";
const QUICK: Duration = Duration::from_secs(5);

fn settings(api: &str) -> Settings {
    Settings {
        network: "BM".into(),
        api: api.into(),
        device: 319_257_703,
        key: Some(PLANTED.into()),
        callsign: "N0CALL".into(),
    }
}

/// Every action; adding one fails to compile here until it is listed.
fn every_action() -> Vec<Action> {
    let all = vec![
        Action::GetRepeater,
        Action::AddStatic {
            slot: Slot::One,
            group: 312_752,
        },
        Action::RemoveStatic {
            slot: Slot::Two,
            group: 313_136,
        },
        Action::DropDynamicGroups(Slot::Simplex),
        Action::DropCallRoute(Slot::Two),
    ];
    for a in &all {
        match a {
            Action::GetRepeater
            | Action::AddStatic { .. }
            | Action::RemoveStatic { .. }
            | Action::DropDynamicGroups(_)
            | Action::DropCallRoute(_) => {}
        }
    }
    all
}

#[tokio::test]
async fn only_the_allowlisted_calls_go_out_for_this_device() {
    let server = Server::always(status(200, "")).await;
    let s = settings(&server.url("/v2/"));
    let want = [
        "get /v2/device/319257703/action/getrepeater ",
        "post /v2/device/319257703/talkgroup ",
        "delete /v2/device/319257703/talkgroup/2/313136 ",
        "get /v2/device/319257703/action/dropdynamicgroups/0 ",
        "get /v2/device/319257703/action/dropcallroute/2 ",
    ];
    for (i, action) in every_action().into_iter().enumerate() {
        assert_eq!(call(&s, s.device, action, QUICK).await.unwrap(), 200);
        let head = server.request(i);
        assert!(head.starts_with(want[i]), "{head}");
        assert!(
            head.contains(&format!("authorization: bearer {PLANTED}")),
            "{head}"
        );
        // The calls that disconnect the device or change its password.
        for never in ["removecontext", "devicepassword"] {
            assert!(!head.contains(never), "{head}");
        }
    }
    let post = server.request(1);
    assert!(post.contains("content-type: application/json"), "{post}");
    assert!(post.ends_with("{\"group\":312752,\"slot\":1}"), "{post}");
}

#[tokio::test]
async fn anything_else_is_refused_before_a_request_goes_out() {
    let server = Server::always(status(200, "")).await;
    let s = settings(&server.url("/v2"));
    // Each error message, without the key.
    let refused = |r: Result<u16, CallError>| {
        let message = r.unwrap_err().to_string();
        assert!(!message.contains("planted"), "{message}");
        message
    };
    // Another device.
    let other = call(&s, 319_257_704, Action::GetRepeater, QUICK).await;
    assert_eq!(
        refused(other),
        "only this hotspot's own device can be changed"
    );
    // Plain HTTP to anywhere but this machine (TEST-NET-1: would hang).
    let far = settings("http://192.0.2.1/v2");
    let plain = call(&far, far.device, Action::GetRepeater, QUICK).await;
    assert_eq!(refused(plain), "the API key is only sent over HTTPS");
    // No key, an API that isn't a URL, a key that can't be a header.
    let none = Settings {
        key: None,
        ..s.clone()
    };
    let no_key = call(&none, none.device, Action::GetRepeater, QUICK).await;
    assert!(matches!(no_key, Err(CallError::NoKey)));
    let bad_api = settings("ftp://api.example/v2");
    let bad = call(&bad_api, bad_api.device, Action::GetRepeater, QUICK).await;
    assert!(refused(bad).contains("https://"));
    let bad_key = Settings {
        key: Some("planted\nX-Other: 1".into()),
        ..s.clone()
    };
    let header = call(&bad_key, bad_key.device, Action::GetRepeater, QUICK).await;
    assert_eq!(refused(header), "the API key can't be sent");
    assert_eq!(server.count(), 0);
}

/// A server that never answers: the call gives up after its timeout.
#[tokio::test]
async fn a_silent_api_times_out() {
    let server = Server::always(Reply::Silent).await;
    let s = settings(&server.url("/v2"));
    let got = call(
        &s,
        s.device,
        Action::GetRepeater,
        Duration::from_millis(200),
    )
    .await;
    assert!(
        matches!(got, Err(CallError::Fetch(FetchError::Timeout))),
        "{got:?}"
    );
}

/// The settings follow the config: the first enabled `BrandMeister`
/// network while DMR is on, its login ID as the device.
#[test]
fn settings_come_from_the_first_brandmeister_network() {
    let text = crate::apply::tests::EXAMPLE.replace("dmr_id = 1234567", "dmr_id = 3192577")
        + "\n[[dmr.networks]]\nname = \"BM\"\naddress = \"3102.master.brandmeister.network\"\n\
           password = \"pw\"\nessid = 3\napi_key = \"planted\"\n";
    let mut config = ferrospot_config::load_toml(&text).expect("valid");
    config.dmr.enabled = true;
    let s = Settings::from_config(&config).unwrap();
    assert_eq!((s.network.as_str(), s.device), ("BM", 319_257_703));
    assert_eq!(s.key.as_deref(), Some("planted"));
    assert!(!format!("{s:?}").contains("planted"), "{s:?}");
    assert!(!format!("{config:?}").contains("planted"));
    config.dmr.networks[0].enabled = false;
    assert_eq!(Settings::from_config(&config), None);
    config.dmr.networks[0].enabled = true;
    config.dmr.enabled = false;
    assert_eq!(Settings::from_config(&config), None);
}
