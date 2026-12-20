//! GPS from a gpsd server (#284): the station position and a check of the
//! host clock, plus the sky view for the optional Satellites card.
//!
//! - [`client`] connects to gpsd's JSON protocol over TCP (port 2947),
//!   sends `?WATCH`, reads `VERSION`, `DEVICES`, `TPV` and `SKY`, and
//!   reconnects with backoff. A missing or silent gpsd is a warning in
//!   System health, never an error of the server.
//! - [`Tracker`] keeps only the latest of each message, nothing older, and
//!   publishes it as the typed stream's `gps` event (topic `gps`), at most
//!   once every [`PUBLISH_INTERVAL`] (satellites move slowly), except when
//!   the connection changes.
//! - The **clock** is only compared: the median difference between the host
//!   clock and GPS time from gpsd's `TOFF` reports (the host's time when a
//!   cycle's first data came in), or from the fix times as the `TPV`s arrive
//!   when gpsd sends no `TOFF`; warned about above [`CLOCK_WARN_MS`]. A
//!   `TPV` comes only once the receiver has sent the whole cycle, about
//!   1.1 s late on a QLG2 at 9600 baud (#7), so it is only the fallback.
//!   FerroSpot runs without root and never sets the clock (docs/host-prep.md
//!   has the chrony setup that does).
//! - **Privacy:** an exact position is personal data. Signed-in users get
//!   it; an anonymous viewer gets it as `[gps] location_precision` allows
//!   (default the 6-character locator, see [`viewer_data`]). Coordinates are
//!   never logged at info level.
//! - The station position (`location` in the event) is the GPS fix when
//!   `use_location` is on and the fix is good enough, else `[station]`
//!   latitude and longitude. It is what the map (#176) and APRS (#236) will
//!   use. Nothing is written into MMDVM-Host's `[Info]` (yet).

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use ferrospot_config::Config;
use ferrospot_config::model::{LocationPrecision, MinFix};
use serde_json::{Value, json};

use crate::feed::Feed;

pub mod client;
pub mod http;
pub mod locator;
pub mod proto;
#[cfg(test)]
mod tests;

use proto::{Message, Satellite, Sky, Tpv};

/// Fastest rate of `gps` events while connected: one every 5 s.
pub const PUBLISH_INTERVAL: Duration = Duration::from_secs(5);
/// Clock offsets above this (either way) are a warning.
pub const CLOCK_WARN_MS: i64 = 1000;
/// Offsets (`TOFF` or fix times) the clock offset is the median of.
const CLOCK_SAMPLES: usize = 9;
/// A fix older than this is no fix: gpsd sends one every second.
const FIX_MAX_AGE: Duration = Duration::from_secs(10);

/// What the config says about GPS.
#[derive(Debug, Clone, PartialEq)]
pub struct Source {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub device: String,
    pub use_location: bool,
    pub min_fix: MinFix,
    pub precision: LocationPrecision,
    pub sky_card: bool,
    /// `[station]` latitude, longitude and height; `None` when unset (0, 0).
    pub station: Option<(f64, f64, f64)>,
}

impl Source {
    pub fn from_config(config: &Config) -> Self {
        let g = &config.gps;
        let st = &config.station;
        let set = st.latitude != 0.0 || st.longitude != 0.0;
        Self {
            enabled: g.enabled,
            host: g.host.clone(),
            port: g.port,
            device: g.device.clone(),
            use_location: g.use_location,
            min_fix: g.min_fix,
            precision: g.location_precision,
            sky_card: g.sky_card,
            station: set.then(|| (st.latitude, st.longitude, f64::from(st.height_m))),
        }
    }
}

/// The connection to gpsd.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Conn {
    /// GPS is off in the config.
    Off,
    Connecting,
    Connected,
    /// Connected, but gpsd has sent nothing for a while.
    Silent,
    /// Not connected; retrying after the error.
    Error(Problem),
}

