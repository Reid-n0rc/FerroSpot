//! gpsd's JSON protocol, the part FerroSpot reads (`gpsd_json(5)`): one JSON
//! object per line, told apart by `class`. Only `VERSION`, `DEVICES`,
//! `DEVICE`, `TPV`, `SKY`, `TOFF` and `ERROR` matter here; anything else is
//! skipped.
//!
//! Every value is checked before it is kept: a coordinate out of range, a
//! `NaN` or a satellite list longer than [`MAX_SATELLITES`] never reaches the
//! page.

use serde::Deserialize;

/// What `?WATCH` asks for: JSON reports, no NMEA, optionally of one device.
/// `pps` adds gpsd's `TOFF` report of each cycle (and `PPS` where the
/// receiver has a pulse per second): the clock check's input (#7).
pub fn watch_command(device: &str) -> String {
    if device.is_empty() {
        "?WATCH={\"enable\":true,\"json\":true,\"pps\":true}\n".to_owned()
    } else {
        // The device path is checked by the config (`/dev/` and a few
        // characters), so it needs no escaping; serde_json does it anyway.
        format!(
            "?WATCH={{\"enable\":true,\"json\":true,\"pps\":true,\"device\":{}}}\n",
            serde_json::Value::String(device.to_owned())
        )
    }
}

/// Satellites kept from one `SKY`: more than any receiver tracks at once.
pub const MAX_SATELLITES: usize = 64;
/// Longest device path or text field kept.
const MAX_TEXT: usize = 64;

/// One line from gpsd.
#[derive(Debug, Clone, PartialEq)]
pub enum Message {
    /// The greeting: gpsd's release, e.g. `3.25`.
    Version {
        release: String,
    },
    /// The devices gpsd serves (sent after `?WATCH` and on every change).
    Devices(Vec<String>),
    /// One device appeared (`activated` set) or went away.
    Device {
        path: String,
        active: bool,
    },
    Tpv(Tpv),
    Sky(Sky),
    Toff(Toff),
    /// gpsd refused a command.
    Error(String),
    /// Another class, or a line that isn't a gpsd object.
    Other,
}

/// A time-position-velocity report.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tpv {
    pub device: Option<String>,
    /// 0 unknown, 1 no fix, 2 2D, 3 3D.
    pub mode: u8,
    /// The fix's time, Unix milliseconds.
    pub time_ms: Option<i64>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// Height above the ellipsoid... or, when gpsd sends only that, above
    /// mean sea level, in metres.
    pub alt_m: Option<f64>,
    pub speed_mps: Option<f64>,
    pub track_deg: Option<f64>,
    /// Estimated horizontal and vertical error, metres (95 %).
    pub eph_m: Option<f64>,
    pub epv_m: Option<f64>,
}

/// A time offset report (`TOFF`, sent once per cycle with `"pps":true`): the
/// host's clock when the cycle's first data came in, against the GPS time of
/// that cycle. Unlike a `TPV`'s arrival, it doesn't include the time the
/// receiver takes to send the whole cycle: about 1.1 s more on a QLG2 at
/// 9600 baud, measured on the test bed (#7).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Toff {
    pub device: Option<String>,
    /// Host clock minus GPS time, milliseconds.
    pub offset_ms: i64,
}

/// A satellite in view.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Satellite {
    pub prn: i32,
    /// GNSS as gpsd's `gnssid` numbers it (0 GPS, 1 SBAS, 2 Galileo,
    /// 3 `BeiDou`, 4 IMES, 5 QZSS, 6 GLONASS, 7 `NavIC`), if sent.
    pub gnss: Option<u8>,
    pub az_deg: Option<f64>,
    pub el_deg: Option<f64>,
    /// Signal to noise ratio, dB-Hz.
    pub snr: Option<f64>,
    pub used: bool,
}

/// A sky view report. gpsd also sends `SKY` objects with only the dilutions
/// of precision (no `satellites`): `satellites` is `None` then, and the last
/// list stays valid.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sky {
    pub device: Option<String>,
    pub hdop: Option<f64>,
    pub pdop: Option<f64>,
    pub satellites: Option<Vec<Satellite>>,
}

#[derive(Deserialize)]
struct Class<'a> {
    #[serde(borrow)]
    class: &'a str,
}

