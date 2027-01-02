//! An M17 link change becomes the startup link only once m17-gateway
//! reports it made (#930, decision 144). The fake control socket and feed
//! messages only.

use super::*;

/// A hotspot on the live path, linked to M17-M17 C at start, with its
/// socket answering 202; `tweak` runs on the router's state first.
async fn live_bed(
    tag: &str,
    tweak: impl FnOnce(&mut crate::app::State),
) -> (Bed, m17::control::fake::Fake) {
    let bed = Bed::with(tag, &sx1255_linked(), tweak).await;
    std::fs::write(bed.t.paths.hostfiles_dir.join("M17Hosts.txt"), M17_HOSTS).unwrap();
    let socket = m17_control_ini(&bed);
    let fake = m17::control::fake::serve(&socket, 202, "{}");
    (bed, fake)
}

const START_INI: &str = "Name=M17-M17 Module=C";

/// A NACK saves nothing: `[m17]` is byte for byte as it was, and an
/// `established` after it (the wait is over) still saves nothing.
#[tokio::test]
async fn a_refused_live_link_leaves_the_startup_link_as_it_was() {
    let (bed, _fake) = live_bed("links-m17-save-nack", |_| {}).await;
    let before = m17_config(&bed);
    let mut rx = bed.feed.hub().subscribe();
    m17_live_link(&bed, "M17-XOR A").await;
    m17_said(&bed, "t1", "unlinked", "remote", "M17-M17 C");
    m17_said(&bed, "t2", "linking", "remote", "M17-XOR A");
    m17_said(&bed, "t3", "failed", "rejected", "M17-XOR A");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), before);
    assert_eq!(m17_startup(&bed).2, START_INI);
    m17_said(&bed, "t4", "linking", "established", "M17-XOR A");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), before);
    assert!(bed.services.restarted.lock().unwrap().is_empty());
    // A refused link was never made: the panel shows the refusal, and the
    // stream has no save to report (#934).
    assert_eq!(apply_events(&mut rx), Vec::<Value>::new());
}

/// No answer within the wait saves nothing, also when it is established
/// later.
#[tokio::test]
async fn an_unanswered_live_link_saves_nothing() {
    let (bed, _fake) = live_bed("links-m17-save-timeout", |s| {
        s.m17_saves.wait = std::time::Duration::from_millis(50);
    })
    .await;
    let before = m17_config(&bed);
    m17_live_link(&bed, "M17-XOR A").await;
    m17_said(&bed, "t1", "linking", "remote", "M17-XOR A");
    m17_a_moment().await;
    m17_said(&bed, "t2", "linking", "established", "M17-XOR A");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), before);
    assert_eq!(m17_startup(&bed).2, START_INI);
}

/// A second link before the first is established: only the one
/// established for the latest request is saved.
#[tokio::test]
async fn only_the_link_established_for_the_latest_request_is_saved() {
    let (bed, _fake) = live_bed("links-m17-save-second", |_| {}).await;
    let before = m17_config(&bed);
    m17_live_link(&bed, "M17-XOR A").await;
    m17_live_link(&bed, "M17-M17 D").await;
    // m17-gateway carried out the first one before the second.
    m17_said(&bed, "t1", "linking", "established", "M17-XOR A");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), before, "the first one isn't saved");
    m17_said(&bed, "t2", "linking", "established", "M17-M17 D");
    m17_saved(&bed, Some(("M17-M17", "D"))).await;
}