/// Why the connection failed, as a stable code for the UI (docs/i18n.md
/// rule 5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    /// The name didn't resolve, or nothing answered.
    Unreachable,
    /// gpsd closed the connection.
    Closed,
    /// Connected, but silent for too long: reconnecting.
    Silent,
    /// Something answered, but not with gpsd's greeting.
    NotGpsd,
    /// gpsd refused the `?WATCH` command.
    Refused,
}

impl Problem {
    pub const fn code(self) -> &'static str {
        match self {
            Self::Unreachable => "unreachable",
            Self::Closed => "closed",
            Self::Silent => "silent",
            Self::NotGpsd => "not_gpsd",
            Self::Refused => "refused",
        }
    }

    /// The English text, for logs and clients that don't translate.
    pub const fn message(self) -> &'static str {
        match self {
            Self::Unreachable => {
                "gpsd can't be reached: check the host name and port, and that gpsd listens on the network (gpsd -G)"
            }
            Self::Closed => "gpsd closed the connection",
            Self::Silent => "gpsd sent nothing for a minute",
            Self::NotGpsd => "the server at that address is not gpsd",
            Self::Refused => "gpsd refused the watch request",
        }
    }
}

impl Conn {
    const fn name(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Connecting => "connecting",
            Self::Connected => "connected",
            Self::Silent => "silent",
            Self::Error(_) => "error",
        }
    }
}

#[derive(Debug)]
struct Fix {
    tpv: Tpv,
    at: Instant,
}

#[derive(Debug)]
struct Inner {
    source: Option<Source>,
    conn: Conn,
    /// When `conn` last changed (Unix ms).
    since_ms: u64,
    release: Option<String>,
    devices: Vec<String>,
    fix: Option<Fix>,
    satellites: Vec<Satellite>,
    hdop: Option<f64>,
    pdop: Option<f64>,
    /// Host clock minus fix time, newest last.
    offsets: VecDeque<i64>,
    /// Host clock minus GPS time from `TOFF`, newest last; used instead of
    /// `offsets` once there is one.
    toff_offsets: VecDeque<i64>,
    last_sent: Option<Instant>,
    last_mode: u8,
    /// The last data published, so an unchanged view isn't sent again.
    published: Option<Value>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            source: None,
            conn: Conn::Off,
            since_ms: 0,
            release: None,
            devices: Vec::new(),
            fix: None,
            satellites: Vec::new(),
            hdop: None,
            pdop: None,
            offsets: VecDeque::new(),
            toff_offsets: VecDeque::new(),
            last_sent: None,
            last_mode: 0,
            published: None,
        }
    }
}

/// The latest GPS state, shared by the client, the API and the stream.
#[derive(Debug)]
pub struct Tracker {
    inner: Mutex<Inner>,
    feed: Arc<Feed>,
    /// [`PUBLISH_INTERVAL`]; shorter in tests.
    interval: Duration,
}

pub(crate) fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Round to `digits` decimals, for smaller events.
fn round(v: f64, digits: i32) -> f64 {
    let f = 10f64.powi(digits);
    (v * f).round() / f
}

const fn mode_name(mode: u8) -> &'static str {
    match mode {
        2 => "2d",
        3 => "3d",
        _ => "none",
    }
}

/// Keeps the newest [`CLOCK_SAMPLES`] offsets.
fn push_offset(offsets: &mut VecDeque<i64>, ms: i64) {
    offsets.push_back(ms);
    while offsets.len() > CLOCK_SAMPLES {
        offsets.pop_front();
    }
}

/// The median of `values` (the lower one of an even count).
fn median(values: &VecDeque<i64>) -> Option<i64> {
    let mut v: Vec<i64> = values.iter().copied().collect();
    v.sort_unstable();
    v.get(v.len().checked_sub(1)? / 2).copied()
}

impl Tracker {
    pub fn new(feed: Arc<Feed>) -> Self {
        Self::with_interval(feed, PUBLISH_INTERVAL)
    }