#[derive(Deserialize)]
struct RawVersion {
    #[serde(default)]
    release: String,
}

#[derive(Deserialize)]
struct RawDevice {
    #[serde(default)]
    path: String,
    #[serde(default)]
    activated: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct RawDevices {
    #[serde(default)]
    devices: Vec<RawDevice>,
}

#[derive(Deserialize)]
struct RawTpv {
    device: Option<String>,
    #[serde(default)]
    mode: u8,
    time: Option<String>,
    lat: Option<f64>,
    lon: Option<f64>,
    #[serde(rename = "altHAE")]
    alt_hae: Option<f64>,
    #[serde(rename = "altMSL")]
    alt_msl: Option<f64>,
    alt: Option<f64>,
    speed: Option<f64>,
    track: Option<f64>,
    eph: Option<f64>,
    epv: Option<f64>,
}

#[derive(Deserialize)]
struct RawSat {
    #[serde(rename = "PRN")]
    prn: i32,
    gnssid: Option<u8>,
    az: Option<f64>,
    el: Option<f64>,
    ss: Option<f64>,
    #[serde(default)]
    used: bool,
}

#[derive(Deserialize)]
struct RawSky {
    device: Option<String>,
    hdop: Option<f64>,
    pdop: Option<f64>,
    satellites: Option<Vec<RawSat>>,
}

#[derive(Deserialize)]
struct RawToff {
    device: Option<String>,
    real_sec: i64,
    real_nsec: i64,
    clock_sec: i64,
    clock_nsec: i64,
}

#[derive(Deserialize)]
struct RawError {
    #[serde(default)]
    message: String,
}

/// Text from gpsd as kept: no control characters, at most [`MAX_TEXT`].
fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .take(MAX_TEXT)
        .collect()
}

/// `v` if it is a number within `range`.
fn within(v: Option<f64>, range: std::ops::RangeInclusive<f64>) -> Option<f64> {
    v.filter(|x| x.is_finite() && range.contains(x))
}

/// Parse one line. Lines that aren't JSON objects with a known class are
/// [`Message::Other`]; a known class with values of the wrong type too.
pub fn parse(line: &[u8]) -> Message {
    let Ok(Class { class }) = serde_json::from_slice::<Class<'_>>(line) else {
        return Message::Other;
    };
    let parsed = match class {
        "VERSION" => serde_json::from_slice::<RawVersion>(line).map(|v| Message::Version {
            release: clean(&v.release),
        }),
        "DEVICES" => serde_json::from_slice::<RawDevices>(line).map(|d| {
            Message::Devices(
                d.devices
                    .iter()
                    .take(MAX_SATELLITES)
                    .map(|d| clean(&d.path))
                    .collect(),
            )
        }),
        "DEVICE" => serde_json::from_slice::<RawDevice>(line).map(|d| Message::Device {
            path: clean(&d.path),
            active: d.activated.is_some_and(|a| a != 0),
        }),
        "TPV" => serde_json::from_slice::<RawTpv>(line).map(|t| Message::Tpv(tpv(&t))),
        "SKY" => serde_json::from_slice::<RawSky>(line).map(|s| Message::Sky(sky(s))),
        "TOFF" => match serde_json::from_slice::<RawToff>(line) {
            Ok(t) => return toff(&t).map_or(Message::Other, Message::Toff),
            Err(e) => Err(e),
        },
        "ERROR" => {
            serde_json::from_slice::<RawError>(line).map(|e| Message::Error(clean(&e.message)))
        }
        _ => return Message::Other,
    };
    parsed.unwrap_or(Message::Other)
}

fn tpv(t: &RawTpv) -> Tpv {
    let lat = within(t.lat, -90.0..=90.0);
    let lon = within(t.lon, -180.0..=180.0);
    // Both or neither.
    let (lat, lon) = match (lat, lon) {
        (Some(a), Some(o)) => (Some(a), Some(o)),
        _ => (None, None),
    };
    let alt = -1_000.0..=100_000.0;
    Tpv {
        device: t.device.as_deref().map(clean),
        mode: t.mode.min(3),
        time_ms: t.time.as_deref().and_then(parse_time_ms),
        lat,
        lon,
        alt_m: within(t.alt_hae, alt.clone())
            .or_else(|| within(t.alt_msl, alt.clone()))
            .or_else(|| within(t.alt, alt)),
        speed_mps: within(t.speed, 0.0..=10_000.0),
        track_deg: within(t.track, 0.0..=360.0),
        eph_m: within(t.eph, 0.0..=1e6),
        epv_m: within(t.epv, 0.0..=1e6),
    }
}

