//! Don't restart services mid-call (#179). Whether the modes a restart would
//! interrupt are busy, from the feed's calls, and a bounded wait for them to
//! go idle.
//!
//! A mode is busy while a call on it is on air (its start was heard, its end
//! not yet) and for [`HANG_TIME`] after the last one ended, so a reply isn't
//! cut off. A call that has been "on air" for longer than [`STUCK_CALL`]
//! counts as stuck (its end was lost, for example while the broker
//! restarted) and no longer makes its mode busy, so a lost message can't
//! hold back every restart forever.
//!
//! Time is passed in ([`Activity`]) or read from `tokio::time` ([`until_idle`]),
//! so the tests run on a paused clock.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use tokio::sync::watch;
use tokio::time::Instant;

use crate::feed::Feed;

/// How long a mode stays busy after its last call ended.
pub const HANG_TIME: Duration = Duration::from_secs(5);
/// A call on air for longer than this is taken to have lost its end.
/// MMDVM-Host ends a transmission after `[General] Timeout` (180 s by
/// default), so a real call never gets near it.
pub const STUCK_CALL: Duration = Duration::from_mins(15);
/// Longest wait of an apply "when idle" before it gives up.
pub const APPLY_WAIT: Duration = Duration::from_mins(10);
/// How often a wait looks at the feed again.
pub const POLL: Duration = Duration::from_millis(500);

/// When each mode last had a call on air, as the feed saw it.
#[derive(Debug, Default)]
pub struct Activity {
    modes: BTreeMap<String, Seen>,
}

#[derive(Debug, Default, Clone, Copy)]
struct Seen {
    /// On air since then (`None`: no call on air).
    since: Option<Instant>,
    /// When the last call ended.
    ended: Option<Instant>,
}

impl Activity {
    /// The feed changed at `now`: `was` are the modes with a call on air
    /// before the change, `is` those after it.
    pub fn observe(&mut self, was: &BTreeSet<&str>, is: &BTreeSet<&str>, now: Instant) {
        for mode in is {
            self.seen(mode).since.get_or_insert(now);
        }
        for mode in was.difference(is) {
            let seen = self.seen(mode);
            seen.since = None;
            seen.ended = Some(now);
        }
    }

    fn seen(&mut self, mode: &str) -> &mut Seen {
        self.modes.entry(mode.to_owned()).or_default()
    }

    /// The modes busy at `now`, with `hang` after each call.
    pub fn busy(&self, now: Instant, hang: Duration) -> BTreeSet<String> {
        let within = |t: Option<Instant>, d: Duration| {
            t.is_some_and(|t| now.saturating_duration_since(t) < d)
        };
        self.modes
            .iter()
            .filter(|(_, s)| within(s.since, STUCK_CALL) || within(s.ended, hang))
            .map(|(mode, _)| mode.clone())
            .collect()
    }
}

/// Whether restarting `service` interrupts a call on `mode`. MMDVM-Host
/// carries every mode, and the broker carries the feed and the remote
/// commands of all of them; a gateway only its own mode; the display none.
/// A service not listed here is taken to affect every mode.
pub fn affects(service: &str, mode: &str) -> bool {
    match service {
        "dmrgateway" => mode == "DMR",
        "ysfgateway" => mode == "YSF",
        "mmdvm-display" => false,
        _ => true,
    }
}

/// The modes in `busy` that restarting `services` would interrupt.
pub fn affected<S: AsRef<str>>(busy: BTreeSet<String>, services: &[S]) -> Vec<String> {
    busy.into_iter()
        .filter(|mode| services.iter().any(|s| affects(s.as_ref(), mode)))
        .collect()
}

/// How long to wait and how often to look.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Policy {
    pub hang: Duration,
    /// Give up after this long.
    pub bound: Duration,
    pub poll: Duration,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            hang: HANG_TIME,
            bound: APPLY_WAIT,
            poll: POLL,
        }
    }
}

/// How a wait for idle ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Nothing the restarts affect is busy; `waited` when it was at first.
    Idle { waited: bool },
    /// Still busy after the bound: these modes.
    Busy(Vec<String>),
    /// The server is shutting down.
    ShuttingDown,
}

