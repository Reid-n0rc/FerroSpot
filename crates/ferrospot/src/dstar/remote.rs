//! `DStarGateway`'s remote-control protocol (decision 79), the client side:
//! UDP on loopback, one datagram per request, 3-letter tags, integers little
//! endian (the gateway swaps only on big-endian hosts), callsigns padded to
//! 8 bytes. Checked against the pinned gateway (`Common/RemoteProtocolHandler.cpp`)
//! and a running build:
//!
//! - `LIN` → `RND` + u32 random; `SHA` + SHA-256(random LE ‖ password) →
//!   `ACK`, or `NAK` + a NUL-ended reason.
//! - `GRP` + repeater → `RPT` + repeater + i32 reconnect + startup reflector,
//!   then per link: callsign, i32 protocol (0 `DExtra`, 1 `DPlus`, 2 DCS),
//!   i32 linked, i32 direction (1 outgoing), i32 dongle.
//! - `LNK` + repeater + i32 reconnect + reflector → `ACK`; `UNL` + repeater
//!   + i32 protocol + reflector → `ACK`. `LOG` logs out (no answer).
//!
//! Only one client may be logged in at a time, so each operation logs in,
//! does its one request and logs out.

use std::net::{SocketAddr, UdpSocket};
use std::time::Duration;

use serde::Serialize;

/// Answer timeout of each request.
const TIMEOUT: Duration = Duration::from_secs(2);
/// Callsign field width.
const CALL: usize = 8;

/// One link of the repeater, as the gateway reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Link {
    /// Reflector and module, e.g. `XRF757 C`.
    pub reflector: String,
    /// `dextra`, `dplus`, `dcs` (or `ccs`).
    pub protocol: &'static str,
    /// The reflector answered; `false` while still linking.
    pub linked: bool,
    /// The hotspot started it (a link from a radio or the UI).
    pub outgoing: bool,
}

/// The repeater's state.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Status {
    pub links: Vec<Link>,
}

/// A failed operation, in words for the log and the API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// No answer (the gateway isn't running) or a socket error.
    NoAnswer(String),
    /// The gateway refused (`NAK`), with its reason.
    Refused(String),
    /// An answer this client can't read.
    Garbled,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoAnswer(why) => write!(f, "no answer from DStarGateway ({why})"),
            Self::Refused(why) => write!(f, "DStarGateway refused: {why}"),
            Self::Garbled => f.write_str("DStarGateway sent an answer FerroSpot can't read"),
        }
    }
}

/// A client for the gateway at `addr` (loopback) with `password`.
pub struct Remote {
    pub addr: SocketAddr,
    pub password: String,
}

impl std::fmt::Debug for Remote {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Remote")
            .field("addr", &self.addr)
            .field("password", &"<redacted>")
            .finish()
    }
}

/// `s` padded or cut to the 8-byte callsign field.
fn field(s: &str) -> [u8; CALL] {
    let mut out = [b' '; CALL];
    for (o, b) in out.iter_mut().zip(s.bytes()) {
        *o = b;
    }
    out
}

#[allow(clippy::needless_pass_by_value)] // the shape `map_err` takes
fn no(e: std::io::Error) -> Error {
    Error::NoAnswer(e.kind().to_string())
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).trim().to_owned()
}

