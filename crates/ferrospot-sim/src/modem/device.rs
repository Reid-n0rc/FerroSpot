//! The modem itself: takes a frame from the host and returns the replies.
//! Time is passed in, so tests don't have to wait.

use std::time::Duration;

use super::frame::Frame;

/// Frame types, as used by the pinned MMDVM-Host (`upstream/MMDVMHost`).
pub mod kind {
    pub const GET_VERSION: u8 = 0x00;
    pub const GET_STATUS: u8 = 0x01;
    pub const SET_CONFIG: u8 = 0x02;
    pub const SET_MODE: u8 = 0x03;
    pub const SET_FREQ: u8 = 0x04;
    pub const SEND_CWID: u8 = 0x0A;
    /// Per-mode RX and TX offsets, sent to firmware whose description says
    /// ` ModeOffsets`.
    pub const SET_OFFSETS: u8 = 0x0E;
    /// Light settings, sent to firmware whose description says ` Lights`.
    pub const SET_LIGHTS: u8 = 0x0F;
    pub const DSTAR_HEADER: u8 = 0x10;
    pub const DSTAR_DATA: u8 = 0x11;
    pub const DSTAR_EOT: u8 = 0x13;
    pub const DMR_ALOHA: u8 = 0x17;
    pub const DMR_DATA1: u8 = 0x18;
    pub const DMR_DATA2: u8 = 0x1A;
    pub const DMR_SHORTLC: u8 = 0x1C;
    pub const DMR_START: u8 = 0x1D;
    pub const DMR_ABORT: u8 = 0x1E;
    pub const YSF_DATA: u8 = 0x20;
    pub const P25_HDR: u8 = 0x30;
    pub const P25_LDU: u8 = 0x31;
    pub const NXDN_DATA: u8 = 0x40;
    pub const POCSAG_DATA: u8 = 0x50;
    pub const FM_PARAMS1: u8 = 0x60;
    pub const FM_PARAMS4: u8 = 0x63;
    pub const FM_DATA: u8 = 0x65;
    pub const ACK: u8 = 0x70;
    pub const NAK: u8 = 0x7F;
    pub const SERIAL_DATA: u8 = 0x80;
    pub const TRANSPARENT: u8 = 0x90;
    pub const QSO_INFO: u8 = 0x91;
}

/// Why a command was refused. MMDVM-Host logs the number and nothing else.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum Refusal {
    UnknownCommand = 1,
    BadLength = 4,
    NoSpace = 5,
    /// Asked for with [`Fault`].
    Simulated = 99,
}

/// Version of the serial protocol the modem speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, clap::ValueEnum)]
pub enum Protocol {
    /// `MMDVM_HS` hats and older MMDVM firmware.
    #[default]
    #[value(name = "1")]
    V1,
    /// Current MMDVM firmware.
    #[value(name = "2")]
    V2,
}

impl Protocol {
    /// Payload length of `SET_CONFIG`.
    const fn config_len(self) -> usize {
        match self {
            Self::V1 => 23,
            Self::V2 => 37,
        }
    }
}

/// A modem problem to reproduce.
#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
pub enum Fault {
    /// Never answer (MMDVM-Host reports `no_version`).
    NoAnswer,
    /// Claim a protocol version MMDVM-Host doesn't know (`protocol`).
    UnknownProtocol,
    /// Refuse `SET_CONFIG` (`config`).
    RefuseConfig,
    /// Refuse `SET_FREQ` (`freq`).
    RefuseFreq,
}

/// A period without answers, counted from the start of the program.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Outage {
    pub from: Duration,
    /// `None` = it never comes back.
    pub length: Option<Duration>,
}

impl Outage {
    fn covers(&self, now: Duration) -> bool {
        now.checked_sub(self.from)
            .is_some_and(|since| self.length.is_none_or(|length| since < length))
    }
}

