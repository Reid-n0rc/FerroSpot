//! The reflector lists' download (#741 part 1c-2, the core of the host-file
//! updater #11, decisions 87, 122 and 123): what the config says about the
//! source, and the check a downloaded `reflectors.json` must pass before it
//! may replace the copy in use.
//!
//! - [`Source`]: the URL of `[hostfiles.reflectors]` with its address
//!   policy (`Reach::of_reflectors`). A source of the operator's own is
//!   fetched from public addresses only unless `allow_local = true`.
//! - [`check`]: JSON, a `format` this build reads, still CC BY 4.0, at
//!   least one reflector, and no list more than [`MAX_DROP_PERCENT`] %
//!   shorter than in the last copy accepted from the same URL.
//!
//! Nothing downloads yet: the download that uses both (size and time
//! limits, the last good copy kept, the reason recorded) is the next PR of
//! part 1c-2, and the schedule and the gateway files are part 1c-3.

use std::collections::BTreeMap;

use ferrospot_config::Config;
use ferrospot_config::source_policy::Reach;
use serde::Deserialize;
use serde::de::IgnoredAny;

use crate::dmrid::fetch;

#[cfg(test)]
mod tests;

/// The `format` this build reads (dvHostFileGeneration's `FORMAT`).
const FORMAT: u64 = 1;
/// The licence the data must still carry (SPDX).
const LICENSE: &str = "CC-BY-4.0";
/// A list may have at most this much fewer entries than in the last copy
/// from the same URL: the generator's own limit (decision 87).
const MAX_DROP_PERCENT: usize = 25;
/// The lists whose gateways take reflectors from the file.
const REFLECTOR_LISTS: [&str; 5] = ["ysf", "p25", "nxdn", "m17", "urf"];
const DMR_NETWORKS: &str = "dmr_networks";

/// What the config says about the download.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub enabled: bool,
    pub url: String,
    /// The station's callsign, sent in the `User-Agent`.
    pub callsign: String,
    /// Which addresses the download may go to (`allow_local`).
    pub addresses: fetch::AddressPolicy,
}

impl Source {
    pub fn from_config(config: &Config) -> Self {
        let reflectors = &config.hostfiles.reflectors;
        Self {
            enabled: reflectors.enabled,
            url: reflectors.url.clone(),
            callsign: config.station.callsign.clone(),
            addresses: Reach::of_reflectors(reflectors).into(),
        }
    }

    fn user_agent(&self) -> String {
        format!(
            "FerroSpot/{} (+https://github.com/gx1400/FerroSpot; {})",
            env!("CARGO_PKG_VERSION"),
            self.callsign
        )
    }
}

/// A file that passed [`check`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Accepted {
    pub counts: BTreeMap<String, usize>,
    pub generated_at: Option<String>,
}

#[derive(Deserialize)]
struct Head {
    format: u64,
}

#[derive(Deserialize)]
struct Doc {
    #[serde(default)]
    generated_at: Option<String>,
    source: DocSource,
    lists: Lists,
}

#[derive(Deserialize)]
struct DocSource {
    license: String,
}

/// Only the lists this build counts: serde skips any other member,
/// whatever its shape, and refuses a known list given twice.
#[derive(Deserialize)]
struct Lists {
    ysf: Option<List>,
    p25: Option<List>,
    nxdn: Option<List>,
    m17: Option<List>,
    urf: Option<List>,
    dmr_networks: Option<List>,
}

impl Lists {
    /// Each list by its name, in the order of [`REFLECTOR_LISTS`], then
    /// the DMR networks.
    fn named(&self) -> [(&'static str, Option<&List>); 6] {
        [
            ("ysf", self.ysf.as_ref()),
            ("p25", self.p25.as_ref()),
            ("nxdn", self.nxdn.as_ref()),
            ("m17", self.m17.as_ref()),
            ("urf", self.urf.as_ref()),
            (DMR_NETWORKS, self.dmr_networks.as_ref()),
        ]
    }
}

#[derive(Deserialize)]
struct List {
    entries: Vec<IgnoredAny>,
}

/// Check a downloaded `reflectors.json`. `last` is the entries per list of
/// the copy in use when that came from the same URL. The error is a
/// sentence for the operator that never quotes the file.
pub fn check(body: &[u8], last: Option<&BTreeMap<String, usize>>) -> Result<Accepted, String> {
    const NOT_OURS: &str = "the file is not a reflectors.json as dvHostFileGeneration writes it";
    serde_json::from_slice::<IgnoredAny>(body).map_err(|_| "the file is not JSON".to_owned())?;
    let head: Head = serde_json::from_slice(body).map_err(|_| NOT_OURS.to_owned())?;
    if head.format != FORMAT {
        return Err(format!(
            "the file has format {}, and this version reads format {FORMAT}",
            head.format
        ));
    }
    let doc: Doc = serde_json::from_slice(body).map_err(|_| NOT_OURS.to_owned())?;
    if doc.source.license != LICENSE {
        return Err("the file's licence is not CC BY 4.0".to_owned());
    }
    let counts: BTreeMap<String, usize> = doc
        .lists
        .named()
        .into_iter()
        .filter_map(|(name, list)| Some((name.to_owned(), list?.entries.len())))
        .collect();
    if !REFLECTOR_LISTS
        .iter()
        .any(|name| counts.get(*name).is_some_and(|n| *n > 0))
    {
        return Err("the file lists no reflectors".to_owned());
    }
    // Walk the lists this build counts, not the names in `last`: a name it
    // doesn't know (a newer build's status file, a damaged one) is ignored,
    // and no name from a file ends up in the reason.
    for name in REFLECTOR_LISTS.iter().chain([&DMR_NETWORKS]) {
        let Some(&was) = last.and_then(|last| last.get(*name)) else {
            continue;
        };
        let now = counts.get(*name).copied().unwrap_or(0);
        // In u128: `was` is read from disk, and a usize product overflows
        // on the 32-bit image, where a panic aborts the server.
        if now as u128 * 100 < was as u128 * (100 - MAX_DROP_PERCENT as u128) {
            return Err(format!(
                "the new {name} list has {now} entries, the last one {was}: more than {MAX_DROP_PERCENT} % fewer, so it is not used"
            ));
        }
    }
    Ok(Accepted {
        counts,
        generated_at: doc.generated_at.filter(|at| at.len() <= 64),
    })
}