    pub fn with_interval(feed: Arc<Feed>, interval: Duration) -> Self {
        Self {
            inner: Mutex::new(Inner::default()),
            feed,
            interval,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// A new config (or none): forget what came from the old server, and
    /// publish the new station position at once.
    pub fn configure(&self, source: Option<&Source>) {
        let mut inner = self.lock();
        let reconnect = inner
            .source
            .as_ref()
            .map(|s| (&s.host, s.port, &s.device, s.enabled))
            != source.map(|s| (&s.host, s.port, &s.device, s.enabled));
        if reconnect {
            let published = inner.published.take();
            *inner = Inner {
                source: source.cloned(),
                since_ms: unix_ms(),
                published,
                ..Inner::default()
            };
        } else {
            inner.source = source.cloned();
        }
        self.publish(&mut inner, true);
    }

    /// The connection changed.
    pub fn set_conn(&self, conn: Conn) {
        let mut inner = self.lock();
        if inner.conn == conn {
            return;
        }
        let was = inner.conn;
        inner.conn = conn;
        inner.since_ms = unix_ms();
        if !matches!(conn, Conn::Connected | Conn::Silent) {
            // What an old connection said no longer holds.
            inner.devices.clear();
            inner.release = None;
            inner.satellites.clear();
            inner.hdop = None;
            inner.pdop = None;
            inner.fix = None;
            inner.offsets.clear();
            inner.toff_offsets.clear();
        }
        match (was, conn) {
            (_, Conn::Connected) if was != Conn::Silent => {
                tracing::info!("connected to gpsd");
            }
            (Conn::Silent, Conn::Connected) => tracing::info!("gpsd is sending again"),
            (_, Conn::Silent) => tracing::warn!("gpsd has sent nothing for a while"),
            _ => {}
        }
        self.publish(&mut inner, true);
    }

    /// One message from gpsd.
    pub fn message(&self, msg: Message) {
        let mut inner = self.lock();
        let device = inner
            .source
            .as_ref()
            .map_or_else(String::new, |s| s.device.clone());
        let ours =
            |d: &Option<String>| device.is_empty() || d.as_deref().is_none_or(|d| d == device);
        match msg {
            Message::Version { release } => inner.release = Some(release),
            Message::Devices(list) => inner.devices = list,
            Message::Device { path, active } => {
                inner.devices.retain(|d| *d != path);
                if active {
                    inner.devices.push(path);
                }
            }
            Message::Tpv(tpv) if ours(&tpv.device) => self.tpv(&mut inner, tpv),
            Message::Sky(sky) if ours(&sky.device) => Self::sky(&mut inner, sky),
            Message::Toff(toff) if ours(&toff.device) => {
                push_offset(&mut inner.toff_offsets, toff.offset_ms);
            }
            Message::Tpv(_)
            | Message::Sky(_)
            | Message::Toff(_)
            | Message::Error(_)
            | Message::Other => return,
        }
        self.publish(&mut inner, false);
    }

    fn tpv(&self, inner: &mut Inner, tpv: Tpv) {
        let _ = self;
        if let Some(t) = tpv.time_ms {
            // Unix ms of now fits an i64 for 292 million years.
            let now = i64::try_from(unix_ms()).unwrap_or(i64::MAX);
            push_offset(&mut inner.offsets, now.saturating_sub(t));
        }
        if tpv.mode != inner.last_mode {
            tracing::info!(fix = mode_name(tpv.mode), "GPS fix changed");
            inner.last_mode = tpv.mode;
        }
        inner.fix = Some(Fix {
            tpv,
            at: Instant::now(),
        });
    }

    fn sky(inner: &mut Inner, sky: Sky) {
        if sky.hdop.is_some() {
            inner.hdop = sky.hdop;
        }
        if sky.pdop.is_some() {
            inner.pdop = sky.pdop;
        }
        if let Some(sats) = sky.satellites {
            inner.satellites = sats;
        }
    }

    /// Publish the view if it changed, at most every `interval` unless
    /// `now` (a connection change or a new config).
    fn publish(&self, inner: &mut Inner, now: bool) {
        if !now && inner.last_sent.is_some_and(|t| t.elapsed() < self.interval) {
            return;
        }
        let view = Self::view_of(inner);
        if inner.published.as_ref() == Some(&view) {
            return;
        }
        inner.last_sent = Some(Instant::now());
        inner.published = Some(view.clone());
        self.feed.hub().gps(view);
    }

    /// The fix, when it is recent and has a position.
    fn current_fix(inner: &Inner) -> Option<&Tpv> {
        inner
            .fix
            .as_ref()
            .filter(|f| f.at.elapsed() < FIX_MAX_AGE)
            .map(|f| &f.tpv)
    }

    /// Whether gpsd reported a receiver.
    pub fn has_devices(&self) -> bool {
        !self.lock().devices.is_empty()
    }

    /// The full view (for signed-in users; see [`viewer_data`]).
    pub fn view(&self) -> Value {
        Self::view_of(&self.lock())
    }

    fn view_of(inner: &Inner) -> Value {
        let Some(source) = &inner.source else {
            return Value::Null;
        };
        let fix = Self::current_fix(inner);
        let mode = fix.map_or(0, |f| f.mode);
        let good = fix.filter(|f| f.mode >= source.min_fix.mode() && f.lat.is_some());
        let location = match (good, source.use_location && source.enabled, source.station) {
            (Some(f), true, _) => f
                .lat
                .zip(f.lon)
                .map(|(lat, lon)| (lat, lon, f.alt_m.filter(|_| f.mode == 3), "gps")),
            (_, _, Some((lat, lon, h))) => Some((lat, lon, Some(h), "config")),
            _ => None,
        };
        let location = location.map(|(lat, lon, alt, src)| {
            json!({
                "source": src,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "alt_m": alt.map(|a| round(a, 0)),
                "locator": locator::locator(lat, lon, 3),
            })
        });
        let mut view = json!({
            "enabled": source.enabled,
            "sky_card": source.sky_card && source.enabled,
            "location_precision": source.precision,
            "location": location,
        });
        if !source.enabled {
            return view;
        }
        let conn = inner.conn;
        view["connection"] = json!({
            "state": conn.name(),
            "since": inner.since_ms,
            "error": match conn { Conn::Error(p) => Some(p.code()), _ => None },
            "message": match conn { Conn::Error(p) => Some(p.message()), _ => None },
            "release": inner.release,
            "devices": inner.devices.len(),
            // gpsd answers but serves no receiver: a state of its own, not
            // an error, and no reconnecting (gpsd reports one when it
            // comes back).
            "no_receiver": matches!(conn, Conn::Connected | Conn::Silent) && inner.devices.is_empty(),
            "device": inner.devices.first(),
            // A device asked for that gpsd doesn't serve.
            "device_missing": !source.device.is_empty()
                && matches!(conn, Conn::Connected | Conn::Silent)
                && !inner.devices.contains(&source.device),
        });
        let used = inner.satellites.iter().filter(|s| s.used).count();
        view["fix"] = json!({
            "mode": mode_name(mode),
            "lat": fix.and_then(|f| f.lat).map(|v| round(v, 6)),
            "lon": fix.and_then(|f| f.lon).map(|v| round(v, 6)),
            "alt_m": fix.filter(|f| f.mode == 3).and_then(|f| f.alt_m).map(|v| round(v, 0)),
            "speed_mps": fix.and_then(|f| f.speed_mps).map(|v| round(v, 1)),
            "track_deg": fix.and_then(|f| f.track_deg).map(|v| round(v, 0)),
            "eph_m": fix.and_then(|f| f.eph_m).map(|v| round(v, 0)),
            "epv_m": fix.and_then(|f| f.epv_m).map(|v| round(v, 0)),
            "used": used,
            "visible": inner.satellites.len(),
            "hdop": inner.hdop.map(|v| round(v, 1)),
            "pdop": inner.pdop.map(|v| round(v, 1)),
            "good": good.is_some(),
        });
        let offsets = if inner.toff_offsets.is_empty() {
            &inner.offsets
        } else {
            &inner.toff_offsets
        };
        view["clock"] = match median(offsets).filter(|_| fix.is_some()) {
            // Rounded to 10 ms: finer would change every second and is
            // below what the check can tell anyway.
            Some(ms) => json!({ "offset_ms": (ms / 10) * 10, "warn": ms.abs() > CLOCK_WARN_MS }),
            None => Value::Null,
        };
        if source.sky_card {
            // [PRN, GNSS, azimuth, elevation, SNR, used]: compact, the card
            // draws them as they are.
            let sats: Vec<Value> = inner
                .satellites
                .iter()
                .filter(|s| s.az_deg.is_some() && s.el_deg.is_some_and(|e| e >= 0.0))
                .map(|s| {
                    json!([
                        s.prn,
                        s.gnss,
                        s.az_deg.map(|v| round(v, 0)),
                        s.el_deg.map(|v| round(v, 0)),
                        s.snr.map(|v| round(v, 0)),
                        s.used
                    ])
                })
                .collect();
            view["satellites"] = Value::Array(sats);
        }
        view
    }
}

/// The `gps` data for an anonymous viewer (decision 53): the position as
/// `location_precision` allows, and no device path. `exact` keeps
/// everything; `grid6` and `grid4` replace the position by its locator
/// square's centre and drop height, speed and heading; `off` drops the
/// position and the locator.
pub fn redact(v: &mut Value) {
    let precision: LocationPrecision = v
        .get("location_precision")
        .cloned()
        .and_then(|p| serde_json::from_value(p).ok())
        .unwrap_or_default();
    if let Some(conn) = v.get_mut("connection").and_then(Value::as_object_mut) {
        conn.remove("device");
    }
    if precision == LocationPrecision::Exact {
        return;
    }
    if let Some(fix) = v.get_mut("fix").and_then(Value::as_object_mut) {
        for key in ["lat", "lon", "alt_m", "speed_mps", "track_deg"] {
            fix.remove(key);
        }
    }
    let Some(location) = v.get_mut("location") else {
        return;
    };
    let shown = location
        .get("lat")
        .and_then(Value::as_f64)
        .zip(location.get("lon").and_then(Value::as_f64))
        .and_then(|(lat, lon)| locator::reduce(lat, lon, precision));
    *location = match shown {
        Some(s) => json!({
            "source": location.get("source"),
            "lat": round(s.lat, 6),
            "lon": round(s.lon, 6),
            "locator": s.locator,
        }),
        None => Value::Null,
    };
}

/// [`redact`] on serialised data; unreadable data becomes `null`.
pub fn viewer_data(data: &str) -> String {
    let mut v: Value = serde_json::from_str(data).unwrap_or_default();
    redact(&mut v);
    v.to_string()
}

/// Start [`run`] for the server's state, with the default timing.
pub fn start(state: &crate::app::State) {
    tokio::spawn(run(
        Arc::clone(&state.gps),
        state.gps_source.subscribe(),
        client::Timing::default(),
    ));
}

/// Run the client for as long as the server runs: connect while `[gps]` is
/// on, reconnect on a config change.
pub async fn run(
    tracker: Arc<Tracker>,
    mut config: tokio::sync::watch::Receiver<Option<Source>>,
    timing: client::Timing,
) {
    loop {
        let source = config.borrow_and_update().clone();
        tracker.configure(source.as_ref());
        match source.filter(|s| s.enabled) {
            Some(source) => {
                tokio::select! {
                    () = client::connect_forever(&tracker, &source, timing) => {}
                    changed = config.changed() => if changed.is_err() { return },
                }
            }
            None => {
                if config.changed().await.is_err() {
                    return;
                }
            }
        }
    }
}
