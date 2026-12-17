//! FerroSpot host files (decision 12): `DVRef` reflector lists → one canonical
//! JSON snapshot (`reflectors.json`) → per-gateway files rendered from it.
//!
//! Used by the CI snapshot workflow (`.github/workflows/hostfiles.yml`) and,
//! later, by the hotspot's own updater (#11), so both apply the same checks.

pub mod dvref;
pub mod model;
pub mod render;
pub mod site;
pub mod snapshot;

use std::time::{SystemTime, UNIX_EPOCH};

/// `YYYY-MM-DDTHH:MM:SSZ` (UTC) for `t`.
#[must_use]
pub fn rfc3339(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = i64::try_from(days).unwrap_or(0) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem / 60) % 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    #[test]
    fn timestamps() {
        assert_eq!(super::rfc3339(super::UNIX_EPOCH), "1970-01-01T00:00:00Z");
        let t = super::UNIX_EPOCH + Duration::from_secs(1_797_430_728);
        assert_eq!(super::rfc3339(t), "2026-12-16T14:18:48Z");
    }
}