/// How the modem presents itself and what goes wrong.
#[derive(Debug, Clone, Default)]
pub struct Settings {
    pub protocol: Protocol,
    /// Firmware description in the version reply.
    pub description: String,
    pub fault: Option<Fault>,
    pub outage: Option<Outage>,
}

/// A transmit buffer. The host may only send while the status reply shows
/// space; queued frames go "on air" at the mode's frame rate.
#[derive(Debug)]
struct TxBuffer {
    capacity: u8,
    /// Time one frame takes on air.
    frame_time: Duration,
    queued: u8,
    /// When the frame now on air ends.
    frame_ends: Duration,
}

impl TxBuffer {
    const fn new(capacity: u8, frame_ms: u64) -> Self {
        Self {
            capacity,
            frame_time: Duration::from_millis(frame_ms),
            queued: 0,
            frame_ends: Duration::ZERO,
        }
    }

    fn advance(&mut self, now: Duration) {
        while self.queued > 0 && self.frame_ends <= now {
            self.queued -= 1;
            self.frame_ends += self.frame_time;
        }
    }

    /// Queue something that takes `frames` frame times. False if it doesn't fit.
    fn push(&mut self, frames: u8, now: Duration) -> bool {
        self.advance(now);
        if frames > self.space() {
            return false;
        }
        if self.queued == 0 {
            self.frame_ends = now + self.frame_time;
        }
        self.queued += frames;
        true
    }

    const fn space(&self) -> u8 {
        self.capacity - self.queued
    }
}

/// Transmit buffers, one per mode (DMR has one per slot).
#[derive(Debug)]
struct TxBuffers {
    dstar: TxBuffer,
    dmr1: TxBuffer,
    dmr2: TxBuffer,
    ysf: TxBuffer,
    p25: TxBuffer,
    nxdn: TxBuffer,
    pocsag: TxBuffer,
    fm: TxBuffer,
}

impl TxBuffers {
    const fn new() -> Self {
        Self {
            dstar: TxBuffer::new(50, 20),
            dmr1: TxBuffer::new(20, 60),
            dmr2: TxBuffer::new(20, 60),
            ysf: TxBuffer::new(10, 100),
            p25: TxBuffer::new(10, 180),
            nxdn: TxBuffer::new(10, 80),
            // One batch: 544 bits at 1200 bit/s.
            pocsag: TxBuffer::new(10, 453),
            fm: TxBuffer::new(10, 20),
        }
    }

    const fn all(&mut self) -> [&mut TxBuffer; 8] {
        [
            &mut self.dstar,
            &mut self.dmr1,
            &mut self.dmr2,
            &mut self.ysf,
            &mut self.p25,
            &mut self.nxdn,
            &mut self.pocsag,
            &mut self.fm,
        ]
    }

    /// The buffer a data frame goes to, and how many frame times it takes.
    const fn for_kind(&mut self, frame_kind: u8) -> Option<(&mut TxBuffer, u8)> {
        Some(match frame_kind {
            // MMDVM-Host counts a D-Star header as four frames.
            kind::DSTAR_HEADER => (&mut self.dstar, 4),
            kind::DSTAR_DATA | kind::DSTAR_EOT => (&mut self.dstar, 1),
            kind::DMR_DATA1 => (&mut self.dmr1, 1),
            kind::DMR_DATA2 => (&mut self.dmr2, 1),
            kind::YSF_DATA => (&mut self.ysf, 1),
            kind::P25_HDR | kind::P25_LDU => (&mut self.p25, 1),
            kind::NXDN_DATA => (&mut self.nxdn, 1),
            kind::POCSAG_DATA => (&mut self.pocsag, 1),
            kind::FM_DATA => (&mut self.fm, 1),
            _ => return None,
        })
    }
}

/// A simulated MMDVM modem.
#[derive(Debug)]
pub struct Device {
    settings: Settings,
    tx: TxBuffers,
    /// Modes enabled by `SET_CONFIG` (its mode byte).
    modes: u8,
    mode: u8,
    /// Transmitter held on by `DMR_START` (duplex DMR).
    dmr_started: bool,
    /// A frame was refused for lack of space since the last status reply.
    overflowed: bool,
}

