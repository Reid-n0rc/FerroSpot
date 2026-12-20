//! Amateur band plan for the bands MMDVM hotspots use (#172): which
//! frequencies each ITU region allocates to the amateur service, and the
//! standard repeater offset and direction per band segment.
//!
//! A hotspot's transmit frequency is its *output* (what radios listen to) and
//! its receive frequency the *input*, like a repeater's, so a segment is keyed
//! by the output frequencies the band plan lists, and [`Direction`] says on
//! which side of it the input lies.
//!
//! Every number below cites its source, one of:
//!
//! - **RR Art. 5**: ITU Radio Regulations, Article 5, Table of Frequency
//!   Allocations, read in the IARU's excerpt of the amateur allocations
//!   (*Amateur and Amateur-satellite Service Spectrum*, January 2020,
//!   <https://www.iaru.org/wp-content/uploads/2020/01/Amateur-Services-Spectrum-2020_.pdf>,
//!   sections 2.14 to 2.18). The same edges are in the US rules' per-region
//!   table, 47 CFR 97.301(a).
//! - **IARU R1**: IARU Region 1 VHF Handbook 11.01, December 2026, chapter 7
//!   (<https://www.iaru-r1.org/wp-content/uploads/2026/12/IARU-VHF-11.01.pdf>).
//! - **IARU R2**: IARU Region 2 Band Plan, adopted at Viña del Mar, 14
//!   October 2016 (<https://www.iaru.org/wp-content/uploads/2020/01/R2-Band-Plan-2016.pdf>).
//! - **IARU R3**: IARU Region 3 Interim Band Plan, document R3-004 rev. 2,
//!   September 2019 (<https://www.iaru.org/wp-content/uploads/2020/01/R3-004-IARU-Region-3-Bandplan-rev.2.pdf>).
//! - **ARRL**: the ARRL band plan (<https://www.arrl.org/band-plan>, read
//!   2026-12-19) and the offsets table of ARRL Amateur Radio Education &
//!   Technology Program, Unit 6, *Repeater and Remote Operation*
//!   (<https://www.arrl.org/files/file/LabHandbook/RLH%20Unit%206.pdf>): the
//!   United States' national plan, used where the Region 2 plan leaves a
//!   band to local option.
//!
//! Nothing is guessed. Where the sources give no single offset (a segment
//! with two listed shifts, a band whose plan has several, all of Region 3,
//! whose plan lists no repeater pairs), there is no standard offset and the
//! user sets one (`offset = "custom"`).
//!
//! Allocations are the widest range the Radio Regulations give the amateur
//! service in the region, footnotes that add it in some of its countries
//! included (70 cm: RR 5.270 and 5.284). The band check catches a typo or a
//! frequency in the wrong band; whether a licence allows a frequency is a
//! national matter that only the licensee can answer (decision 40).

use serde::Serialize;

use crate::model::Region;

const KHZ: u64 = 1_000;
const MHZ: u64 = 1_000_000;

/// Which side of the transmit frequency the paired receive frequency lies.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    /// Receive above transmit (`+`).
    Up,
    /// Receive below transmit (`-`).
    Down,
}

impl Direction {
    /// The other direction.
    #[must_use]
    pub const fn opposite(self) -> Self {
        match self {
            Self::Up => Self::Down,
            Self::Down => Self::Up,
        }
    }

    /// `tx` moved by `offset` this way, or `None` past the range of `u64`.
    #[must_use]
    pub const fn apply(self, tx: u64, offset: u64) -> Option<u64> {
        match self {
            Self::Up => tx.checked_add(offset),
            Self::Down => tx.checked_sub(offset),
        }
    }

    /// `+` or `-`, as radios show a repeater shift.
    #[must_use]
    pub const fn sign(self) -> char {
        match self {
            Self::Up => '+',
            Self::Down => '-',
        }
    }
}

/// Output frequencies the band plan pairs with inputs at one offset.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Segment {
    /// Lowest output (transmit) frequency of the segment, in hertz.
    pub tx_low_hz: u64,
    /// Highest output frequency, in hertz (inclusive).
    pub tx_high_hz: u64,
    pub offset_hz: u64,
    pub direction: Direction,
    /// Where the pairing comes from.
    pub source: &'static str,
}

impl Segment {
    #[must_use]
    pub const fn contains(&self, hz: u64) -> bool {
        self.tx_low_hz <= hz && hz <= self.tx_high_hz
    }
}

/// The offset for an output frequency outside every listed segment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct DefaultOffset {
    pub offset_hz: u64,
    /// `None` when the plan leaves the direction to local option: then the
    /// receive frequency goes above the transmit one, unless that leaves the
    /// band (decision 40).
    pub direction: Option<Direction>,
    pub source: &'static str,
}