/// *Try again* (unlink, then the same link at once) while still linking:
/// the unlink doesn't stand, so it isn't saved, and a refusal then leaves
/// the startup link as it was. *Cancel* (an unlink that stands) is saved.
#[tokio::test]
async fn an_unlink_is_saved_only_once_it_stands() {
    let (bed, _fake) = live_bed("links-m17-save-unlink", |s| {
        s.m17_saves.settle = std::time::Duration::from_millis(300);
    })
    .await;
    let before = m17_config(&bed);
    m17_live_link(&bed, "M17-XOR A").await;
    m17_said(&bed, "t1", "linking", "remote", "M17-XOR A");
    // Try again.
    let (status, body) = bed.post("m17", json!({"action": "unlink"})).await;
    assert_eq!(
        (status, body["kept"].clone()),
        (StatusCode::ACCEPTED, json!("pending"))
    );
    m17_said(&bed, "t2", "unlinked", "remote", "M17-XOR A");
    m17_live_link(&bed, "M17-XOR A").await;
    m17_said(&bed, "t3", "failed", "rejected", "M17-XOR A");
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    assert_eq!(m17_config(&bed), before);

    // Cancel while linking: the unlink stands, so no link is the startup
    // link, and the link it ended isn't saved when it comes up after all.
    m17_live_link(&bed, "M17-XOR A").await;
    m17_said(&bed, "t4", "linking", "remote", "M17-XOR A");
    let (status, _) = bed.post("m17", json!({"action": "unlink"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    m17_said(&bed, "t5", "unlinked", "remote", "M17-XOR A");
    m17_saved(&bed, None).await;
    m17_said(&bed, "t6", "linking", "established", "M17-XOR A");
    m17_a_moment().await;
    assert_eq!(m17_startup(&bed).0, None);
}

/// A saved link says so on the stream as any apply does; an unlink that
/// stands but can't be saved says it wasn't kept, with no reflector (#934).
#[tokio::test]
async fn the_stream_says_whether_a_live_change_was_kept() {
    let (bed, _fake) = live_bed("links-m17-save-told", |s| {
        s.m17_saves.settle = std::time::Duration::from_millis(50);
    })
    .await;
    let mut rx = bed.feed.hub().subscribe();
    m17_live_link(&bed, "M17-XOR A").await;
    m17_said(&bed, "t1", "linking", "established", "M17-XOR A");
    m17_saved(&bed, Some(("M17-XOR", "A"))).await;
    let told = apply_events(&mut rx);
    assert!(
        told.iter().all(|e| e["applied"] == true) && !told.is_empty(),
        "{told:?}"
    );

    // m17-gateway's broker password is gone, so rendering refuses.
    std::fs::remove_file(bed.t.paths.mqtt_m17_pass()).unwrap();
    let (status, _) = bed.post("m17", json!({"action": "unlink"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    m17_said(&bed, "t2", "unlinked", "remote", "M17-XOR A");
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(
        apply_events(&mut rx),
        [
            json!({ "applied": false, "reason": "link_not_kept", "mode": "m17", "reflector": null, "module": null })
        ]
    );
    assert_eq!(m17_startup(&bed).0.as_deref(), Some("M17-XOR"));
}

/// A link made by radio while an unlink settles: the unlink waits on, and
/// is saved once no link stands again.
#[tokio::test]
async fn an_unlink_waits_on_while_a_link_comes_back() {
    let (bed, _fake) = live_bed("links-m17-save-unlink-back", |s| {
        s.m17_saves.settle = std::time::Duration::from_millis(300);
    })
    .await;
    let before = m17_config(&bed);
    m17_said(&bed, "t1", "linking", "established", "M17-M17 C");
    let (status, _) = bed.post("m17", json!({"action": "unlink"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    m17_said(&bed, "t2", "unlinked", "remote", "M17-M17 C");
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    m17_said(&bed, "t3", "linking", "established", "M17-XOR A");
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    assert_eq!(m17_config(&bed), before);
    m17_said(&bed, "t4", "unlinked", "remote", "M17-XOR A");
    m17_saved(&bed, None).await;
}

/// The hotspot shutting down ends the wait: nothing saved.
#[tokio::test]
async fn shutting_down_saves_nothing() {
    let (bed, _fake) = live_bed("links-m17-save-shutdown", |_| {}).await;
    let before = m17_config(&bed);
    m17_live_link(&bed, "M17-XOR A").await;
    // Told it isn't shutting down: it waits on.
    bed.shutdown.send(false).unwrap();
    m17_a_moment().await;
    bed.shutdown.send(true).unwrap();
    m17_a_moment().await;
    m17_said(&bed, "t1", "linking", "established", "M17-XOR A");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), before);
}

/// An unlink m17-gateway never reports, while a link is up, saves nothing.
#[tokio::test]
async fn an_unanswered_unlink_saves_nothing() {
    let (bed, _fake) = live_bed("links-m17-save-unlink-no", |s| {
        s.m17_saves.wait = std::time::Duration::from_millis(50);
    })
    .await;
    let before = m17_config(&bed);
    m17_said(&bed, "t1", "linking", "established", "M17-M17 C");
    let (status, _) = bed.post("m17", json!({"action": "unlink"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    m17_a_moment().await;
    m17_said(&bed, "t2", "unlinked", "remote", "M17-M17 C");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), before);
}

/// The restart path saves the link first, since m17-gateway starts with
/// it; refused, the startup link it had is put back without another
/// restart, and established, it stays.
#[tokio::test]
async fn the_restart_path_puts_the_startup_link_back_after_a_refusal() {
    let bed = Bed::new("links-m17-save-restart", &sx1255_linked()).await;
    std::fs::write(bed.t.paths.hostfiles_dir.join("M17Hosts.txt"), M17_HOSTS).unwrap();
    let (status, body) = bed
        .post("m17", json!({"action": "link", "target": "M17-XOR A"}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(m17_startup(&bed).2, "Name=M17-XOR Module=A");
    let restarts = bed.services.restarted.lock().unwrap().len();
    m17_said(&bed, "t1", "unlinked", "startup", "M17-XOR A");
    m17_said(&bed, "t2", "failed", "rejected", "M17-XOR A");
    m17_saved(&bed, Some(("M17-M17", "C"))).await;
    assert_eq!(bed.services.restarted.lock().unwrap().len(), restarts);

    // Established: it stays, also after a later refusal.
    let (status, _) = bed
        .post("m17", json!({"action": "link", "target": "M17-XOR B"}))
        .await;
    assert_eq!(status, StatusCode::OK);
    m17_said(&bed, "t3", "linking", "established", "M17-XOR B");
    m17_a_moment().await;
    m17_said(&bed, "t4", "failed", "rejected", "M17-XOR B");
    m17_a_moment().await;
    assert_eq!(m17_startup(&bed).2, "Name=M17-XOR Module=B");

    // Settings saved meanwhile stay as they are.
    let (status, _) = bed
        .post("m17", json!({"action": "link", "target": "M17-XOR C"}))
        .await;
    assert_eq!(status, StatusCode::OK);
    let text = m17_config(&bed).replace("module = \"C\"", "module = \"D\"");
    std::fs::write(&bed.t.paths.config, &text).unwrap();
    m17_said(&bed, "t5", "failed", "rejected", "M17-XOR C");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), text);
}

/// Relinking the restart path to the startup link it has needs nothing
/// put back.
#[tokio::test]
async fn the_restart_path_to_the_same_link_puts_nothing_back() {
    let bed = Bed::new("links-m17-save-restart-same", &sx1255_linked()).await;
    std::fs::write(bed.t.paths.hostfiles_dir.join("M17Hosts.txt"), M17_HOSTS).unwrap();
    let (status, _) = bed
        .post("m17", json!({"action": "link", "target": "M17-M17 C"}))
        .await;
    assert_eq!(status, StatusCode::OK);
    let text = m17_config(&bed);
    m17_said(&bed, "t1", "failed", "rejected", "M17-M17 C");
    m17_a_moment().await;
    assert_eq!(m17_config(&bed), text);
}