impl Device {
    #[must_use]
    pub const fn new(settings: Settings) -> Self {
        Self {
            settings,
            tx: TxBuffers::new(),
            modes: 0,
            mode: 0,
            dmr_started: false,
            overflowed: false,
        }
    }

    /// Handle one frame from the host. `now` is the time since the modem
    /// started and must not go backwards.
    pub fn handle(&mut self, frame: &Frame, now: Duration) -> Option<Frame> {
        let fault = self.settings.fault;
        if fault == Some(Fault::NoAnswer) || self.settings.outage.is_some_and(|o| o.covers(now)) {
            return None;
        }
        let payload = frame.payload.as_slice();
        match frame.kind {
            kind::GET_VERSION => Some(self.version()),
            kind::GET_STATUS => Some(self.status(now)),
            kind::SET_FREQ => Some(answer(frame.kind, self.set_freq(payload))),
            kind::SET_CONFIG => Some(answer(frame.kind, self.set_config(payload))),
            kind::SET_MODE => Some(answer(frame.kind, self.set_mode(payload))),
            kind::SET_OFFSETS => Some(answer(frame.kind, set_offsets(payload))),
            kind::SET_LIGHTS => Some(answer(frame.kind, set_lights(payload))),
            kind::FM_PARAMS1..=kind::FM_PARAMS4 => Some(answer(frame.kind, Ok(()))),
            kind::DMR_START => {
                self.dmr_started = payload.first() == Some(&1);
                None
            }
            kind::DMR_ABORT => {
                match payload.first() {
                    Some(1) => self.tx.dmr1.queued = 0,
                    Some(2) => self.tx.dmr2.queued = 0,
                    _ => {}
                }
                None
            }
            // Sent without waiting for an answer, and nothing to simulate.
            kind::SEND_CWID
            | kind::DMR_ALOHA
            | kind::DMR_SHORTLC
            | kind::SERIAL_DATA
            | kind::TRANSPARENT
            | kind::QSO_INFO => None,
            other => {
                let Some((buffer, frames)) = self.tx.for_kind(other) else {
                    tracing::warn!(kind = format!("{other:#04x}"), "unknown command");
                    return Some(answer(other, Err(Refusal::UnknownCommand)));
                };
                if buffer.push(frames, now) {
                    return None;
                }
                tracing::warn!(kind = format!("{other:#04x}"), "transmit buffer full");
                self.overflowed = true;
                Some(answer(other, Err(Refusal::NoSpace)))
            }
        }
    }

    fn version(&self) -> Frame {
        let mut p = Vec::new();
        match self.settings.protocol {
            _ if self.settings.fault == Some(Fault::UnknownProtocol) => p.push(0xFF),
            Protocol::V1 => p.push(1),
            Protocol::V2 => {
                // Version, modes it can do (D-Star, DMR, YSF, P25, NXDN and
                // FM; POCSAG), CPU type 2 (ST-Micro), and a 16-byte chip ID
                // of which that CPU uses 12.
                p.extend([2, 0x5F, 0x01, 2]);
                p.extend(*b"FERROSPOTSIM\0\0\0\0");
            }
        }
        p.extend(self.settings.description.bytes());
        Frame::new(kind::GET_VERSION, p)
    }