/// One amateur band in one region.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Band {
    /// Common name, e.g. `70 cm`.
    pub name: &'static str,
    /// Lowest frequency allocated to the amateur service, in hertz.
    pub low_hz: u64,
    /// Highest frequency, in hertz (inclusive).
    pub high_hz: u64,
    /// Where the allocation comes from.
    pub source: &'static str,
    /// Repeater output segments with their pairing, not overlapping.
    pub segments: &'static [Segment],
    /// The band's offset outside the segments, if the plan has one.
    pub default_offset: Option<DefaultOffset>,
}

impl Band {
    #[must_use]
    pub const fn contains(&self, hz: u64) -> bool {
        self.low_hz <= hz && hz <= self.high_hz
    }
}

// Sources, as short citations; the module documentation has the full ones.

/// RR Art. 5: 144-146 MHz AMATEUR in all regions, 146-148 MHz AMATEUR in
/// Regions 2 and 3.
const RR_2M: &str = "ITU RR Article 5 (144-146 MHz all regions; 146-148 MHz Regions 2 and 3)";
/// RR Art. 5: 220-225 MHz AMATEUR in Region 2 only.
const RR_125CM: &str = "ITU RR Article 5 (220-225 MHz, Region 2)";
/// RR Art. 5: 430-440 MHz in all regions (primary in Region 1, secondary in
/// Regions 2 and 3).
const RR_70CM_R1: &str = "ITU RR Article 5 (430-440 MHz)";
/// RR Art. 5: 430-440 MHz; RR 5.270 adds 420-430 and 440-450 MHz in
/// Australia, the United States, Jamaica and the Philippines, RR 5.284
/// 440-450 MHz in Canada.
const RR_70CM_R23: &str =
    "ITU RR Article 5 (430-440 MHz; 420-430 and 440-450 MHz by RR 5.270 and 5.284)";
/// RR Art. 5: 902-928 MHz Amateur in Region 2 only.
const RR_33CM: &str = "ITU RR Article 5 (902-928 MHz, Region 2)";
/// RR Art. 5: 1240-1300 MHz Amateur in all regions.
const RR_23CM: &str = "ITU RR Article 5 (1240-1300 MHz)";

/// IARU R1 7.4: "Repeater Input exclusive" 144.975-145.194 MHz, "Repeater
/// Output exclusive" 145.575-145.7935 MHz, 600 kHz apart (RV48 = output
/// 145.600 MHz, the old R0, input 145.000 MHz).
const R1_2M: &str = "IARU Region 1 VHF Handbook 11.01, 7.4: repeater outputs 145.575-145.7935 MHz, inputs 600 kHz below";
/// IARU R1 7.5: "Repeater Output Region 1, 12.5 kHz spacing, 7.6 MHz shift"
/// 438.650-439.5875 MHz; inputs 431.050-431.9875 MHz.
const R1_70CM_76: &str =
    "IARU Region 1 VHF Handbook 11.01, 7.5: repeater outputs 438.650-439.5875 MHz, 7.6 MHz shift";
/// IARU R1 7.5: "FM repeater output-channel freqs (F/PA/ON), 12,5 kHz
/// spacing, 1.6 MHz shift" 430.025-430.375 MHz; inputs 431.625-431.975 MHz.
/// The national plan of France, the Netherlands and Belgium, endorsed by
/// Region 1 (footnote a).
const R1_70CM_16: &str = "IARU Region 1 VHF Handbook 11.01, 7.5: F/PA/ON repeater outputs 430.025-430.375 MHz, inputs 1.6 MHz above";
/// IARU R1 7.6: "FM Digital voice Repeater OUTPUT" RM0-RM19,
/// 1297.000-1297.475 MHz; "Repeater INPUT" RM0-RM19, 1291.000-1291.475 MHz.
/// (The supplemental plan for countries applying ECC Decision (25)01 pairs
/// them with 1257 MHz instead; it is not the band plan's default.)
const R1_23CM_RM: &str = "IARU Region 1 VHF Handbook 11.01, 7.6: repeater outputs RM0-RM19 1297.000-1297.475 MHz, inputs 6 MHz below";
/// IARU R1 7.6: repeater outputs RS1-RS28 1242.025-1242.700 MHz, inputs
/// 1270.025-1270.700 MHz.
const R1_23CM_RS: &str = "IARU Region 1 VHF Handbook 11.01, 7.6: repeater outputs RS1-RS28 1242.025-1242.700 MHz, inputs 28 MHz above";
/// IARU R1 7.6: repeater outputs R20-R68 1258.150-1259.350 MHz, inputs
/// 1293.150-1294.350 MHz.
const R1_23CM_R: &str = "IARU Region 1 VHF Handbook 11.01, 7.6: repeater outputs R20-R68 1258.150-1259.350 MHz, inputs 35 MHz above";