/// Wait until no mode that restarting `services` would interrupt is busy,
/// at most `policy.bound`. Returns at once when nothing is busy.
pub async fn until_idle<S: AsRef<str>>(
    feed: &Feed,
    services: &[S],
    policy: Policy,
    shutdown: &mut watch::Receiver<bool>,
) -> Outcome {
    let deadline = Instant::now() + policy.bound;
    let mut waited = false;
    loop {
        let busy = affected(feed.busy_modes(policy.hang), services);
        if busy.is_empty() {
            return Outcome::Idle { waited };
        }
        let now = Instant::now();
        if now >= deadline {
            return Outcome::Busy(busy);
        }
        if !waited {
            tracing::info!(modes = ?busy, "a call is in progress; waiting for it to end before restarting");
            waited = true;
        }
        tokio::select! {
            () = tokio::time::sleep(policy.poll.min(deadline - now)) => {}
            // A closed channel means the server is going away too.
            _ = shutdown.wait_for(|stop| *stop) => return Outcome::ShuttingDown,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DMR_START: &[u8] = br#"{"DMR":{"timestamp":"t1","source":"rf","action":"start","slot":2,"src_id":1000003,"dst_id":91,"group":"yes"}}"#;
    const DMR_END: &[u8] = br#"{"DMR":{"timestamp":"t2","source":"rf","action":"end","slot":2,"duration":1.0,"loss":0.0,"ber":0.0}}"#;

    fn set(modes: &[&'static str]) -> BTreeSet<&'static str> {
        modes.iter().copied().collect()
    }

    fn names(modes: &[&str]) -> BTreeSet<String> {
        modes.iter().map(|m| (*m).to_owned()).collect()
    }

    #[test]
    fn a_mode_is_busy_during_a_call_and_for_the_hang_time_after_it() {
        let t0 = Instant::now();
        let hang = Duration::from_secs(5);
        let mut a = Activity::default();
        assert!(a.busy(t0, hang).is_empty(), "nothing heard yet");
        a.observe(&set(&[]), &set(&["DMR"]), t0);
        assert_eq!(a.busy(t0 + Duration::from_secs(120), hang), names(&["DMR"]));
        // Another change with the call still on air keeps its start time.
        a.observe(
            &set(&["DMR"]),
            &set(&["DMR", "YSF"]),
            t0 + Duration::from_secs(1),
        );
        let end = t0 + Duration::from_secs(130);
        a.observe(&set(&["DMR", "YSF"]), &set(&["YSF"]), end);
        assert_eq!(
            a.busy(end + Duration::from_secs(4), hang),
            names(&["DMR", "YSF"])
        );
        assert_eq!(a.busy(end + hang, hang), names(&["YSF"]), "hang time over");
        a.observe(&set(&["YSF"]), &set(&[]), end + hang);
        assert!(a.busy(end + hang * 2, hang).is_empty());
        // A clock read before an event counts as no time passed.
        assert_eq!(a.busy(t0, hang), names(&["DMR", "YSF"]));
    }

    #[test]
    fn a_call_that_never_ends_stops_counting_after_the_stuck_limit() {
        let t0 = Instant::now();
        let mut a = Activity::default();
        a.observe(&set(&[]), &set(&["DMR"]), t0);
        let hang = Duration::ZERO;
        assert_eq!(
            a.busy(t0 + STUCK_CALL - Duration::from_secs(1), hang),
            names(&["DMR"])
        );
        assert!(a.busy(t0 + STUCK_CALL, hang).is_empty());
        // A new call after it ends counts again.
        let later = t0 + STUCK_CALL * 2;
        a.observe(&set(&["DMR"]), &set(&[]), later);
        a.observe(&set(&[]), &set(&["DMR"]), later);
        assert_eq!(a.busy(later, hang), names(&["DMR"]));
    }

    #[test]
    fn services_map_to_the_modes_they_carry() {
        for all in ["mosquitto", "mmdvm-host", "something-new"] {
            assert!(affects(all, "DMR") && affects(all, "YSF"), "{all}");
        }
        assert!(affects("dmrgateway", "DMR") && !affects("dmrgateway", "YSF"));
        assert!(affects("ysfgateway", "YSF") && !affects("ysfgateway", "DMR"));
        assert!(!affects("mmdvm-display", "DMR") && !affects("mmdvm-display", "YSF"));
        let busy = || names(&["DMR", "YSF"]);
        assert_eq!(affected(busy(), &["ysfgateway"]), ["YSF"]);
        assert_eq!(affected(busy(), &["dmrgateway", "mmdvm-display"]), ["DMR"]);
        assert_eq!(affected(busy(), &["mmdvm-host"]), ["DMR", "YSF"]);
        assert_eq!(affected(busy(), &["mmdvm-display"]), Vec::<String>::new());
        assert_eq!(affected(busy(), &[] as &[&str]), Vec::<String>::new());
        assert_eq!(
            affected(names(&["YSF"]), &["dmrgateway"]),
            Vec::<String>::new()
        );
    }

    #[test]
    fn the_default_policy_uses_the_documented_bounds() {
        let p = Policy::default();
        assert_eq!((p.hang, p.bound, p.poll), (HANG_TIME, APPLY_WAIT, POLL));
        assert_eq!(HANG_TIME, Duration::from_secs(5));
        assert_eq!(APPLY_WAIT, Duration::from_mins(10));
    }

    fn policy() -> Policy {
        Policy {
            hang: Duration::from_secs(5),
            bound: Duration::from_mins(10),
            poll: Duration::from_millis(500),
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_idle_feed_needs_no_wait() {
        let feed = Feed::default();
        let (_tx, mut rx) = watch::channel(false);
        let start = Instant::now();
        let out = until_idle(&feed, &["mmdvm-host"], policy(), &mut rx).await;
        assert_eq!(out, Outcome::Idle { waited: false });
        assert_eq!(Instant::now(), start);
        // A busy mode the restarts don't touch doesn't wait either.
        feed.apply("mmdvm-host", DMR_START, "t1");
        let out = until_idle(&feed, &["ysfgateway"], policy(), &mut rx).await;
        assert_eq!(out, Outcome::Idle { waited: false });
    }

    #[tokio::test(start_paused = true)]
    async fn the_wait_ends_a_hang_time_after_the_call() {
        let feed = std::sync::Arc::new(Feed::default());
        let (_tx, mut rx) = watch::channel(false);
        feed.apply("mmdvm-host", DMR_START, "t1");
        let start = Instant::now();
        let ender = {
            let feed = std::sync::Arc::clone(&feed);
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(60)).await;
                feed.apply("mmdvm-host", DMR_END, "t2");
            })
        };
        let out = until_idle(&feed, &["dmrgateway"], policy(), &mut rx).await;
        assert_eq!(out, Outcome::Idle { waited: true });
        let took = Instant::now() - start;
        assert!(
            took >= Duration::from_secs(65) && took <= Duration::from_secs(66),
            "{took:?}"
        );
        ender.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn the_wait_gives_up_after_its_bound() {
        let feed = Feed::default();
        let (_tx, mut rx) = watch::channel(false);
        feed.apply("mmdvm-host", DMR_START, "t1");
        let start = Instant::now();
        let out = until_idle(&feed, &["mosquitto"], policy(), &mut rx).await;
        assert_eq!(out, Outcome::Busy(vec!["DMR".to_owned()]));
        assert_eq!(Instant::now() - start, Duration::from_mins(10));
    }

    #[tokio::test(start_paused = true)]
    async fn shutdown_ends_the_wait() {
        let feed = Feed::default();
        let (tx, mut rx) = watch::channel(false);
        feed.apply("mmdvm-host", DMR_START, "t1");
        let stopper = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(3)).await;
            tx.send_replace(true);
        });
        let out = until_idle(&feed, &["mmdvm-host"], policy(), &mut rx).await;
        assert_eq!(out, Outcome::ShuttingDown);
        stopper.await.unwrap();
        // A closed channel ends it too.
        let (tx, mut rx) = watch::channel(false);
        drop(tx);
        let out = until_idle(&feed, &["mmdvm-host"], policy(), &mut rx).await;
        assert_eq!(out, Outcome::ShuttingDown);
    }
}
