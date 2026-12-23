//! The CW ID timer (decision 92, #382): on a busy channel, MMDVM-Host's
//! own idle-only CW ID can be 20 to 40 minutes apart. When more than
//! `[station.cw_id] interval_min` has passed since the last CW ID, this asks
//! MMDVM-Host for one (`cw <callsign>`, its remote command, decision 11) at
//! the next gap between calls. That command switches MMDVM-Host to idle, so
//! it is never sent during a call or its hang time. How it decides:
//! `docs/architecture.md` ("CW ID timer").
//!
//! An ID counts only once it has had time to finish: neither MMDVM-Host nor
//! the modem holds a network call back while CW is keyed, so a call that
//! arrives mid-ID cuts it short (#485). Such an ID is tried again at the
//! next gap. A new timer (FerroSpot's start, or an apply that changes the
//! settings) can't know when the last ID went out, so it treats one as due
//! at the first gap a minute after it starts.
//!
//! [`Timer`] is the pure state machine, with time passed in; `run` does
//! the I/O through the feed the dashboard already follows.

use std::sync::Arc;
use std::time::Duration;

use ferrospot_config::model::{Config, Modem, Mqtt};
use ferrospot_config::render::RF_MODE_HANG_S;
use tokio::sync::watch;
use tokio::time::Instant;

use crate::apply::idle::STUCK_CALL;
use crate::feed::{CommandError, Feed};

#[cfg(test)]
mod tests;

/// The topic of MMDVM-Host's remote commands on the embedded broker.
pub const COMMAND_TOPIC: &str = "mmdvm-host/command";
/// What MMDVM-Host's JSON `MMDVM` message says when it sends a CW ID.
const CW_ID_MESSAGE: &str = "Sending CW ID";
/// How long the timer waits after a call: MMDVM-Host's longer mode hang.
pub const HANG: Duration = Duration::from_secs(RF_MODE_HANG_S as u64);
/// How often the timer looks at the feed.
pub const TICK: Duration = Duration::from_secs(1);
/// How long MMDVM-Host has to report an ID the timer asked for.
pub const CONFIRM: Duration = Duration::from_secs(5);
/// After an ID that didn't go out, how long a quiet channel is left before
/// the next try.
pub const RETRY: Duration = Duration::from_secs(30);
/// How late MMDVM-Host's own ID may be on an idle hotspot before the timer
/// sends one.
pub const QUIET_GRACE: Duration = Duration::from_secs(15);
/// How long after it starts a timer sends its first ID: an ID may have gone
/// out just before, unseen, and a FerroSpot that restarts in a loop then
/// sends none (an ID storm would be worse than a late one).
pub const STARTUP: Duration = Duration::from_mins(1);
/// Longest callsign the remote command carries (as `validate` allows).
const MAX_CALLSIGN: usize = 16;
/// One Morse unit (a dot) as the modem keys it: 24 WPM (1.2 s / WPM). The
/// speed is fixed in the firmware (MMDVM: 1200 samples at 24 kHz), and the
/// test beds' hats were decoded at 24 WPM (#382).
pub const DOT: Duration = Duration::from_millis(50);
/// The firmware's silence before the first and after the last character,
/// in units. The transmitter stays keyed through both.
const LEAD_UNITS: u32 = 8;
const TAIL_UNITS: u32 = 5;
/// Time after an ID's expected end in which a call still counts as cutting
/// it: one tick of the timer, the 0.13 s from the report to key-up, and the
/// feed's own delay, rounded up.
pub const MARGIN: Duration = Duration::from_secs(2);
/// Morse for `A`–`Z`, then `0`–`9`.
const LETTERS: [&str; 26] = [
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--",
    "-.", "---", ".--.", "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--", "--..",
];
const DIGITS: [&str; 10] = [
    "-----", ".----", "..---", "...--", "....-", ".....", "-....", "--...", "---..", "----.",
];

/// How long the modem keys up for a CW ID of `text` (PARIS timing: dot 1
/// unit, dash 3, 1 between elements, 3 between characters), its leading
/// and trailing silence included. A character it can't know counts as the
/// longest one, to stay on the long side.
pub fn cw_length(text: &str) -> Duration {
    let units: u32 = text
        .bytes()
        .map(|b| {
            let code = match b {
                b'A'..=b'Z' => LETTERS[usize::from(b - b'A')],
                b'0'..=b'9' => DIGITS[usize::from(b - b'0')],
                b'/' => "-..-.",
                _ => "------",
            };
            // Each element and the gap after it (1 unit; the last one's is
            // part of the 3 between characters).
            code.bytes()
                .map(|e| if e == b'-' { 4 } else { 2 })
                .sum::<u32>()
                + 2
        })
        .sum();
    DOT * (LEAD_UNITS + units + TAIL_UNITS)
}