/// IARU R2, 2 METERS: "Repeater outputs (input -600 kHz)" 145.200-145.500,
/// 146.600-146.990 and 147.590-148.000 MHz; every input segment says
/// "(output +600 kHz)".
const R2_2M: &str = "IARU Region 2 Band Plan 2016, 2 m: repeater outputs, input -600 kHz";
/// ARRL band plan, 2 Meters: "Repeater outputs" 147.00-147.39 MHz,
/// "Repeater inputs" 147.60-147.99 MHz. The United States pairs this part of
/// the band the other way round from the Region 2 plan, which lists
/// 146.990-147.400 MHz as inputs.
const ARRL_2M_147: &str = "ARRL band plan, 2 m: repeater outputs 147.00-147.39 MHz, inputs 147.60-147.99 MHz (United States)";
/// IARU R2, 1.25 METER: "Repeater outputs (20 kHz channels) (input -1600
/// kHz)" 223.850-225.000 MHz, inputs "(output +1600 kHz)".
const R2_125CM: &str =
    "IARU Region 2 Band Plan 2016, 1.25 m: repeater outputs 223.850-225.000 MHz, input -1600 kHz";
/// ARRL Unit 6, "Repeater Input/Output Offsets": "70 cm 5 MHz". The ARRL
/// band plan lists 442.00-445.00 and 447.00-450.00 MHz as "Repeater inputs
/// and outputs (local option)", so the direction is local; the Region 2 plan
/// has no 70 cm repeater segments ("Local Option").
const ARRL_70CM: &str =
    "ARRL Unit 6, repeater offsets: 70 cm 5 MHz; direction local option (ARRL band plan)";
/// IARU R2, 33 CENTIMETERS: "Repeater outputs (input -25 MHz)"
/// 927.125-928.000 MHz, inputs 902.125-903.000 MHz "(output +25 MHz)".
const R2_33CM: &str =
    "IARU Region 2 Band Plan 2016, 33 cm: repeater outputs 927.125-928.000 MHz, input -25 MHz";
/// ARRL band plan, 33 Centimeters: "Repeater outputs 25 MHz split paired
/// with those in 902.0000-902.0750", 927.000-927.075 MHz (the Region 2 plan
/// calls this part "Local option").
const ARRL_33CM: &str =
    "ARRL band plan, 33 cm: repeater outputs 927.000-927.075 MHz, 25 MHz split (United States)";
/// IARU R2, 23 CENTIMETERS: "Repeater outputs, 25 kHz channel spacing,
/// paired with 1270.000-1276.000" at 1282.000-1288.000 MHz.
const R2_23CM_12: &str = "IARU Region 2 Band Plan 2016, 23 cm: repeater outputs 1282.000-1288.000 MHz, inputs 1270.000-1276.000 MHz";
/// IARU R2, 23 CENTIMETERS: "Repeater outputs ... paired with
/// 1270.000-1274.000 (Regional option)" at 1290.000-1294.000 MHz.
const R2_23CM_20: &str = "IARU Region 2 Band Plan 2016, 23 cm: repeater outputs 1290.000-1294.000 MHz, inputs 1270.000-1274.000 MHz (regional option)";

const fn seg(
    tx_low_hz: u64,
    tx_high_hz: u64,
    offset_hz: u64,
    direction: Direction,
    source: &'static str,
) -> Segment {
    Segment {
        tx_low_hz,
        tx_high_hz,
        offset_hz,
        direction,
        source,
    }
}

use Direction::{Down, Up};

