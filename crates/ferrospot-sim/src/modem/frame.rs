//! MMDVM serial frames: `0xE0`, a length that counts the whole frame, a
//! type, then the payload. Frames longer than 255 bytes use a length byte of
//! zero followed by a second byte holding the length minus 255.

/// First byte of every frame.
pub const START: u8 = 0xE0;

/// Longest frame the extended length can describe.
pub const MAX_FRAME: usize = 255 + 255;

/// Longest payload (an extended frame has four header bytes).
pub const MAX_PAYLOAD: usize = MAX_FRAME - 4;

/// One frame, without its start and length bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub kind: u8,
    pub payload: Vec<u8>,
}

/// The payload doesn't fit in a frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("frame payload is {0} bytes, the protocol allows {MAX_PAYLOAD}")]
pub struct TooLong(pub usize);

impl Frame {
    pub fn new(kind: u8, payload: impl Into<Vec<u8>>) -> Self {
        Self {
            kind,
            payload: payload.into(),
        }
    }

    /// The frame as sent on the wire.
    pub fn encode(&self) -> Result<Vec<u8>, TooLong> {
        let len = self.payload.len();
        let mut out = Vec::with_capacity(len.min(MAX_PAYLOAD) + 4);
        if let Ok(total) = u8::try_from(len + 3) {
            out.extend([START, total, self.kind]);
        } else {
            let extra = u8::try_from(len + 4 - 255).map_err(|_| TooLong(len))?;
            out.extend([START, 0, extra, self.kind]);
        }
        out.extend(&self.payload);
        Ok(out)
    }

    /// Read exactly one frame as sent on the wire, such as a recorded one.
    pub fn from_wire(bytes: &[u8]) -> Result<Self, String> {
        let (header, total) = match *bytes {
            [START, 0, extra, ..] => (4, usize::from(extra) + 255),
            [START, n, ..] => (3, usize::from(n)),
            _ => return Err("frame must start with 0xE0 and a length".to_owned()),
        };
        if total < header || bytes.len() != total {
            return Err(format!(
                "frame length says {total} bytes, the frame has {}",
                bytes.len()
            ));
        }
        Ok(Self::new(bytes[header - 1], &bytes[header..]))
    }
}

/// Splits a byte stream into frames. Bytes that can't start a frame are
/// skipped, so the decoder recovers after line noise.
#[derive(Debug, Default)]
pub struct Decoder {
    buf: Vec<u8>,
}

impl Decoder {
    pub fn push(&mut self, bytes: &[u8]) {
        self.buf.extend(bytes);
    }

    /// Forget a partly received frame.
    pub fn reset(&mut self) {
        self.buf.clear();
    }

    /// The next complete frame, if there is one. Call until it returns
    /// `None` after each [`push`](Self::push), so the buffer never holds
    /// more than one partial frame.
    pub fn next_frame(&mut self) -> Option<Frame> {
        loop {
            let start = self
                .buf
                .iter()
                .position(|&b| b == START)
                .unwrap_or(self.buf.len());
            self.buf.drain(..start);

            let (header, total) = match *self.buf.get(1)? {
                0 => (4, usize::from(*self.buf.get(2)?) + 255),
                n => (3, usize::from(n)),
            };
            if total < header {
                // Not a possible length: that 0xE0 wasn't a frame start.
                self.buf.drain(..1);
                continue;
            }
            if self.buf.len() < total {
                return None;
            }
            let frame = Frame::new(self.buf[header - 1], &self.buf[header..total]);
            self.buf.drain(..total);
            return Some(frame);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode(bytes: &[u8]) -> Vec<Frame> {
        let mut d = Decoder::default();
        d.push(bytes);
        std::iter::from_fn(|| d.next_frame()).collect()
    }

    #[test]
    fn encodes_a_get_version_request() {
        let frame = Frame::new(0x00, []);
        assert_eq!(frame.encode().unwrap(), [0xE0, 3, 0x00]);
    }

    #[test]
    fn round_trips_every_payload_length() {
        for len in 0..=MAX_PAYLOAD {
            let frame = Frame::new(0x65, vec![0xE0; len]);
            let wire = frame.encode().unwrap();
            assert_eq!(wire[1] == 0, wire.len() > 255, "length {len}");
            assert_eq!(Frame::from_wire(&wire).as_ref(), Ok(&frame), "length {len}");
            assert_eq!(decode(&wire), [frame], "length {len}");
        }
    }

    #[test]
    fn rejects_a_payload_that_does_not_fit() {
        let len = MAX_PAYLOAD + 1;
        assert_eq!(Frame::new(0, vec![0; len]).encode(), Err(TooLong(len)));
    }

    #[test]
    fn reassembles_frames_split_at_any_byte() {
        let frames = [Frame::new(0x01, []), Frame::new(0x65, vec![7; 300])];
        let mut d = Decoder::default();
        let mut seen = Vec::new();
        for byte in frames.iter().flat_map(|f| f.encode().unwrap()) {
            d.push(&[byte]);
            seen.extend(d.next_frame());
        }
        assert_eq!(seen, frames);
    }

    #[test]
    fn skips_noise_and_impossible_lengths() {
        // Noise, then two 0xE0 bytes whose "lengths" (1 and 2) are too short.
        let noisy = [0x55, 0xAA, 0xE0, 1, 0xE0, 2, 0xE0, 3, 0x01];
        assert_eq!(decode(&noisy), [Frame::new(0x01, [])]);
    }

    #[test]
    fn from_wire_takes_one_whole_frame_only() {
        for bad in [
            &[][..],
            &[START],
            &[0x55, 3, 0],
            &[START, 2, 0],
            &[START, 0, 0],
            &[START, 4, 0x70],
            &[START, 3, 0, 0],
        ] {
            assert!(Frame::from_wire(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn noise_is_not_kept() {
        let mut d = Decoder::default();
        d.push(&[0x55; 4096]);
        assert_eq!(d.next_frame(), None);
        assert_eq!(d.buf.len(), 0);
    }

    #[test]
    fn reset_drops_a_partial_frame() {
        let mut d = Decoder::default();
        d.push(&[START, 200, 0x18]);
        assert_eq!(d.next_frame(), None);
        d.reset();
        d.push(&[START, 3, 0x01]);
        assert_eq!(d.next_frame(), Some(Frame::new(0x01, [])));
    }

    /// Every possible pair of length bytes: the length arithmetic must never
    /// overflow or slice out of range (tests build with overflow checks).
    #[test]
    fn any_length_bytes_decode_or_wait() {
        for first in 0..=u8::MAX {
            for second in 0..=u8::MAX {
                let mut d = Decoder::default();
                d.push(&[START, first, second]);
                d.push(&[0; MAX_FRAME]);
                while let Some(frame) = d.next_frame() {
                    assert!(frame.payload.len() <= MAX_PAYLOAD);
                }
            }
        }
    }
}