/// Whether `payload`, an `mmdvm-host/json` message, reports a CW ID.
pub fn is_cw_id(payload: &[u8]) -> bool {
    // Cheap test first: nearly every message is a call or a sample.
    if !payload
        .windows(CW_ID_MESSAGE.len())
        .any(|w| w == CW_ID_MESSAGE.as_bytes())
    {
        return false;
    }
    serde_json::from_slice::<serde_json::Value>(payload)
        .ok()
        .and_then(|v| v.get("MMDVM")?.get("message")?.as_str().map(str::to_owned))
        .is_some_and(|m| m == CW_ID_MESSAGE)
}

/// The timer's settings from the applied config; `None` while it is off.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    callsign: String,
    interval: Duration,
    /// How long the ID keys up ([`cw_length`]).
    length: Duration,
}

impl Settings {
    /// `callsign` must be 1 to 16 upper-case letters, digits and `/` (what
    /// `validate` allows), so nothing else reaches the remote command.
    pub fn new(callsign: &str, interval: Duration) -> Option<Self> {
        let ok = (1..=MAX_CALLSIGN).contains(&callsign.len())
            && callsign
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'/');
        ok.then(|| Self {
            callsign: callsign.to_owned(),
            interval,
            length: cw_length(callsign),
        })
    }

    /// On with `[station.cw_id] enabled`, a serial modem (nothing else
    /// transmits through MMDVM-Host) and the embedded broker (MMDVM-Host
    /// takes remote commands only there, decision 11).
    pub fn from_config(config: &Config) -> Option<Self> {
        let cw = &config.station.cw_id;
        if !cw.enabled
            || !matches!(config.modem, Modem::Serial { .. })
            || !matches!(config.mqtt, Mqtt::Embedded)
        {
            return None;
        }
        let callsign = cw.callsign.as_deref().unwrap_or(&config.station.callsign);
        Self::new(
            callsign,
            Duration::from_secs(u64::from(cw.interval_min) * 60),
        )
    }

    /// The remote command: `cw <callsign>`.
    pub fn command(&self) -> String {
        format!("cw {}", self.callsign)
    }
}

/// What the feed shows about the air right now.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Air {
    /// The feed is connected to the broker.
    pub connected: bool,
    /// A call is on air (its start heard, its end not yet).
    pub in_call: bool,
    /// MMDVM-Host's mode, if it reported one.
    pub mode: Option<String>,
}

/// The timer's timings besides the interval.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pacing {
    pub tick: Duration,
    pub hang: Duration,
    pub confirm: Duration,
    pub retry: Duration,
    pub quiet_grace: Duration,
    pub startup: Duration,
}

impl Default for Pacing {
    fn default() -> Self {
        Self {
            tick: TICK,
            hang: HANG,
            confirm: CONFIRM,
            retry: RETRY,
            quiet_grace: QUIET_GRACE,
            startup: STARTUP,
        }
    }
}

/// What the timer decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Nothing to do now.
    Wait,
    /// Send the CW ID now.
    Send,
    /// The ID asked for was not reported; the timer tries again later.
    Unconfirmed,
    /// A call cut the last ID short; the timer tries again at the next gap.
    Cut,
}

/// A held-off retry after an ID that didn't go out.
#[derive(Debug, Clone, Copy)]
struct Hold {
    since: Instant,
    /// The channel was busy since: the next gap is a new one.
    busy_seen: bool,
}

/// A reported ID still keyed up, as far as the timer knows.
#[derive(Debug, Clone)]
struct Keyed {
    at: Instant,
    /// The mode reported before it: one still reported after it is stale.
    mode: Option<String>,
    /// Whether the channel was busy since the ID before it.
    busy: bool,
}