/// Region 1: no 1.25 m or 33 cm allocation (RR Art. 5).
const REGION_1: &[Band] = &[
    Band {
        name: "2 m",
        low_hz: 144 * MHZ,
        high_hz: 146 * MHZ,
        source: RR_2M,
        segments: &[seg(145_575 * KHZ, 145_793_500, 600 * KHZ, Down, R1_2M)],
        // The band's only repeater pairing.
        default_offset: Some(DefaultOffset {
            offset_hz: 600 * KHZ,
            direction: Some(Down),
            source: R1_2M,
        }),
    },
    Band {
        name: "70 cm",
        low_hz: 430 * MHZ,
        high_hz: 440 * MHZ,
        source: RR_70CM_R1,
        // Left out: outputs 434.600-434.9875 MHz, for which 7.5 lists "1.6
        // or 2.0 MHz shift", and the UK's outputs at 433.000-433.375 MHz,
        // which are inputs in the rest of the region.
        segments: &[
            seg(430_025 * KHZ, 430_375 * KHZ, 1_600 * KHZ, Up, R1_70CM_16),
            seg(438_650 * KHZ, 439_587_500, 7_600 * KHZ, Down, R1_70CM_76),
        ],
        // 7.6, 1.6 and 2.0 MHz shifts: no single one for the band.
        default_offset: None,
    },
    Band {
        name: "23 cm",
        low_hz: 1240 * MHZ,
        high_hz: 1300 * MHZ,
        source: RR_23CM,
        segments: &[
            seg(1_242_025 * KHZ, 1_242_700 * KHZ, 28 * MHZ, Up, R1_23CM_RS),
            seg(1_258_150 * KHZ, 1_259_350 * KHZ, 35 * MHZ, Up, R1_23CM_R),
            seg(1_297_000 * KHZ, 1_297_475 * KHZ, 6 * MHZ, Down, R1_23CM_RM),
        ],
        default_offset: None,
    },
];

const REGION_2: &[Band] = &[
    Band {
        name: "2 m",
        low_hz: 144 * MHZ,
        high_hz: 148 * MHZ,
        source: RR_2M,
        segments: &[
            seg(145_200 * KHZ, 145_500 * KHZ, 600 * KHZ, Down, R2_2M),
            seg(146_600 * KHZ, 146_990 * KHZ, 600 * KHZ, Down, R2_2M),
            seg(147_000 * KHZ, 147_390 * KHZ, 600 * KHZ, Up, ARRL_2M_147),
            seg(147_590 * KHZ, 148 * MHZ, 600 * KHZ, Down, R2_2M),
        ],
        // Every Region 2 pair has the input 600 kHz below the output.
        default_offset: Some(DefaultOffset {
            offset_hz: 600 * KHZ,
            direction: Some(Down),
            source: R2_2M,
        }),
    },
    Band {
        name: "1.25 m",
        low_hz: 220 * MHZ,
        high_hz: 225 * MHZ,
        source: RR_125CM,
        segments: &[seg(223_850 * KHZ, 225 * MHZ, 1_600 * KHZ, Down, R2_125CM)],
        default_offset: Some(DefaultOffset {
            offset_hz: 1_600 * KHZ,
            direction: Some(Down),
            source: R2_125CM,
        }),
    },
    Band {
        name: "70 cm",
        low_hz: 420 * MHZ,
        high_hz: 450 * MHZ,
        source: RR_70CM_R23,
        segments: &[],
        default_offset: Some(DefaultOffset {
            offset_hz: 5 * MHZ,
            direction: None,
            source: ARRL_70CM,
        }),
    },
    Band {
        name: "33 cm",
        low_hz: 902 * MHZ,
        high_hz: 928 * MHZ,
        source: RR_33CM,
        segments: &[
            seg(927 * MHZ, 927_075 * KHZ, 25 * MHZ, Down, ARRL_33CM),
            seg(927_125 * KHZ, 928 * MHZ, 25 * MHZ, Down, R2_33CM),
        ],
        // Both plans pair the whole band 25 MHz apart, inputs below.
        default_offset: Some(DefaultOffset {
            offset_hz: 25 * MHZ,
            direction: Some(Down),
            source: R2_33CM,
        }),
    },
    Band {
        name: "23 cm",
        low_hz: 1240 * MHZ,
        high_hz: 1300 * MHZ,
        source: RR_23CM,
        segments: &[
            seg(1282 * MHZ, 1288 * MHZ, 12 * MHZ, Down, R2_23CM_12),
            seg(1290 * MHZ, 1294 * MHZ, 20 * MHZ, Down, R2_23CM_20),
        ],
        // 12 and 20 MHz pairs: no single one for the band.
        default_offset: None,
    },
];

/// Region 3: no 1.25 m or 33 cm allocation (RR Art. 5), and the IARU R3
/// interim plan lists no repeater pairs, so no standard offsets.
const REGION_3: &[Band] = &[
    Band {
        name: "2 m",
        low_hz: 144 * MHZ,
        high_hz: 148 * MHZ,
        source: RR_2M,
        segments: &[],
        default_offset: None,
    },
    Band {
        name: "70 cm",
        low_hz: 420 * MHZ,
        high_hz: 450 * MHZ,
        source: RR_70CM_R23,
        segments: &[],
        default_offset: None,
    },
    Band {
        name: "23 cm",
        low_hz: 1240 * MHZ,
        high_hz: 1300 * MHZ,
        source: RR_23CM,
        segments: &[],
        default_offset: None,
    },
];

