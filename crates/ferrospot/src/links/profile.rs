//! `BrandMeister`'s device profile for the DMR link control (#413, #509):
//! what the network has linked on each slot of this hotspot ([`Kind`]).
//! Read only, from `BrandMeister`'s public API (`[dmr] brandmeister_api` +
//! `/device/<id>/profile`, no key), fetched directly by the hotspot
//! (AGENTS.md: no vendor proxy). The device ID is the network's `id` (the
//! DMR ID plus the ESSID), else `station.dmr_id`.
//!
//! - Asked for by `GET /api/v1/links` and kept [`FRESH`] (5 minutes); each
//!   fetch has [`TIMEOUT`] in all, so the list never waits longer.
//! - A failure (offline, an error status, an answer that isn't a profile)
//!   shows nothing: no groups in the answer, a debug log line, and the next
//!   try after a back-off from [`FIRST_BACKOFF`] doubling up to
//!   [`MAX_BACKOFF`]. Never an error in the UI.
//! - Names come from the talkgroup host file (`groups.txt`,
//!   `talkgroups.rs`) when the hotspot has one.
//! - Changing statics (with an API key) is #352: [`Profile::editable`] is
//!   the hook it sets; nothing here writes.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ferrospot_config::model::{Config, DmrNetwork};
use ferrospot_config::source_url::HttpUrl;
use serde::Serialize;
use serde_json::Value;
use tokio::sync::Mutex;
use tokio::time::Instant;

use crate::dmrid::fetch::{self, Consumer, Outcome, Timeouts};

/// How long a fetched profile is used before it is asked for again.
pub const FRESH: Duration = Duration::from_mins(5);
/// Longest wait for one fetch, everything included.
pub const TIMEOUT: Duration = Duration::from_secs(4);
pub const FIRST_BACKOFF: Duration = Duration::from_secs(30);
pub const MAX_BACKOFF: Duration = Duration::from_mins(30);
/// Far above any device's profile (a few dozen bytes per group).
const MAX_BODY: u64 = 64 * 1024;
/// Most groups kept per device.
pub const MAX_GROUPS: usize = 128;

/// What a group is to the slot it's on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Static,
    Dynamic,
    Timed,
    AutoStatic,
    Blocked,
}

impl Kind {
    /// Each kind, its field in the profile and its key in each slot of
    /// `GET /api/v1/links`.
    pub const ALL: [(Self, &str, &str); 5] = [
        (Self::Static, "staticSubscriptions", "statics"),
        (Self::Dynamic, "dynamicSubscriptions", "dynamic"),
        (Self::Timed, "timedSubscriptions", "timed"),
        (Self::AutoStatic, "autoStatic", "auto_static"),
        (Self::Blocked, "blockedGroups", "blocked"),
    ];
}

/// One talkgroup in the profile.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Group {
    #[serde(skip)]
    pub kind: Kind,
    /// 1 or 2; 0 a simplex hotspot's one slot; 3 both (blocked groups).
    #[serde(skip)]
    pub slot: u8,
    pub talkgroup: u32,
    /// From the host file, when known (filled in by [`read`]).
    pub name: Option<String>,
    /// `BrandMeister`'s expiry, Unix seconds, when it gives one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<u64>,
}

impl Group {
    /// Whether the group is on `slot` of a hotspot that is `duplex` or not.
    pub fn on(&self, slot: u8, duplex: bool) -> bool {
        self.slot == slot || self.slot == 3 || (self.slot == 0 && !duplex)
    }
}

/// A device's profile, as `GET /api/v1/links` shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    /// The network's name in the config (`BM`).
    pub network: String,
    /// When it was fetched, in seconds since 1970 (UTC).
    pub fetched_at: u64,
    /// Whether statics can be changed from here: always `false` until #352.
    pub editable: bool,
    pub groups: Vec<Group>,
}

/// The back-off after `failures` failures in a row.
pub fn backoff(failures: u32) -> Duration {
    FIRST_BACKOFF
        .saturating_mul(1 << failures.saturating_sub(1).min(16))
        .min(MAX_BACKOFF)
}

/// The device URL for `network`, or `None` if it isn't `BrandMeister`.
pub fn device_url(config: &Config, network: &DmrNetwork) -> Option<String> {
    if !network.is_brandmeister() {
        return None;
    }
    let id = network.id.unwrap_or(config.station.dmr_id);
    let api = config.dmr.brandmeister_api.trim_end_matches('/');
    Some(format!("{api}/device/{id}/profile"))
}

/// A number, or a string holding one (`BrandMeister` sends both).
fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.trim().parse().ok())
}

/// One entry of a list, if it is a talkgroup on slot 0 to 3 (an
/// auto-static has no slot: 0). Slot 3 (both slots) is taken from every
/// list on purpose: measured on blocked groups only, it means the same
/// wherever `BrandMeister` sends it.
fn entry(kind: Kind, e: &Value) -> Option<Group> {
    let talkgroup = u32::try_from(number(e.get("talkgroup")?)?)
        .ok()
        .filter(|tg| (1..=0x00FF_FFFF).contains(tg))?;
    let slot = match kind {
        Kind::AutoStatic => 0,
        _ => u8::try_from(number(e.get("slot")?)?)
            .ok()
            .filter(|s| *s <= 3)?,
    };
    let until = match kind {
        Kind::Dynamic | Kind::Blocked => e.get("timeout").and_then(number).filter(|t| *t > 0),
        _ => None,
    };
    Some(Group {
        kind,
        slot,
        talkgroup,
        name: None,
        until,
    })
}