/// The CW ID timer's state machine. Time is passed in.
#[derive(Debug)]
pub struct Timer {
    interval: Duration,
    /// How long an ID keys up.
    length: Duration,
    pacing: Pacing,
    started: Instant,
    /// The last ID known to have finished (`None`: none since the start).
    last_id: Option<Instant>,
    /// A reported ID not yet finished.
    keyed: Option<Keyed>,
    /// A call cut the ID short since the last [`Timer::poll`].
    cut: bool,
    /// A call or a mode other than idle since the last ID, so MMDVM-Host's
    /// own timer started again from a quarter of the interval.
    busy_since_id: bool,
    on_air_since: Option<Instant>,
    last_end: Option<Instant>,
    /// The mode last reported, to see it change.
    mode: Option<String>,
    /// Whether MMDVM-Host is idle (`None`: not known).
    idle: Option<bool>,
    /// When the timer last asked for an ID not yet reported.
    sent: Option<Instant>,
    held: Option<Hold>,
}

impl Timer {
    /// A timer for `s` started at `now`. An ID sent before can't be seen,
    /// so one is due at the first gap from [`Pacing::startup`] on.
    pub fn new(s: &Settings, pacing: Pacing, now: Instant) -> Self {
        Self {
            interval: s.interval,
            length: s.length,
            pacing,
            started: now,
            last_id: None,
            keyed: None,
            cut: false,
            busy_since_id: false,
            on_air_since: None,
            last_end: None,
            mode: None,
            idle: None,
            sent: None,
            held: None,
        }
    }

    /// The feed shows `air` at `now`.
    pub fn observe(&mut self, now: Instant, air: &Air) {
        self.settle(now);
        // A feed that went away can't show whether the ID finished.
        let mut cut = !air.connected;
        if air.in_call {
            if self.on_air_since.is_none() {
                self.on_air_since = Some(now);
                self.busy_since_id = true;
                cut = true;
            }
        } else if self.on_air_since.take().is_some() {
            // MMDVM-Host's own timer starts again when it goes idle after
            // this call, also when an ID was reported during it.
            self.last_end = Some(now);
            self.busy_since_id = true;
        }
        if air.mode != self.mode {
            self.mode.clone_from(&air.mode);
            self.idle = air.mode.as_deref().map(|m| m == "idle");
            if self.idle == Some(false) {
                self.busy_since_id = true;
            }
        }
        if let Some(id) = &self.keyed {
            // A mode other than idle, newly reported, took the transmitter.
            let taken = self.idle == Some(false) && air.mode != id.mode;
            if cut || taken {
                self.busy_since_id |= id.busy;
                self.keyed = None;
                self.cut = air.connected;
            }
        }
    }

    /// A reported ID with neither a call nor another mode in its length
    /// went out whole by `now`: it counts.
    fn settle(&mut self, now: Instant) {
        if let Some(id) = &self.keyed
            && now.saturating_duration_since(id.at) >= self.length + MARGIN
        {
            self.last_id = Some(id.at);
            self.keyed = None;
        }
    }

    /// MMDVM-Host reported a CW ID at `now`. It sends one only while idle.
    /// The ID counts once it had time to finish with no call starting.
    pub fn cw_id_seen(&mut self, now: Instant) {
        self.sent = None;
        self.held = None;
        self.idle = Some(true);
        // Read the next reported mode afresh: a stale non-idle one (its
        // `idle` lost) must hold the timer off again, never read as idle.
        self.keyed = Some(Keyed {
            at: now,
            mode: self.mode.take(),
            busy: std::mem::take(&mut self.busy_since_id),
        });
    }

    /// The ID asked for at `now` could not be sent.
    pub fn failed(&mut self, now: Instant) {
        self.sent = None;
        self.held = Some(Hold {
            since: now,
            busy_seen: false,
        });
    }

    /// A gap between calls: nothing on air (a call on air longer than
    /// [`STUCK_CALL`] lost its end), the hang time over and MMDVM-Host not
    /// in a mode other than idle.
    fn gap(&self, now: Instant) -> bool {
        let since = |t: Instant| now.saturating_duration_since(t);
        let calling = self.on_air_since.is_some_and(|t| since(t) < STUCK_CALL);
        let hanging = self.last_end.is_some_and(|t| since(t) < self.pacing.hang);
        !calling && !hanging && self.idle != Some(false)
    }