impl Region {
    /// The region's name, e.g. `ITU Region 2`.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Itu1 => "ITU Region 1",
            Self::Itu2 => "ITU Region 2",
            Self::Itu3 => "ITU Region 3",
        }
    }

    /// The amateur bands of the region FerroSpot knows, lowest first.
    #[must_use]
    pub const fn bands(self) -> &'static [Band] {
        match self {
            Self::Itu1 => REGION_1,
            Self::Itu2 => REGION_2,
            Self::Itu3 => REGION_3,
        }
    }

    /// The band holding `hz`, if any.
    #[must_use]
    pub fn band_at(self, hz: u64) -> Option<&'static Band> {
        self.bands().iter().find(|b| b.contains(hz))
    }
}

/// A transmit frequency's standard receive frequency.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StandardPair {
    pub rx_hz: u64,
    pub offset_hz: u64,
    pub direction: Direction,
    pub band: &'static Band,
    pub source: &'static str,
}

/// Why a transmit frequency has no standard receive frequency.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoStandard {
    /// The frequency is in none of the region's amateur bands.
    OutsideBands,
    /// The band plan gives no single offset there.
    NoOffset(&'static Band),
    /// The offset takes the receive frequency out of the band either way.
    NoFit(&'static Band, u64),
}

/// The standard receive frequency for transmitting on `tx_hz` in `region`:
/// the offset of the segment holding `tx_hz` (or the band's default), in the
/// segment's direction, or the other one if that leaves the band.
pub fn standard_rx(region: Region, tx_hz: u64) -> Result<StandardPair, NoStandard> {
    let band = region.band_at(tx_hz).ok_or(NoStandard::OutsideBands)?;
    let segment = band.segments.iter().find(|s| s.contains(tx_hz));
    let (offset_hz, direction, source) = if let Some(s) = segment {
        (s.offset_hz, Some(s.direction), s.source)
    } else {
        let d = band.default_offset.ok_or(NoStandard::NoOffset(band))?;
        (d.offset_hz, d.direction, d.source)
    };
    let first = direction.unwrap_or(Up);
    [first, first.opposite()]
        .into_iter()
        .find_map(|direction| {
            let rx_hz = direction.apply(tx_hz, offset_hz)?;
            band.contains(rx_hz).then_some(StandardPair {
                rx_hz,
                offset_hz,
                direction,
                band,
                source,
            })
        })
        .ok_or(NoStandard::NoFit(band, offset_hz))
}

/// Every region's bands, as `GET /api/v1/config/band-plan` serves them to
/// the Radio page (#172), which pairs the frequencies from them as
/// [`standard_rx`] does: `{"itu1": {"name": "ITU Region 1", "bands": [...]},
/// ...}`, frequencies in hertz, directions `up`/`down` (`null`: local
/// option). The web's copy of [`standard_rx`] is checked against this one
/// through the fixtures in `web/src/fixtures/` (see the tests).
#[must_use]
pub fn plan_json() -> serde_json::Value {
    let mut out = serde_json::Map::new();
    for region in [Region::Itu1, Region::Itu2, Region::Itu3] {
        out.insert(
            region.key().to_owned(),
            serde_json::json!({ "name": region.name(), "bands": region.bands() }),
        );
    }
    serde_json::Value::Object(out)
}

impl Region {
    /// The region as the config writes it: `itu1`, `itu2` or `itu3`.
    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::Itu1 => "itu1",
            Self::Itu2 => "itu2",
            Self::Itu3 => "itu3",
        }
    }
}

/// `hz` in megahertz with at least three decimals, e.g. `438.650 MHz` or
/// `145.7875 MHz`.
#[must_use]
pub fn mhz(hz: u64) -> String {
    let whole = hz / MHZ;
    let frac = format!("{:06}", hz % MHZ);
    let frac = frac.trim_end_matches('0');
    let frac = format!("{frac:0<3}");
    format!("{whole}.{frac} MHz")
}

/// An offset in the units radios show: `600 kHz`, `1.6 MHz`, `5 MHz`.
#[must_use]
pub fn offset_text(hz: u64) -> String {
    if hz < MHZ {
        format!("{} kHz", hz / KHZ)
    } else {
        let text = mhz(hz);
        let number = text.trim_end_matches(" MHz").trim_end_matches('0');
        format!("{} MHz", number.trim_end_matches('.'))
    }
}