/// Nanoseconds within a second, as gpsd sends them.
const NANOS: std::ops::Range<i64> = 0..1_000_000_000;

/// A `TOFF` with both times in range (seconds of the years 1970 to 9999).
fn toff(t: &RawToff) -> Option<Toff> {
    let secs = 0..253_402_300_800;
    let in_range = secs.contains(&t.real_sec)
        && secs.contains(&t.clock_sec)
        && NANOS.contains(&t.real_nsec)
        && NANOS.contains(&t.clock_nsec);
    if !in_range {
        return None;
    }
    let ms = |sec: i64, nsec: i64| sec * 1000 + nsec / 1_000_000;
    Some(Toff {
        device: t.device.as_deref().map(clean),
        offset_ms: ms(t.clock_sec, t.clock_nsec) - ms(t.real_sec, t.real_nsec),
    })
}

fn sky(s: RawSky) -> Sky {
    Sky {
        device: s.device.as_deref().map(clean),
        hdop: within(s.hdop, 0.0..=100.0),
        pdop: within(s.pdop, 0.0..=100.0),
        satellites: s.satellites.map(|sats| {
            sats.into_iter()
                .take(MAX_SATELLITES)
                .map(|r| Satellite {
                    prn: r.prn,
                    gnss: r.gnssid.filter(|g| *g <= 7),
                    az_deg: within(r.az, 0.0..=360.0),
                    el_deg: within(r.el, -90.0..=90.0),
                    snr: within(r.ss, 0.0..=99.0),
                    used: r.used,
                })
                .collect()
        }),
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's
/// `days_from_civil`).
const fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// gpsd's time, `2026-12-19T17:19:26.000Z` (UTC, fractions optional), as
/// Unix milliseconds.
pub fn parse_time_ms(text: &str) -> Option<i64> {
    let utc = text.strip_suffix('Z')?;
    let (date, time) = utc.split_once('T')?;
    let mut ymd = date.splitn(3, '-').map(|p| p.parse::<i64>().ok());
    let (year, month, day) = (ymd.next()??, ymd.next()??, ymd.next()??);
    let (hms, frac) = time.split_once('.').unwrap_or((time, ""));
    let mut parts = hms.splitn(3, ':').map(|p| p.parse::<i64>().ok());
    let (hour, min, sec) = (parts.next()??, parts.next()??, parts.next()??);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 60 {
        return None;
    }
    if !frac.chars().all(|c| c.is_ascii_digit()) || frac.len() > 9 {
        return None;
    }
    let ms = frac
        .chars()
        .chain(std::iter::repeat('0'))
        .take(3)
        .collect::<String>()
        .parse::<i64>()
        .ok()?;
    Some(((days_from_civil(year, month, day) * 24 + hour) * 60 + min) * 60_000 + sec * 1000 + ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watch_asks_for_json_optionally_of_one_device() {
        assert_eq!(
            watch_command(""),
            "?WATCH={\"enable\":true,\"json\":true,\"pps\":true}\n"
        );
        assert_eq!(
            watch_command("/dev/ttyACM0"),
            "?WATCH={\"enable\":true,\"json\":true,\"pps\":true,\"device\":\"/dev/ttyACM0\"}\n"
        );
    }

    #[test]
    fn toff_is_the_host_clock_minus_gps_time() {
        // A line from the test bed's gpsd 3.27.5 (QLG2, NMEA at 9600 baud).
        let line = br#"{"class":"TOFF","device":"/dev/serial/by-id/usb-QRP_Labs_QLG2_GNSS_RX_00000000001A-if00","real_sec":1797794100,"real_nsec":0,"clock_sec":1797794100,"clock_nsec":487123456,"precision":-1,"shm":"NTP0"}"#;
        assert_eq!(
            parse(line),
            Message::Toff(Toff {
                device: Some(
                    "/dev/serial/by-id/usb-QRP_Labs_QLG2_GNSS_RX_00000000001A-if00".into()
                ),
                offset_ms: 487,
            })
        );
        // Behind GPS time, across a second.
        assert_eq!(
            parse(br#"{"class":"TOFF","real_sec":100,"real_nsec":200000000,"clock_sec":99,"clock_nsec":900000000}"#),
            Message::Toff(Toff {
                device: None,
                offset_ms: -300,
            })
        );
    }

    #[test]
    fn toff_out_of_range_is_skipped() {
        for line in [
            &br#"{"class":"TOFF","real_sec":-1,"real_nsec":0,"clock_sec":1,"clock_nsec":0}"#[..],
            br#"{"class":"TOFF","real_sec":1,"real_nsec":0,"clock_sec":253402300800,"clock_nsec":0}"#,
            br#"{"class":"TOFF","real_sec":1,"real_nsec":1000000000,"clock_sec":1,"clock_nsec":0}"#,
            br#"{"class":"TOFF","real_sec":1,"real_nsec":0,"clock_sec":1,"clock_nsec":-1}"#,
            br#"{"class":"TOFF","real_sec":1.5,"real_nsec":0,"clock_sec":1,"clock_nsec":0}"#,
            br#"{"class":"TOFF","real_sec":1}"#,
        ] {
            assert_eq!(parse(line), Message::Other, "{}", String::from_utf8_lossy(line));
        }
    }

    #[test]
    fn times_parse_to_unix_milliseconds() {
        assert_eq!(parse_time_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_time_ms("1970-01-01T00:00:01.5Z"), Some(1500));
        assert_eq!(
            parse_time_ms("2026-12-19T17:19:26.123Z"),
            Some(1_797_700_766_123)
        );
        assert_eq!(
            parse_time_ms("2000-02-29T00:00:00.000000Z"),
            Some(951_782_400_000)
        );
        assert_eq!(parse_time_ms("1969-12-31T23:59:59Z"), Some(-1000));
        for bad in [
            "2026-12-19T17:19:26",
            "2026-13-01T00:00:00Z",
            "2026-12-00T00:00:00Z",
            "2026-12-19T24:00:00Z",
            "2026-12-19T23:60:00Z",
            "2026-12-19T23:59:61Z",
            "2026-12-19T23:59:59.x1Z",
            "2026-12-19T23:59:59.1234567890Z",
            "2026-12-19 23:59:59Z",
            "2026-12T23:59:59Z",
            "x",
        ] {
            assert_eq!(parse_time_ms(bad), None, "{bad}");
        }
    }

    #[test]
    fn version_devices_device_and_error() {
        assert_eq!(
            parse(br#"{"class":"VERSION","release":"3.25","rev":"3.25","proto_major":3,"proto_minor":15}"#),
            Message::Version { release: "3.25".into() }
        );
        assert_eq!(
            parse(br#"{"class":"DEVICES","devices":[{"class":"DEVICE","path":"/dev/ttyACM0","driver":"u-blox"},{"path":"/dev/pps0"}]}"#),
            Message::Devices(vec!["/dev/ttyACM0".into(), "/dev/pps0".into()])
        );
        assert_eq!(parse(br#"{"class":"DEVICES"}"#), Message::Devices(vec![]));
        assert_eq!(
            parse(br#"{"class":"DEVICE","path":"/dev/ttyACM0","activated":"2026-12-19T17:19:26.000Z"}"#),
            Message::Device { path: "/dev/ttyACM0".into(), active: true }
        );
        assert_eq!(
            parse(br#"{"class":"DEVICE","path":"/dev/ttyACM0","activated":0}"#),
            Message::Device {
                path: "/dev/ttyACM0".into(),
                active: false
            }
        );
        assert_eq!(
            parse(br#"{"class":"ERROR","message":"Unrecognized request '?FOO'\u0007"}"#),
            Message::Error("Unrecognized request '?FOO'".into())
        );
    }

    #[test]
    fn other_lines_are_skipped() {
        for line in [
            &b"$GPGGA,171926.00,4404.14063,N"[..],
            b"",
            b"[1,2]",
            br#"{"class":"WATCH","enable":true}"#,
            br#"{"class":"PPS","device":"/dev/pps0"}"#,
            br#"{"nope":1}"#,
            br#"{"class":"TPV","mode":"3"}"#,
            br#"{"class":"SKY","satellites":[{"az":1}]}"#,
        ] {
            assert_eq!(
                parse(line),
                Message::Other,
                "{}",
                String::from_utf8_lossy(line)
            );
        }
    }

    fn maybe_tpv(line: &[u8]) -> Option<Tpv> {
        match parse(line) {
            Message::Tpv(t) => Some(t),
            _ => None,
        }
    }

    fn maybe_sky(line: &[u8]) -> Option<Sky> {
        match parse(line) {
            Message::Sky(s) => Some(s),
            _ => None,
        }
    }

    fn tpv_of(line: &[u8]) -> Tpv {
        maybe_tpv(line).expect("a TPV")
    }

    fn sky_of(line: &[u8]) -> Sky {
        maybe_sky(line).expect("a SKY")
    }

    #[test]
    fn a_3d_tpv_and_its_checks() {
        assert_eq!(maybe_tpv(b"{}"), None);
        assert_eq!(maybe_sky(b"{}"), None);
        let t = tpv_of(
            br#"{"class":"TPV","device":"/dev/ttyACM0","mode":3,"time":"2034-11-01T17:19:26.000Z","ept":0.005,"lat":44.069010500,"lon":-121.314246333,"altHAE":1125.9000,"altMSL":1147.2000,"alt":1147.2000,"epx":6.294,"epy":10.947,"epv":29.210,"speed":0.060,"track":359.5,"eph":17.290}"#,
        );
        assert_eq!(t.mode, 3);
        assert_eq!(t.device.as_deref(), Some("/dev/ttyACM0"));
        assert_eq!(t.lat, Some(44.069_010_5));
        assert_eq!(t.alt_m, Some(1125.9), "height above the ellipsoid first");
        assert_eq!(t.eph_m, Some(17.29));
        assert_eq!(t.track_deg, Some(359.5));
        assert!(t.time_ms.is_some());
        let t = tpv_of(br#"{"class":"TPV","mode":3,"lat":91,"lon":1,"altMSL":12.5,"speed":-1}"#);
        assert_eq!((t.lat, t.lon), (None, None), "no half positions");
        assert_eq!(t.alt_m, Some(12.5));
        assert_eq!(t.speed_mps, None);
        let t = tpv_of(br#"{"class":"TPV","mode":9,"alt":3}"#);
        assert_eq!((t.mode, t.alt_m), (3, Some(3.0)));
    }

    #[test]
    fn a_sky_with_and_without_satellites() {
        let s = sky_of(
            br#"{"class":"SKY","hdop":0.91,"pdop":1.56,"satellites":[{"PRN":66,"gnssid":6,"svid":2,"az":78.0,"el":37.0,"ss":27.0,"used":true},{"PRN":84,"az":353.0,"el":1.0,"used":false},{"PRN":1,"gnssid":9,"az":400,"el":-91,"ss":120}]}"#,
        );
        assert_eq!(s.hdop, Some(0.91));
        let sats = s.satellites.unwrap();
        assert_eq!(sats.len(), 3);
        assert_eq!(
            sats[0],
            Satellite {
                prn: 66,
                gnss: Some(6),
                az_deg: Some(78.0),
                el_deg: Some(37.0),
                snr: Some(27.0),
                used: true
            }
        );
        assert_eq!(sats[1].snr, None);
        assert_eq!(
            (sats[2].gnss, sats[2].az_deg, sats[2].el_deg, sats[2].snr),
            (None, None, None, None)
        );
        let s = sky_of(br#"{"class":"SKY","hdop":0.91,"uSat":12}"#);
        assert_eq!(s.satellites, None);
        let many: Vec<String> = (0..100).map(|i| format!(r#"{{"PRN":{i}}}"#)).collect();
        let line = format!(r#"{{"class":"SKY","satellites":[{}]}}"#, many.join(","));
        let s = sky_of(line.as_bytes());
        assert_eq!(s.satellites.unwrap().len(), MAX_SATELLITES);
    }
}