    /// What to do at `now`.
    pub fn poll(&mut self, now: Instant) -> Step {
        let since = |t: Instant| now.saturating_duration_since(t);
        if std::mem::take(&mut self.cut) {
            return Step::Cut;
        }
        self.settle(now);
        if self.keyed.is_some() {
            return Step::Wait;
        }
        let mut step = Step::Wait;
        if let Some(sent) = self.sent {
            if since(sent) < self.pacing.confirm {
                return Step::Wait;
            }
            self.failed(now);
            step = Step::Unconfirmed;
        }
        let gap = self.gap(now);
        if let Some(hold) = &mut self.held {
            if !gap {
                hold.busy_seen = true;
            }
            if !gap || !(hold.busy_seen || since(hold.since) >= self.pacing.retry) {
                return step;
            }
        }
        let due = match self.last_id {
            Some(t) if self.busy_since_id => since(t) >= self.interval,
            Some(t) => since(t) >= self.interval + self.pacing.quiet_grace,
            None => since(self.started) >= self.pacing.startup,
        };
        if !gap || !due {
            return step;
        }
        self.sent = Some(now);
        self.held = None;
        Step::Send
    }
}

/// Where the timer sends its remote command.
pub trait Remote: Send + Sync {
    fn send(&self, command: &str) -> Result<(), CommandError>;
}

impl Remote for Feed {
    fn send(&self, command: &str) -> Result<(), CommandError> {
        self.command(COMMAND_TOPIC, command)
    }
}

/// Start the timer for the server's config (idle while it is off).
pub fn start(state: &crate::app::State) {
    let feed = Arc::clone(&state.feed);
    tokio::spawn(run(
        Arc::clone(&feed),
        feed,
        state.cw_id.subscribe(),
        Pacing::default(),
    ));
}

/// Run the timer for as long as `settings` has a sender: while they are
/// `Some`, started afresh on every change (a config apply).
pub async fn run<R: Remote + ?Sized>(
    feed: Arc<Feed>,
    remote: Arc<R>,
    mut settings: watch::Receiver<Option<Settings>>,
    pacing: Pacing,
) {
    loop {
        let current = settings.borrow_and_update().clone();
        if let Some(s) = current {
            tokio::select! {
                () = drive(&feed, remote.as_ref(), &s, pacing) => {}
                changed = settings.changed() => if changed.is_err() { return },
            }
        } else if settings.changed().await.is_err() {
            return;
        }
    }
}

/// The log line for an ID the timer asks for.
fn sending_note(s: &Settings) -> String {
    format!(
        "cw_id: no CW ID for {} min; sending {} in this gap between calls",
        s.interval.as_secs() / 60,
        s.callsign
    )
}

/// The log line for an ID a call cut short.
const CUT_NOTE: &str = "cw_id: the CW ID was cut short by a call; trying again at the next gap";

/// The log line for an ID that didn't go out.
fn failed_note(why: &str) -> String {
    format!("cw_id: the CW ID did not go out ({why}); trying again at the next gap")
}

/// Log an ID that didn't go out: a warning the first time in a row, then
/// at debug level, so a stopped MMDVM-Host doesn't fill the log.
fn report(failing: &mut bool, why: &str) {
    let msg = failed_note(why);
    if std::mem::replace(failing, true) {
        tracing::debug!("{msg}");
    } else {
        tracing::warn!("{msg}");
    }
}

/// One run of the timer with settings `s`; ends only when dropped.
async fn drive<R: Remote + ?Sized>(feed: &Feed, remote: &R, s: &Settings, pacing: Pacing) {
    let command = s.command();
    let mut ids = feed.cw_ids();
    ids.borrow_and_update();
    let mut timer = Timer::new(s, pacing, Instant::now());
    let mut tick = tokio::time::interval(pacing.tick);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut failing = false;
    tracing::info!(callsign = %s.callsign, interval_s = s.interval.as_secs(), "cw_id: timer on");
    loop {
        let seen = tokio::select! {
            _ = tick.tick() => false,
            // The feed owns the sender, and it outlives this borrow.
            _ = ids.changed() => true,
        };
        let now = Instant::now();
        if seen {
            timer.cw_id_seen(now);
            failing = false;
        }
        let air = feed.air();
        timer.observe(now, &air);
        if !air.connected {
            continue;
        }
        match timer.poll(now) {
            Step::Wait => {}
            Step::Send => match remote.send(&command) {
                Ok(()) => tracing::info!("{}", sending_note(s)),
                Err(e) => {
                    timer.failed(now);
                    report(&mut failing, &format!("{e:?}"));
                }
            },
            Step::Unconfirmed => report(&mut failing, "MMDVM-Host did not report sending it"),
            Step::Cut => tracing::info!("{CUT_NOTE}"),
        }
    }
}