/// The region's bands as text, e.g. `2 m (144-148 MHz), 70 cm (420-450 MHz)
/// or 23 cm (1240-1300 MHz)`.
#[must_use]
pub fn bands_text(region: Region) -> String {
    let bands = region.bands();
    let mut text = String::new();
    for (i, band) in bands.iter().enumerate() {
        if i + 1 == bands.len() {
            text.push_str(" or ");
        } else if i > 0 {
            text.push_str(", ");
        }
        text.push_str(&band_text(band));
    }
    text
}

/// One band as text, e.g. `70 cm (420-450 MHz)`.
#[must_use]
pub fn band_text(band: &Band) -> String {
    format!(
        "{} ({}-{} MHz)",
        band.name,
        band.low_hz / MHZ,
        band.high_hz / MHZ
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Region; 3] = [Region::Itu1, Region::Itu2, Region::Itu3];

    fn rx(region: Region, tx: u64) -> Result<(u64, Direction), NoStandard> {
        standard_rx(region, tx).map(|p| (p.rx_hz, p.direction))
    }

    /// The tables are consistent: bands are in order and don't overlap,
    /// segments lie in their band in order, and every segment's input (both
    /// ends) lies in the band too.
    #[test]
    fn tables_are_consistent() {
        for region in ALL {
            let bands = region.bands();
            for pair in bands.windows(2) {
                assert!(pair[0].high_hz < pair[1].low_hz, "{region:?}");
            }
            for band in bands {
                assert!(band.low_hz < band.high_hz);
                assert_ne!(band.source, "");
                for pair in band.segments.windows(2) {
                    assert!(pair[0].tx_high_hz < pair[1].tx_low_hz, "{}", band.name);
                }
                for s in band.segments {
                    assert!(s.tx_low_hz <= s.tx_high_hz);
                    assert_ne!(s.source, "");
                    for tx in [s.tx_low_hz, s.tx_high_hz] {
                        assert!(band.contains(tx), "{} {tx}", band.name);
                        let input = s.direction.apply(tx, s.offset_hz).unwrap();
                        assert!(band.contains(input), "{} {tx}", band.name);
                        assert_eq!(rx(region, tx), Ok((input, s.direction)));
                    }
                }
            }
        }
    }

    #[test]
    fn allocations_per_region() {
        let names = |r: Region| r.bands().iter().map(band_text).collect::<Vec<_>>();
        assert_eq!(
            names(Region::Itu1),
            [
                "2 m (144-146 MHz)",
                "70 cm (430-440 MHz)",
                "23 cm (1240-1300 MHz)"
            ]
        );
        assert_eq!(
            names(Region::Itu2),
            [
                "2 m (144-148 MHz)",
                "1.25 m (220-225 MHz)",
                "70 cm (420-450 MHz)",
                "33 cm (902-928 MHz)",
                "23 cm (1240-1300 MHz)"
            ]
        );
        assert_eq!(
            names(Region::Itu3),
            [
                "2 m (144-148 MHz)",
                "70 cm (420-450 MHz)",
                "23 cm (1240-1300 MHz)"
            ]
        );
        assert_eq!(
            bands_text(Region::Itu1),
            "2 m (144-146 MHz), 70 cm (430-440 MHz) or 23 cm (1240-1300 MHz)"
        );
        assert_eq!(Region::Itu3.name(), "ITU Region 3");
        for r in ALL {
            assert_eq!(serde_json::to_value(r).unwrap(), r.key());
        }
    }

    #[test]
    fn band_edges_are_inclusive() {
        let r = Region::Itu2;
        assert_eq!(r.band_at(144 * MHZ).map(|b| b.name), Some("2 m"));
        assert_eq!(r.band_at(148 * MHZ).map(|b| b.name), Some("2 m"));
        assert_eq!(r.band_at(144 * MHZ - 1), None);
        assert_eq!(r.band_at(148 * MHZ + 1), None);
        assert_eq!(Region::Itu1.band_at(147 * MHZ), None);
        assert_eq!(Region::Itu1.band_at(445 * MHZ), None);
        assert_eq!(
            Region::Itu2.band_at(223 * MHZ).map(|b| b.name),
            Some("1.25 m")
        );
        assert_eq!(Region::Itu1.band_at(223 * MHZ), None);
        assert_eq!(Region::Itu3.band_at(915 * MHZ), None);
    }

    /// The test rigs: the Pi 5's duplex hat transmits below its receive
    /// frequency (433.650 / 438.650 MHz) in Region 2.
    #[test]
    fn region_2_70cm_puts_rx_5_mhz_above_unless_that_leaves_the_band() {
        let r = Region::Itu2;
        assert_eq!(rx(r, 433_650 * KHZ), Ok((438_650 * KHZ, Up)));
        assert_eq!(rx(r, 442 * MHZ), Ok((447 * MHZ, Up)));
        assert_eq!(rx(r, 445 * MHZ), Ok((450 * MHZ, Up)));
        // Flipped at the top edge.
        assert_eq!(rx(r, 445 * MHZ + 1), Ok((440 * MHZ + 1, Down)));
        assert_eq!(rx(r, 449 * MHZ), Ok((444 * MHZ, Down)));
        let p = standard_rx(r, 438_750 * KHZ).unwrap();
        assert_eq!(
            (p.offset_hz, p.band.name, p.source),
            (5 * MHZ, "70 cm", ARRL_70CM)
        );
    }

    #[test]
    fn region_2_other_bands() {
        let r = Region::Itu2;
        // 2 m: Region 2 segments, the United States' 147.0 MHz pairs, the
        // default, and a flip at the bottom edge.
        assert_eq!(rx(r, 146_940 * KHZ), Ok((146_340 * KHZ, Down)));
        assert_eq!(rx(r, 145_350 * KHZ), Ok((144_750 * KHZ, Down)));
        assert_eq!(rx(r, 147_210 * KHZ), Ok((147_810 * KHZ, Up)));
        assert_eq!(rx(r, 147_990 * KHZ), Ok((147_390 * KHZ, Down)));
        assert_eq!(rx(r, 145_050 * KHZ), Ok((144_450 * KHZ, Down)));
        assert_eq!(rx(r, 144_300 * KHZ), Ok((144_900 * KHZ, Up)));
        // 1.25 m.
        assert_eq!(rx(r, 224_500 * KHZ), Ok((222_900 * KHZ, Down)));
        assert_eq!(rx(r, 221 * MHZ), Ok((222_600 * KHZ, Up)));
        // 33 cm: 25 MHz fits only near the edges of a 26 MHz band.
        assert_eq!(rx(r, 927_500 * KHZ), Ok((902_500 * KHZ, Down)));
        assert_eq!(rx(r, 902_500 * KHZ), Ok((927_500 * KHZ, Up)));
        assert_eq!(
            standard_rx(r, 915 * MHZ).map(|p| p.rx_hz),
            Err(NoStandard::NoFit(r.band_at(915 * MHZ).unwrap(), 25 * MHZ))
        );
        // 23 cm: two pairings, no default.
        assert_eq!(rx(r, 1285 * MHZ), Ok((1273 * MHZ, Down)));
        assert_eq!(rx(r, 1292 * MHZ), Ok((1272 * MHZ, Down)));
        assert!(matches!(
            rx(r, 1296 * MHZ),
            Err(NoStandard::NoOffset(b)) if b.name == "23 cm"
        ));
        assert_eq!(rx(r, 160 * MHZ), Err(NoStandard::OutsideBands));
    }

    #[test]
    fn region_1() {
        let r = Region::Itu1;
        assert_eq!(rx(r, 145_600 * KHZ), Ok((145 * MHZ, Down)));
        // The 2 m default, flipped at the bottom edge.
        assert_eq!(rx(r, 145_500 * KHZ), Ok((144_900 * KHZ, Down)));
        assert_eq!(rx(r, 144_300 * KHZ), Ok((144_900 * KHZ, Up)));
        assert_eq!(rx(r, 438_650 * KHZ), Ok((431_050 * KHZ, Down)));
        // F/PA/ON: transmit below receive.
        assert_eq!(rx(r, 430_100 * KHZ), Ok((431_700 * KHZ, Up)));
        assert!(matches!(rx(r, 434_700 * KHZ), Err(NoStandard::NoOffset(_))));
        assert!(matches!(rx(r, 433_650 * KHZ), Err(NoStandard::NoOffset(_))));
        assert_eq!(rx(r, 1_297_100 * KHZ), Ok((1_291_100 * KHZ, Down)));
        assert_eq!(rx(r, 1_242_100 * KHZ), Ok((1_270_100 * KHZ, Up)));
        assert_eq!(rx(r, 1_258_500 * KHZ), Ok((1_293_500 * KHZ, Up)));
        assert_eq!(rx(r, 147 * MHZ), Err(NoStandard::OutsideBands));
        assert_eq!(rx(r, 224 * MHZ), Err(NoStandard::OutsideBands));
    }

    #[test]
    fn region_3_has_no_standard_offsets() {
        let r = Region::Itu3;
        for tx in [145 * MHZ, 438_800 * KHZ, 1297 * MHZ] {
            assert!(matches!(rx(r, tx), Err(NoStandard::NoOffset(_))), "{tx}");
        }
        assert_eq!(rx(r, 224 * MHZ), Err(NoStandard::OutsideBands));
        assert_eq!(rx(r, 915 * MHZ), Err(NoStandard::OutsideBands));
    }

    /// Writes `web/src/fixtures/<name>` with `UPDATE_GOLDEN=1`, else checks it.
    fn golden(name: &str, value: &serde_json::Value) {
        let mut text = serde_json::to_string_pretty(value).unwrap();
        text.push('\n');
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../web/src/fixtures")
            .join(name);
        if std::env::var_os("UPDATE_GOLDEN").is_some() {
            std::fs::write(&path, &text).unwrap(); // coverage: ignore runs only with UPDATE_GOLDEN=1
        }
        let want = std::fs::read_to_string(&path).unwrap();
        assert_eq!(text, want, "regenerate with UPDATE_GOLDEN=1 cargo test");
    }

    /// The plan as the server sends it (the demo answers with this file).
    #[test]
    fn plan_matches_the_web_fixture() {
        let plan = plan_json();
        assert_eq!(plan["itu2"]["bands"][2]["name"], "70 cm");
        assert_eq!(
            plan["itu2"]["bands"][2]["default_offset"]["direction"],
            serde_json::Value::Null
        );
        assert_eq!(plan["itu1"]["bands"][0]["segments"][0]["direction"], "down");
        golden("band-plan.json", &plan);
    }

    /// [`standard_rx`] at every band, segment and allocation edge, one
    /// step either side of it and a few frequencies between, so the web's
    /// copy (`settings/radio/bandPlan.ts`) is checked against this one.
    #[test]
    fn standard_pairs_match_the_web_fixture() {
        let mut cases = Vec::new();
        for region in ALL {
            let mut points = vec![100 * MHZ, 160 * MHZ, 2_000 * MHZ];
            for band in region.bands() {
                let mid = band.low_hz.midpoint(band.high_hz);
                points.extend([band.low_hz, band.high_hz, mid, mid + 12_500]);
                for s in band.segments {
                    points.extend([
                        s.tx_low_hz,
                        s.tx_high_hz,
                        s.tx_low_hz.midpoint(s.tx_high_hz),
                    ]);
                }
            }
            let mut edges: Vec<u64> = points.clone();
            for p in &points {
                edges.extend([p - 1, p + 1, p - 12_500, p + 12_500]);
            }
            edges.sort_unstable();
            edges.dedup();
            for tx in edges {
                let result = match standard_rx(region, tx) {
                    Ok(p) => {
                        serde_json::json!({ "rx_hz": p.rx_hz, "direction": p.direction, "offset_hz": p.offset_hz, "band": p.band.name })
                    }
                    Err(NoStandard::OutsideBands) => serde_json::json!({ "error": "outside" }),
                    Err(NoStandard::NoOffset(b)) => {
                        serde_json::json!({ "error": "no_offset", "band": b.name })
                    }
                    Err(NoStandard::NoFit(b, o)) => {
                        serde_json::json!({ "error": "no_fit", "band": b.name, "offset_hz": o })
                    }
                };
                cases.push(serde_json::json!([region.key(), tx, result]));
            }
        }
        assert!(cases.len() > 300, "{}", cases.len());
        golden("band-plan-cases.json", &serde_json::Value::Array(cases));
    }

    #[test]
    fn directions_and_text() {
        // `seg` builds the tables at compile time; once at run time too.
        let s = seg(1, 2, 3, Up, "x");
        assert_eq!((s.tx_low_hz, s.tx_high_hz, s.offset_hz), (1, 2, 3));
        assert!(s.contains(2) && !s.contains(3));
        assert_eq!(Up.opposite(), Down);
        assert_eq!(Down.opposite(), Up);
        assert_eq!(Down.apply(1, 2), None);
        assert_eq!(Up.apply(u64::MAX, 1), None);
        assert_eq!((Up.sign(), Down.sign()), ('+', '-'));
        assert_eq!(mhz(438_650_000), "438.650 MHz");
        assert_eq!(mhz(145_787_500), "145.7875 MHz");
        assert_eq!(mhz(144_000_000), "144.000 MHz");
        assert_eq!(mhz(1_297_000_001), "1297.000001 MHz");
        assert_eq!(offset_text(600 * KHZ), "600 kHz");
        assert_eq!(offset_text(1_600 * KHZ), "1.6 MHz");
        assert_eq!(offset_text(5 * MHZ), "5 MHz");
        assert_eq!(offset_text(7_600 * KHZ), "7.6 MHz");
        let one = Band {
            name: "x",
            low_hz: MHZ,
            high_hz: 2 * MHZ,
            source: "",
            segments: &[],
            default_offset: None,
        };
        assert_eq!(band_text(&one), "x (1-2 MHz)");
    }
}