/// The profile's groups, sorted, each once. **Measured** 2026-12-21:
/// numbers come as numbers or strings; a dynamic's `timeout` is its expiry
/// (Unix s); a timed group is listed once per day of its `SelfCare`
/// schedule; `autoStatic` is one object or `null`; a blocked group's slot 3
/// is taken as both slots (unverified), its `timeout` 0 as none. An answer
/// without the statics list isn't a profile; another list that isn't one
/// (`BrandMeister` sends `{}` for an empty one) counts as empty.
pub fn parse(body: &[u8]) -> Result<Vec<Group>, String> {
    let value: Value =
        serde_json::from_slice(body).map_err(|_| "the answer is not JSON".to_owned())?;
    if !value
        .get("staticSubscriptions")
        .is_some_and(Value::is_array)
    {
        return Err("the answer is not a device profile".to_owned());
    }
    let mut out: Vec<Group> = Kind::ALL
        .iter()
        .flat_map(|&(kind, field, _)| match &value[field] {
            Value::Array(list) => list.iter().filter_map(|e| entry(kind, e)).collect(),
            e @ Value::Object(_) => entry(kind, e).into_iter().collect(),
            _ => Vec::new(),
        })
        .collect();
    out.sort_unstable();
    out.dedup_by(|a, b| (a.kind, a.slot, a.talkgroup) == (b.kind, b.slot, b.talkgroup));
    out.truncate(MAX_GROUPS);
    Ok(out)
}

#[derive(Default)]
struct Collect(Vec<u8>);

impl Consumer for Collect {
    type Output = Vec<u8>;
    type Error = String;

    fn push(&mut self, chunk: &[u8]) -> Result<(), String> {
        self.0.extend_from_slice(chunk);
        Ok(())
    }

    fn finish(self) -> Result<Vec<u8>, String> {
        Ok(self.0)
    }
}

/// A fetched profile: when (monotonic and wall clock, Unix seconds) and what.
type Got = (Instant, u64, Vec<Group>);

/// One device's cache entry.
#[derive(Default)]
struct Entry {
    got: Option<Got>,
    failures: u32,
    retry_at: Option<Instant>,
}

/// Per device URL. Held across a fetch, so concurrent lists fetch once.
static CACHE: LazyLock<Mutex<HashMap<String, Entry>>> = LazyLock::new(Mutex::default);

async fn download(url: &str, callsign: &str) -> Result<Vec<Group>, String> {
    let url = HttpUrl::parse(url).map_err(str::to_owned)?;
    let request = fetch::Request {
        url,
        user_agent: format!(
            "FerroSpot/{} (+https://github.com/gx1400/FerroSpot; {callsign})",
            env!("CARGO_PKG_VERSION")
        ),
        accept: "application/json",
        etag: None,
        last_modified: None,
        ca_file: None,
        // The whole fetch is held to `TIMEOUT` below; these only bound
        // each step.
        timeouts: Timeouts {
            connect: TIMEOUT * 2,
            response: TIMEOUT * 2,
            idle: TIMEOUT * 2,
            body: TIMEOUT * 2,
        },
        max_body: MAX_BODY,
    };
    let outcome = tokio::time::timeout(TIMEOUT, fetch::fetch(&request, || Ok(Collect::default())))
        .await
        .map_err(|_| "timed out".to_owned())?
        .map_err(|e| e.to_string())?;
    match outcome {
        Outcome::Fetched(f) => parse(&f.value),
        // Never asked conditionally, so a 304 is a confused server.
        Outcome::NotModified => Err("the server answered HTTP 304".to_owned()),
    }
}

/// The profile for `url`: cached, fetched, or `None` (failed, or backing off).
async fn cached(url: &str, callsign: &str) -> Option<(u64, Vec<Group>)> {
    let mut cache = CACHE.lock().await;
    let entry = cache.entry(url.to_owned()).or_default();
    let now = Instant::now();
    if let Some((at, wall, list)) = &entry.got
        && now.duration_since(*at) < FRESH
    {
        return Some((*wall, list.clone()));
    }
    if entry.retry_at.is_some_and(|r| now < r) {
        return None;
    }
    match download(url, callsign).await {
        Ok(list) => {
            let wall = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            *entry = Entry {
                got: Some((Instant::now(), wall, list.clone())),
                ..Entry::default()
            };
            Some((wall, list))
        }
        Err(e) => {
            entry.failures = entry.failures.saturating_add(1);
            let wait = backoff(entry.failures);
            entry.got = None;
            entry.retry_at = Some(Instant::now() + wait);
            let msg = format!(
                "BrandMeister device profile from {url}: {e}; next try in {} s",
                wait.as_secs()
            );
            tracing::debug!("{msg}");
            None
        }
    }
}

/// Talkgroup names from the host file, if the hotspot has it.
fn names(hostfiles: &Path) -> BTreeMap<u32, String> {
    std::fs::read(hostfiles.join(crate::talkgroups::GROUPS_FILE))
        .ok()
        .and_then(|b| crate::talkgroups::parse(&b).ok())
        .map_or_else(BTreeMap::new, |g| g.into_iter().collect())
}

/// The profile of the first enabled `BrandMeister` network, or `None`
/// (none, or it couldn't be read).
pub async fn read(config: &Config, hostfiles: &Path) -> Option<Profile> {
    let (network, url) = config
        .dmr
        .networks
        .iter()
        .filter(|n| n.enabled)
        .find_map(|n| Some((n, device_url(config, n)?)))?;
    let (fetched_at, mut groups) = cached(&url, &config.station.callsign).await?;
    let names = names(hostfiles);
    for g in &mut groups {
        g.name = names.get(&g.talkgroup).cloned();
    }
    Some(Profile {
        network: network.name.clone(),
        fetched_at,
        editable: false,
        groups,
    })
}