    fn status(&mut self, now: Duration) -> Frame {
        for buffer in self.tx.all() {
            buffer.advance(now);
        }
        let sending = self.dmr_started || self.tx.all().iter().any(|b| b.queued > 0);
        let flags = u8::from(sending) | u8::from(std::mem::take(&mut self.overflowed)) << 3;
        let tx = &self.tx;
        let payload = match self.settings.protocol {
            Protocol::V1 => vec![
                self.modes,
                self.mode,
                flags,
                tx.dstar.space(),
                tx.dmr1.space(),
                tx.dmr2.space(),
                tx.ysf.space(),
                tx.p25.space(),
                tx.nxdn.space(),
                tx.pocsag.space(),
            ],
            Protocol::V2 => vec![
                self.mode,
                flags,
                0,
                tx.dstar.space(),
                tx.dmr1.space(),
                tx.dmr2.space(),
                tx.ysf.space(),
                tx.p25.space(),
                tx.nxdn.space(),
                0,
                tx.fm.space(),
                tx.pocsag.space(),
            ],
        };
        Frame::new(kind::GET_STATUS, payload)
    }

    fn set_freq(&self, payload: &[u8]) -> Result<(), Refusal> {
        // A reserved byte, then the RX and TX frequency in hertz. The RF
        // level and POCSAG frequency after them are optional.
        let [_, r0, r1, r2, r3, t0, t1, t2, t3, ..] = *payload else {
            return Err(Refusal::BadLength);
        };
        if self.settings.fault == Some(Fault::RefuseFreq) {
            return Err(Refusal::Simulated);
        }
        let rx_hz = u32::from_le_bytes([r0, r1, r2, r3]);
        let tx_hz = u32::from_le_bytes([t0, t1, t2, t3]);
        tracing::info!(rx_hz, tx_hz, "frequency set");
        Ok(())
    }

    fn set_config(&mut self, payload: &[u8]) -> Result<(), Refusal> {
        if payload.len() != self.settings.protocol.config_len() {
            return Err(Refusal::BadLength);
        }
        if self.settings.fault == Some(Fault::RefuseConfig) {
            return Err(Refusal::Simulated);
        }
        // The host configures the modem each time it opens it, so nothing
        // from an earlier session is left over.
        self.tx = TxBuffers::new();
        self.mode = 0;
        self.dmr_started = false;
        self.overflowed = false;
        self.modes = payload[1];
        tracing::info!(
            duplex = payload[0] & 0x80 == 0,
            modes = format!("{:#04x}", self.modes),
            "configured"
        );
        Ok(())
    }

    fn set_mode(&mut self, payload: &[u8]) -> Result<(), Refusal> {
        let &[mode] = payload else {
            return Err(Refusal::BadLength);
        };
        if mode != self.mode {
            tracing::info!(mode, "mode set");
        }
        self.mode = mode;
        Ok(())
    }
}

/// Entries in `SET_OFFSETS`: an RX and a TX offset each, signed 16-bit
/// little-endian. The host fills five (D-Star, DMR, YSF, P25, NXDN) and
/// sends the sixth as zero.
const OFFSET_ENTRIES: usize = 6;

/// Payload length of `SET_LIGHTS`.
const LIGHTS_LEN: usize = 9;

fn set_offsets(payload: &[u8]) -> Result<(), Refusal> {
    if payload.len() != OFFSET_ENTRIES * 4 {
        return Err(Refusal::BadLength);
    }
    let hz: Vec<[i16; 2]> = payload
        .as_chunks::<4>()
        .0
        .iter()
        .map(|&[r0, r1, t0, t1]| [i16::from_le_bytes([r0, r1]), i16::from_le_bytes([t0, t1])])
        .collect();
    tracing::info!(rx_tx_hz = ?hz, "per-mode offsets set");
    Ok(())
}

fn set_lights(payload: &[u8]) -> Result<(), Refusal> {
    if payload.len() != LIGHTS_LEN {
        return Err(Refusal::BadLength);
    }
    tracing::info!(bytes = ?payload, "lights set");
    Ok(())
}