fn i32_at(b: &[u8], at: usize) -> Option<i32> {
    Some(i32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

/// SHA-256 of the gateway's random bytes and the password, as it checks.
fn hash(random: &[u8], password: &str) -> ring::digest::Digest {
    let mut ctx = ring::digest::Context::new(&ring::digest::SHA256);
    ctx.update(random);
    ctx.update(password.as_bytes());
    ctx.finish()
}

/// Read a `RPT` answer.
fn parse_status(b: &[u8]) -> Option<Status> {
    let rest = b.strip_prefix(b"RPT")?;
    // Repeater, reconnect, startup reflector.
    let mut links = rest.get(CALL + 4 + CALL..)?;
    let mut out = Status::default();
    while !links.is_empty() {
        let reflector = text(links.get(..CALL)?);
        let protocol = match i32_at(links, CALL)? {
            0 => "dextra",
            1 => "dplus",
            2 => "dcs",
            _ => "ccs",
        };
        out.links.push(Link {
            reflector,
            protocol,
            linked: i32_at(links, CALL + 4)? != 0,
            outgoing: i32_at(links, CALL + 8)? != 0,
        });
        links = links.get(CALL + 16..)?;
    }
    Some(out)
}

impl Remote {
    fn socket(&self) -> Result<UdpSocket, Error> {
        let sock = UdpSocket::bind(("127.0.0.1", 0)).map_err(no)?;
        sock.set_read_timeout(Some(TIMEOUT)).map_err(no)?;
        sock.connect(self.addr).map_err(no)?;
        Ok(sock)
    }

    fn ask(sock: &UdpSocket, request: &[u8]) -> Result<Vec<u8>, Error> {
        sock.send(request).map_err(no)?;
        let mut buf = [0_u8; 2000];
        let n = sock.recv(&mut buf).map_err(no)?;
        let answer = buf[..n].to_vec();
        if let Some(reason) = answer.strip_prefix(b"NAK") {
            let reason = reason.split(|b| *b == 0).next().unwrap_or_default();
            return Err(Error::Refused(text(reason)));
        }
        Ok(answer)
    }

    /// Log in, send `request`, log out; the answer to `request`.
    fn session(&self, request: &[u8]) -> Result<Vec<u8>, Error> {
        let sock = self.socket()?;
        let rnd = Self::ask(&sock, b"LIN")?;
        let random = rnd
            .strip_prefix(b"RND")
            .and_then(|r| r.get(..4))
            .ok_or(Error::Garbled)?;
        let mut sha = b"SHA".to_vec();
        sha.extend_from_slice(hash(random, &self.password).as_ref());
        // `ACK`, or `NAK` (an error from `ask`).
        Self::ask(&sock, &sha)?;
        let answer = Self::ask(&sock, request);
        // Best effort: the gateway also ends a session at the next login.
        let _ = sock.send(b"LOG");
        answer
    }

    /// The links of `repeater` (`N0CALL B`).
    pub fn status(&self, repeater: &str) -> Result<Status, Error> {
        let mut req = b"GRP".to_vec();
        req.extend_from_slice(&field(repeater));
        parse_status(&self.session(&req)?).ok_or(Error::Garbled)
    }

    /// Link `repeater` to `reflector` (`XRF757 C`), never reconnecting by
    /// itself afterwards (the config's `reconnect` still applies to the
    /// startup reflector).
    pub fn link(&self, repeater: &str, reflector: &str) -> Result<(), Error> {
        let mut req = b"LNK".to_vec();
        req.extend_from_slice(&field(repeater));
        req.extend_from_slice(&0_i32.to_le_bytes());
        req.extend_from_slice(&field(reflector));
        self.expect_ack(&req)
    }

    /// Unlink `repeater` from the reflector on `protocol` (0 `DExtra`,
    /// 1 `DPlus`, 2 DCS).
    pub fn unlink(&self, repeater: &str, protocol: i32, reflector: &str) -> Result<(), Error> {
        let mut req = b"UNL".to_vec();
        req.extend_from_slice(&field(repeater));
        req.extend_from_slice(&protocol.to_le_bytes());
        req.extend_from_slice(&field(reflector));
        self.expect_ack(&req)
    }

    fn expect_ack(&self, req: &[u8]) -> Result<(), Error> {
        if self.session(req)? == b"ACK" {
            Ok(())
        } else {
            Err(Error::Garbled)
        }
    }
}

/// The protocol number `UNL` takes for a link's protocol name.
#[must_use]
pub fn protocol_number(name: &str) -> i32 {
    match name {
        "dplus" => 1,
        "dcs" => 2,
        _ => 0,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// A fake gateway: answers like the real one, records the requests
    /// after login. `link` is the link record it reports.
    pub(crate) struct Fake {
        pub addr: SocketAddr,
        pub seen: Arc<Mutex<Vec<Vec<u8>>>>,
    }

    pub(crate) fn link_record(reflector: &str, protocol: i32, linked: i32) -> Vec<u8> {
        let mut b = field(reflector).to_vec();
        for v in [protocol, linked, 1, 0] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        b
    }

    impl Fake {
        /// `refuse`: the request tags it answers with a `NAK`.
        pub(crate) fn start(
            password: &'static str,
            links: Vec<u8>,
            refuse: &'static [&'static [u8]],
        ) -> Self {
            let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
            let addr = sock.local_addr().unwrap();
            let seen = Arc::new(Mutex::new(Vec::new()));
            let log = Arc::clone(&seen);
            std::thread::spawn(move || {
                let random = 0x1234_5678_u32.to_le_bytes();
                let mut buf = [0_u8; 2000];
                while let Ok((n, from)) = sock.recv_from(&mut buf) {
                    let req = &buf[..n];
                    let answer: Vec<u8> = match &req[..3] {
                        b"LIN" => [&b"RND"[..], &random].concat(),
                        b"SHA" => {
                            if req[3..] == *hash(&random, password).as_ref() {
                                b"ACK".to_vec()
                            } else {
                                b"NAKInvalid password\0".to_vec()
                            }
                        }
                        b"LOG" => continue,
                        tag => {
                            log.lock().unwrap().push(req.to_vec());
                            if refuse.contains(&tag) {
                                b"NAKInvalid repeater callsign\0".to_vec()
                            } else if tag == b"GRP" {
                                let mut a = b"RPT".to_vec();
                                a.extend_from_slice(&req[3..11]);
                                a.extend_from_slice(&0_i32.to_le_bytes());
                                a.extend_from_slice(b"        ");
                                a.extend_from_slice(&links);
                                a
                            } else if tag == b"BAD" {
                                b"RPT".to_vec()
                            } else {
                                b"ACK".to_vec()
                            }
                        }
                    };
                    let _ = sock.send_to(&answer, from);
                }
            });
            Self { addr, seen }
        }

        pub(crate) fn remote(&self, password: &str) -> Remote {
            Remote {
                addr: self.addr,
                password: password.into(),
            }
        }
    }

    #[test]
    fn logs_in_reads_links_links_and_unlinks() {
        let links = [link_record("XRF757 C", 0, 1), link_record("DCS001 C", 2, 0)].concat();
        let fake = Fake::start("pw", links, &[]);
        let r = fake.remote("pw");
        assert_eq!(
            r.status("N0CALL B").unwrap().links,
            [
                Link {
                    reflector: "XRF757 C".into(),
                    protocol: "dextra",
                    linked: true,
                    outgoing: true
                },
                Link {
                    reflector: "DCS001 C".into(),
                    protocol: "dcs",
                    linked: false,
                    outgoing: true
                },
            ]
        );
        r.link("N0CALL B", "XRF757 C").unwrap();
        r.unlink("N0CALL B", 2, "DCS001 C").unwrap();
        let seen = fake.seen.lock().unwrap().clone();
        assert_eq!(seen[0], b"GRPN0CALL B");
        assert_eq!(
            seen[1],
            [&b"LNKN0CALL B"[..], &[0; 4], b"XRF757 C"].concat()
        );
        assert_eq!(
            seen[2],
            [&b"UNLN0CALL B"[..], &[2, 0, 0, 0], b"DCS001 C"].concat()
        );
        assert!(!format!("{r:?}").contains("pw\""));
    }

    #[test]
    fn a_wrong_password_or_a_refusal_is_an_error() {
        let fake = Fake::start("pw", Vec::new(), &[]);
        assert_eq!(
            fake.remote("nope").status("N0CALL B"),
            Err(Error::Refused("Invalid password".into()))
        );
        let refusing = Fake::start("pw", Vec::new(), &[b"LNK"]);
        let e = refusing
            .remote("pw")
            .link("N0CALL B", "XRF757 C")
            .unwrap_err();
        assert_eq!(
            e.to_string(),
            "DStarGateway refused: Invalid repeater callsign"
        );
        // No links: an empty list.
        assert_eq!(
            fake.remote("pw").status("N0CALL B").unwrap(),
            Status::default()
        );
    }

    #[test]
    fn no_gateway_and_garbled_answers_are_errors() {
        // A port nobody answers on.
        let idle = UdpSocket::bind("127.0.0.1:0").unwrap();
        let r = Remote {
            addr: idle.local_addr().unwrap(),
            password: "pw".into(),
        };
        let e = r.status("N0CALL B").unwrap_err();
        assert!(matches!(e, Error::NoAnswer(_)), "{e:?}");
        assert!(e.to_string().starts_with("no answer from DStarGateway"));
        assert_eq!(
            Error::Garbled.to_string(),
            "DStarGateway sent an answer FerroSpot can't read"
        );
        assert_eq!(parse_status(b"RPT"), None);
        assert_eq!(parse_status(b"XYZ"), None);
        // A link record cut short.
        let mut cut = b"RPT".to_vec();
        cut.extend_from_slice(&[b' '; 20]);
        cut.extend_from_slice(&link_record("XRF757 C", 9, 1)[..10]);
        assert_eq!(parse_status(&cut), None);
        let mut ccs = b"RPT".to_vec();
        ccs.extend_from_slice(&[b' '; 20]);
        ccs.extend_from_slice(&link_record("CCS7", 3, 1));
        assert_eq!(parse_status(&ccs).unwrap().links[0].protocol, "ccs");
        let mut dplus = b"RPT".to_vec();
        dplus.extend_from_slice(&[b' '; 20]);
        dplus.extend_from_slice(&link_record("REF001 C", 1, 1));
        assert_eq!(parse_status(&dplus).unwrap().links[0].protocol, "dplus");
        // A session answer other than ACK.
        let fake = Fake::start("pw", Vec::new(), &[]);
        assert_eq!(fake.remote("pw").expect_ack(b"BAD"), Err(Error::Garbled));
        assert_eq!(
            (
                protocol_number("dextra"),
                protocol_number("dplus"),
                protocol_number("dcs")
            ),
            (0, 1, 2)
        );
    }
}
