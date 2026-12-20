//! Maidenhead locators (the ham grid square, e.g. `EM48vp`) and the position
//! others may see (`[gps] location_precision`, #284).

use ferrospot_config::model::LocationPrecision;

/// The Maidenhead locator of a position, with `pairs` pairs (2 = `EM48`,
/// 3 = `EM48vp`). `None` outside the valid range.
pub fn locator(lat: f64, lon: f64, pairs: usize) -> Option<String> {
    if !(lat.is_finite()
        && lon.is_finite()
        && (-90.0..=90.0).contains(&lat)
        && (-180.0..=180.0).contains(&lon))
    {
        return None;
    }
    // The north pole and the antimeridian belong to the last square.
    let x = (lon + 180.0).min(360.0 - 1e-9);
    let y = (lat + 90.0).min(180.0 - 1e-9);
    let mut out = String::with_capacity(pairs * 2);
    // Field (18 × 18, letters), square (10 × 10, digits), subsquare (24 ×
    // 24, letters).
    let steps: [(f64, f64, u8, u8); 3] = [
        (20.0, 10.0, b'A', 18),
        (2.0, 1.0, b'0', 10),
        (2.0 / 24.0, 1.0 / 24.0, b'a', 24),
    ];
    let (mut rx, mut ry) = (x, y);
    for &(w, h, base, n) in steps.iter().take(pairs) {
        // Both are in 0..n by construction; the casts can't truncate.
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let (i, j) = (((rx / w) as u8).min(n - 1), ((ry / h) as u8).min(n - 1));
        out.push(char::from(base + i));
        out.push(char::from(base + j));
        rx -= f64::from(i) * w;
        ry -= f64::from(j) * h;
    }
    Some(out)
}

/// The centre of a locator square, as latitude and longitude.
pub fn centre(loc: &str) -> Option<(f64, f64)> {
    let b = loc.as_bytes();
    if b.len() < 2 || !b.len().is_multiple_of(2) || b.len() > 6 {
        return None;
    }
    let mut lon = -180.0;
    let mut lat = -90.0;
    let steps: [(f64, f64, u8, u8); 3] = [
        (20.0, 10.0, b'A', 18),
        (2.0, 1.0, b'0', 10),
        (2.0 / 24.0, 1.0 / 24.0, b'a', 24),
    ];
    let mut size = (0.0, 0.0);
    for (k, &(w, h, base, n)) in steps.iter().enumerate().take(b.len() / 2) {
        let (i, j) = (
            b[2 * k].to_ascii_lowercase(),
            b[2 * k + 1].to_ascii_lowercase(),
        );
        let base = base.to_ascii_lowercase();
        let (i, j) = (i.checked_sub(base)?, j.checked_sub(base)?);
        if i >= n || j >= n {
            return None;
        }
        lon += f64::from(i) * w;
        lat += f64::from(j) * h;
        size = (w, h);
    }
    Some((lat + size.1 / 2.0, lon + size.0 / 2.0))
}

/// A position as someone may see it.
#[derive(Debug, Clone, PartialEq)]
pub struct Shown {
    pub lat: f64,
    pub lon: f64,
    pub locator: String,
}

/// What `precision` lets others see of a position: exactly, the centre of
/// its 6- or 4-character locator square, or nothing.
pub fn reduce(lat: f64, lon: f64, precision: LocationPrecision) -> Option<Shown> {
    let pairs = match precision {
        LocationPrecision::Off => return None,
        LocationPrecision::Exact | LocationPrecision::Grid6 => 3,
        LocationPrecision::Grid4 => 2,
    };
    let locator = locator(lat, lon, pairs)?;
    if precision == LocationPrecision::Exact {
        return Some(Shown { lat, lon, locator });
    }
    let (lat, lon) = centre(&locator)?;
    Some(Shown { lat, lon, locator })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_locators() {
        // gpsd's neo-m8n capture (Bend, Oregon), St. Louis, Sydney.
        assert_eq!(
            locator(44.069_010_5, -121.314_246, 3).as_deref(),
            Some("CN94ib")
        );
        assert_eq!(locator(38.627, -90.199, 3).as_deref(), Some("EM48vp"));
        assert_eq!(locator(38.627, -90.199, 2).as_deref(), Some("EM48"));
        assert_eq!(locator(38.627, -90.199, 1).as_deref(), Some("EM"));
        assert_eq!(locator(-33.86, 151.21, 3).as_deref(), Some("QF56od"));
        assert_eq!(locator(90.0, 180.0, 3).as_deref(), Some("RR99xx"));
        assert_eq!(locator(-90.0, -180.0, 3).as_deref(), Some("AA00aa"));
        assert_eq!(locator(91.0, 0.0, 3), None);
        assert_eq!(locator(f64::NAN, 0.0, 3), None);
    }

    #[test]
    fn centres_of_squares() {
        let (lat, lon) = centre("EM48").unwrap();
        assert!(
            (lat - 38.5).abs() < 1e-9 && (lon + 91.0).abs() < 1e-9,
            "{lat} {lon}"
        );
        let (lat, lon) = centre("EM48vp").unwrap();
        assert_eq!(locator(lat, lon, 3).as_deref(), Some("EM48vp"));
        assert!(
            (lat - 38.645_833).abs() < 1e-5 && (lon + 90.208_333).abs() < 1e-5,
            "{lat} {lon}"
        );
        assert_eq!(centre("em48VP"), centre("EM48vp"), "case does not matter");
        for bad in ["", "E", "EM4", "SM48", "EMA8", "EM48zz", "EM48vp12", "!!"] {
            assert_eq!(centre(bad), None, "{bad}");
        }
    }

    #[test]
    fn what_others_see() {
        let (lat, lon) = (38.627_123, -90.199_456);
        let exact = reduce(lat, lon, LocationPrecision::Exact).unwrap();
        assert_eq!(
            (exact.lat, exact.lon, exact.locator.as_str()),
            (lat, lon, "EM48vp")
        );
        let six = reduce(lat, lon, LocationPrecision::Grid6).unwrap();
        assert_eq!(six.locator, "EM48vp");
        assert_eq!(Some((six.lat, six.lon)), centre("EM48vp"));
        let four = reduce(lat, lon, LocationPrecision::Grid4).unwrap();
        assert_eq!(four.locator, "EM48");
        assert_eq!(Some((four.lat, four.lon)), centre("EM48"));
        assert_eq!(reduce(lat, lon, LocationPrecision::Off), None);
        assert_eq!(reduce(100.0, lon, LocationPrecision::Grid6), None);
    }
}