fn answer(command: u8, result: Result<(), Refusal>) -> Frame {
    match result {
        Ok(()) => Frame::new(kind::ACK, [command]),
        Err(reason) => Frame::new(kind::NAK, [command, reason as u8]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: Duration = Duration::ZERO;

    fn device(protocol: Protocol) -> Device {
        Device::new(Settings {
            protocol,
            description: "MMDVM_HS_Hat-test".into(),
            ..Settings::default()
        })
    }

    fn faulty(fault: Fault) -> Device {
        Device::new(Settings {
            fault: Some(fault),
            ..Settings::default()
        })
    }

    fn ask(d: &mut Device, frame_kind: u8, payload: &[u8], now: Duration) -> Option<Frame> {
        d.handle(&Frame::new(frame_kind, payload), now)
    }

    fn status(d: &mut Device, now: Duration) -> Vec<u8> {
        ask(d, kind::GET_STATUS, &[], now).unwrap().payload
    }

    fn nak(command: u8, reason: Refusal) -> Frame {
        answer(command, Err(reason))
    }

    fn ack(command: u8) -> Frame {
        answer(command, Ok(()))
    }

    #[test]
    fn answers_name_the_command_they_are_for() {
        assert_eq!(ack(0x02), Frame::new(kind::ACK, [0x02]));
        assert_eq!(
            nak(0x02, Refusal::NoSpace),
            Frame::new(kind::NAK, [0x02, 5])
        );
    }

    #[test]
    fn version_replies_match_what_the_host_reads() {
        let v1 = ask(&mut device(Protocol::V1), kind::GET_VERSION, &[], T0).unwrap();
        assert_eq!(v1.payload, b"\x01MMDVM_HS_Hat-test");

        // Offsets in the whole frame: version at 3, description from 23.
        let v2 = ask(&mut device(Protocol::V2), kind::GET_VERSION, &[], T0).unwrap();
        let wire = v2.encode().unwrap();
        assert_eq!(wire[3], 2);
        assert_eq!(&wire[23..], b"MMDVM_HS_Hat-test");
    }

    #[test]
    fn config_and_frequency_need_the_right_length() {
        for (protocol, len) in [(Protocol::V1, 23), (Protocol::V2, 37)] {
            let mut d = device(protocol);
            assert_eq!(
                ask(&mut d, kind::SET_CONFIG, &vec![0; len], T0),
                Some(ack(kind::SET_CONFIG))
            );
            for bad in [0, len - 1, len + 1] {
                assert_eq!(
                    ask(&mut d, kind::SET_CONFIG, &vec![0; bad], T0),
                    Some(nak(kind::SET_CONFIG, Refusal::BadLength)),
                    "{protocol:?}, length {bad}"
                );
            }
        }
        let mut d = device(Protocol::V1);
        // 9 bytes: DV-Mega form. 14 bytes: with RF level and POCSAG.
        for len in [9, 14] {
            let reply = ask(&mut d, kind::SET_FREQ, &vec![0; len], T0);
            assert_eq!(reply, Some(ack(kind::SET_FREQ)));
        }
        assert_eq!(
            ask(&mut d, kind::SET_FREQ, &[0; 8], T0),
            Some(nak(kind::SET_FREQ, Refusal::BadLength))
        );
        assert_eq!(
            ask(&mut d, kind::SET_MODE, &[], T0),
            Some(nak(kind::SET_MODE, Refusal::BadLength))
        );
    }

    #[test]
    fn offsets_and_lights_are_acked_at_the_length_the_host_sends() {
        let mut d = device(Protocol::V1);
        // What the pinned MMDVM-Host sends: six 4-byte offset entries, and
        // nine light bytes.
        let mut offsets = [0; 24];
        offsets[..4].copy_from_slice(&[0x10, 0x27, 0xF0, 0xD8]); // +10000, -10000
        assert_eq!(
            ask(&mut d, kind::SET_OFFSETS, &offsets, T0),
            Some(ack(kind::SET_OFFSETS))
        );
        assert_eq!(
            ask(&mut d, kind::SET_LIGHTS, &[0; 9], T0),
            Some(ack(kind::SET_LIGHTS))
        );
        for (command, len) in [(kind::SET_OFFSETS, 24), (kind::SET_LIGHTS, 9)] {
            for bad in [0, len - 1, len + 1] {
                assert_eq!(
                    ask(&mut d, command, &vec![0; bad], T0),
                    Some(nak(command, Refusal::BadLength)),
                    "{command:#04x}, length {bad}"
                );
            }
        }
    }

    #[test]
    fn status_reports_mode_and_enabled_modes() {
        let mut d = device(Protocol::V1);
        let mut config = [0; 23];
        config[1] = 0x06; // DMR + YSF
        ask(&mut d, kind::SET_CONFIG, &config, T0);
        ask(&mut d, kind::SET_MODE, &[2], T0);
        let s = status(&mut d, T0);
        assert_eq!(s[..3], [0x06, 2, 0]);
        assert_eq!(s.len(), 10);

        let mut d = device(Protocol::V2);
        ask(&mut d, kind::SET_MODE, &[3], T0);
        let s = status(&mut d, T0);
        assert_eq!(s[..2], [3, 0]);
        assert_eq!(s.len(), 12);
    }

    #[test]
    fn buffers_fill_refuse_and_drain_in_real_time() {
        let mut d = device(Protocol::V1);
        for _ in 0..10 {
            assert_eq!(ask(&mut d, kind::YSF_DATA, &[0; 121], T0), None);
        }
        assert_eq!(
            ask(&mut d, kind::YSF_DATA, &[0; 121], T0),
            Some(nak(kind::YSF_DATA, Refusal::NoSpace))
        );
        let s = status(&mut d, T0);
        assert_eq!(s[2], 0x09, "transmitting, TX overflow");
        assert_eq!(s[6], 0, "no YSF space");
        assert_eq!(s[4], 20, "DMR is unaffected");

        let s = status(&mut d, Duration::from_millis(250));
        assert_eq!(s[2], 0x01, "the overflow is reported once");
        assert_eq!(s[6], 2, "two 100 ms frames sent");

        let s = status(&mut d, Duration::from_secs(3600));
        assert_eq!((s[2], s[6]), (0, 10));
        // The next frame starts now, it isn't already over.
        ask(&mut d, kind::YSF_DATA, &[0; 121], Duration::from_secs(3600));
        assert_eq!(status(&mut d, Duration::from_secs(3600))[6], 9);
    }

    #[test]
    fn dstar_header_takes_four_frames() {
        let mut d = device(Protocol::V1);
        ask(&mut d, kind::DSTAR_HEADER, &[0; 41], T0);
        assert_eq!(status(&mut d, T0)[3], 46);
    }

    #[test]
    fn dmr_start_and_abort() {
        let mut d = device(Protocol::V1);
        ask(&mut d, kind::DMR_START, &[1], T0);
        assert_eq!(status(&mut d, T0)[2], 1);
        ask(&mut d, kind::DMR_START, &[0], T0);
        assert_eq!(status(&mut d, T0)[2], 0);

        ask(&mut d, kind::DMR_DATA1, &[0; 34], T0);
        ask(&mut d, kind::DMR_DATA2, &[0; 34], T0);
        ask(&mut d, kind::DMR_ABORT, &[2], T0);
        assert_eq!(status(&mut d, T0)[4..6], [19, 20]);
    }

    #[test]
    fn configuring_again_clears_the_last_session() {
        let mut d = device(Protocol::V1);
        ask(&mut d, kind::SET_MODE, &[2], T0);
        ask(&mut d, kind::DMR_START, &[1], T0);
        ask(&mut d, kind::DMR_DATA1, &[0; 34], T0);
        ask(&mut d, kind::SET_CONFIG, &[0; 23], T0);
        assert_eq!(
            status(&mut d, T0),
            [0, 0, 0, 50, 20, 20, 10, 10, 10, 10],
            "idle, not transmitting, buffers empty"
        );
    }

    #[test]
    fn unknown_commands_are_refused_and_silent_ones_are_not_answered() {
        let mut d = device(Protocol::V1);
        assert_eq!(
            ask(&mut d, 0xEE, &[], T0),
            Some(nak(0xEE, Refusal::UnknownCommand))
        );
        for silent in [kind::SEND_CWID, kind::QSO_INFO, kind::TRANSPARENT] {
            assert_eq!(ask(&mut d, silent, b"N0CALL", T0), None);
        }
        // Empty payloads must not panic.
        for k in 0..=u8::MAX {
            let _ = ask(&mut d, k, &[], T0);
        }
    }

    #[test]
    fn faults() {
        let mut d = faulty(Fault::NoAnswer);
        assert_eq!(ask(&mut d, kind::GET_VERSION, &[], T0), None);

        let mut d = faulty(Fault::UnknownProtocol);
        let reply = ask(&mut d, kind::GET_VERSION, &[], T0).unwrap();
        assert!(reply.payload[0] > 2);

        let mut d = faulty(Fault::RefuseConfig);
        assert_eq!(
            ask(&mut d, kind::SET_FREQ, &[0; 14], T0),
            Some(ack(kind::SET_FREQ))
        );
        assert_eq!(
            ask(&mut d, kind::SET_CONFIG, &[0; 23], T0),
            Some(nak(kind::SET_CONFIG, Refusal::Simulated))
        );

        let mut d = faulty(Fault::RefuseFreq);
        assert_eq!(
            ask(&mut d, kind::SET_FREQ, &[0; 14], T0),
            Some(nak(kind::SET_FREQ, Refusal::Simulated))
        );
    }

    #[test]
    fn outage_starts_and_ends_on_time() {
        let sec = Duration::from_secs;
        let mut d = Device::new(Settings {
            outage: Some(Outage {
                from: sec(10),
                length: Some(sec(5)),
            }),
            ..Settings::default()
        });
        for (t, answers) in [(0, true), (9, true), (10, false), (14, false), (15, true)] {
            let reply = ask(&mut d, kind::GET_STATUS, &[], sec(t));
            assert_eq!(reply.is_some(), answers, "at {t} s");
        }
        let forever = Outage {
            from: sec(10),
            length: None,
        };
        assert!(forever.covers(Duration::MAX));
    }

    /// Arbitrary host input must never trip the buffer arithmetic (tests
    /// build with overflow checks, so an overflow panics here). The status
    /// reply's buffer space must stay within each buffer's capacity.
    #[test]
    fn arbitrary_frames_keep_the_buffers_consistent() {
        const KINDS: &[u8] = &[
            kind::GET_STATUS,
            kind::SET_CONFIG,
            kind::SET_MODE,
            kind::DSTAR_HEADER,
            kind::DSTAR_DATA,
            kind::DMR_DATA1,
            kind::DMR_DATA2,
            kind::DMR_START,
            kind::DMR_ABORT,
            kind::YSF_DATA,
            kind::P25_LDU,
            kind::NXDN_DATA,
            kind::POCSAG_DATA,
            kind::FM_DATA,
        ];
        // Deterministic LCG, so a failure reproduces.
        let mut state: u32 = 0x5EED;
        let mut next = move || {
            state = state.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            state.to_be_bytes()[1]
        };
        for protocol in [Protocol::V1, Protocol::V2] {
            let mut d = device(protocol);
            let mut now = T0;
            for _ in 0..20_000 {
                let frame_kind = if next() % 4 == 0 {
                    next()
                } else {
                    KINDS[usize::from(next()) % KINDS.len()]
                };
                let len = if frame_kind == kind::SET_CONFIG {
                    protocol.config_len()
                } else {
                    usize::from(next() % 12)
                };
                let payload: Vec<u8> = (0..len).map(|_| next()).collect();
                now += Duration::from_millis(u64::from(next() % 40));
                ask(&mut d, frame_kind, &payload, now);
            }
            for buffer in d.tx.all() {
                assert!(buffer.queued <= buffer.capacity);
            }
        }
    }
}
