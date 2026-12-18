//! DNS-01 records through RFC 2136 dynamic updates signed with TSIG
//! (RFC 8945). Small on purpose: one TXT record added or removed per
//! message, over TCP to the zone's primary server, and the reply's TSIG is
//! checked before success is believed.

use std::time::Duration;

use ferrospot_config::model::TsigAlgorithm;
use ring::hmac;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;

use super::Problem;

const TYPE_SOA: u16 = 6;
const TYPE_TXT: u16 = 16;
const TYPE_TSIG: u16 = 250;
const CLASS_IN: u16 = 1;
const CLASS_NONE: u16 = 254;
const CLASS_ANY: u16 = 255;
const OPCODE_UPDATE: u16 = 5;
/// Allowed clock difference between us and the server (RFC 8945 suggests 300 s).
const FUDGE: u16 = 300;
const TIMEOUT: Duration = Duration::from_secs(10);
/// TXT TTL: short, the record only lives for the validation.
const TTL: u32 = 60;

/// Where and how to send updates. The secret is the decoded TSIG key.
#[derive(Clone)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub zone: String,
    pub key_name: String,
    pub algorithm: TsigAlgorithm,
    pub secret: Vec<u8>,
}

impl std::fmt::Debug for Server {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Server")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("zone", &self.zone)
            .field("key_name", &self.key_name)
            .field("algorithm", &self.algorithm)
            .field("secret", &"<redacted>")
            .finish()
    }
}

/// Add or remove one TXT record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    Add,
    Remove,
}

impl Server {
    /// Add or remove the TXT record `name` = `value`.
    pub async fn update(&self, change: Change, name: &str, value: &str) -> Result<(), Problem> {
        let text = value.as_bytes();
        let len = u8::try_from(text.len()).map_err(|_| bad_name("record value"))?;
        let mut rdata = vec![len];
        rdata.extend_from_slice(text);
        self.update_rr(change, name, TYPE_TXT, &rdata).await
    }

    /// Point `name` at an IPv4 address (tests set up Pebble's DNS with it).
    #[cfg(test)]
    pub async fn add_a_for_tests(&self, name: &str, ip: [u8; 4]) -> Result<(), Problem> {
        self.update_rr(Change::Add, name, 1, &ip).await
    }

    async fn update_rr(
        &self,
        change: Change,
        name: &str,
        rtype: u16,
        rdata: &[u8],
    ) -> Result<(), Problem> {
        let now = super::now();
        let id = random_id();
        let (msg, mac) = self.message(id, change, name, rtype, rdata, now)?;
        let reply = tokio::time::timeout(TIMEOUT, self.exchange(&msg))
            .await
            .map_err(|_| {
                tracing::warn!(host = %self.host, port = self.port, "no DNS answer in 10 s");
                unreachable_problem(&self.host, self.port)
            })?
            .map_err(|e| {
                tracing::warn!(host = %self.host, port = self.port, error = %e, "DNS exchange failed");
                unreachable_problem(&self.host, self.port)
            })?;
        self.check_reply(&reply, id, &mac)
    }

    async fn exchange(&self, msg: &[u8]) -> std::io::Result<Vec<u8>> {
        let mut tcp = TcpStream::connect((self.host.as_str(), self.port)).await?;
        let len = u16::try_from(msg.len()).map_err(std::io::Error::other)?;
        let mut framed = len.to_be_bytes().to_vec();
        framed.extend_from_slice(msg);
        tcp.write_all(&framed).await?;
        let reply_len = tcp.read_u16().await?;
        let mut reply = vec![0; usize::from(reply_len)];
        tcp.read_exact(&mut reply).await?;
        Ok(reply)
    }

    /// The signed UPDATE message and its MAC (needed to check the reply).
    fn message(
        &self,
        id: u16,
        change: Change,
        name: &str,
        rtype: u16,
        rdata: &[u8],
        time_signed: i64,
    ) -> Result<(Vec<u8>, Vec<u8>), Problem> {
        let mut m = Vec::with_capacity(512);
        m.extend_from_slice(&id.to_be_bytes());
        m.extend_from_slice(&(OPCODE_UPDATE << 11).to_be_bytes());
        // ZOCOUNT, PRCOUNT, UPCOUNT, ADCOUNT (TSIG is added after signing).
        for count in [1u16, 0, 1, 0] {
            m.extend_from_slice(&count.to_be_bytes());
        }
        push_name(&mut m, &self.zone).ok_or_else(|| bad_name("zone"))?;
        m.extend_from_slice(&TYPE_SOA.to_be_bytes());
        m.extend_from_slice(&CLASS_IN.to_be_bytes());

        push_name(&mut m, name).ok_or_else(|| bad_name("record name"))?;
        m.extend_from_slice(&rtype.to_be_bytes());
        let (class, ttl) = match change {
            Change::Add => (CLASS_IN, TTL),
            Change::Remove => (CLASS_NONE, 0),
        };
        m.extend_from_slice(&class.to_be_bytes());
        m.extend_from_slice(&ttl.to_be_bytes());
        let rdlen = u16::try_from(rdata.len()).map_err(|_| bad_name("record value"))?;
        m.extend_from_slice(&rdlen.to_be_bytes());
        m.extend_from_slice(rdata);

        let mac = self
            .sign(&[], &m, time_signed, 0)
            .ok_or_else(|| bad_name("TSIG key name"))?;
        let mut signed = m;
        self.push_tsig(&mut signed, id, time_signed, &mac)
            .ok_or_else(|| bad_name("TSIG key name"))?; // coverage: ignore sign() above already rejected a bad key name
        signed[10..12].copy_from_slice(&1u16.to_be_bytes());
        Ok((signed, mac))
    }

    fn key(&self) -> hmac::Key {
        let alg = match self.algorithm {
            TsigAlgorithm::HmacSha256 => hmac::HMAC_SHA256,
            TsigAlgorithm::HmacSha512 => hmac::HMAC_SHA512,
        };
        hmac::Key::new(alg, &self.secret)
    }

    fn algorithm_name(&self) -> &'static str {
        match self.algorithm {
            TsigAlgorithm::HmacSha256 => "hmac-sha256",
            TsigAlgorithm::HmacSha512 => "hmac-sha512",
        }
    }

    /// What the MAC covers: (request MAC, for replies) + message + TSIG
    /// variables.
    fn tsig_data(
        &self,
        request_mac: &[u8],
        msg: &[u8],
        time_signed: i64,
        error: u16,
    ) -> Option<Vec<u8>> {
        let mut data = Vec::with_capacity(msg.len() + 128);
        if !request_mac.is_empty() {
            data.extend_from_slice(&u16::try_from(request_mac.len()).ok()?.to_be_bytes());
            data.extend_from_slice(request_mac);
        }
        data.extend_from_slice(msg);
        push_name(&mut data, &self.key_name.to_ascii_lowercase())?;
        data.extend_from_slice(&CLASS_ANY.to_be_bytes());
        data.extend_from_slice(&0u32.to_be_bytes());
        push_name(&mut data, self.algorithm_name())?;
        data.extend_from_slice(&time48(time_signed));
        data.extend_from_slice(&FUDGE.to_be_bytes());
        data.extend_from_slice(&error.to_be_bytes());
        data.extend_from_slice(&0u16.to_be_bytes());
        Some(data)
    }

    fn sign(
        &self,
        request_mac: &[u8],
        msg: &[u8],
        time_signed: i64,
        error: u16,
    ) -> Option<Vec<u8>> {
        let data = self.tsig_data(request_mac, msg, time_signed, error)?;
        Some(hmac::sign(&self.key(), &data).as_ref().to_vec())
    }

    fn push_tsig(&self, m: &mut Vec<u8>, id: u16, time_signed: i64, mac: &[u8]) -> Option<()> {
        push_name(m, &self.key_name.to_ascii_lowercase())?;
        m.extend_from_slice(&TYPE_TSIG.to_be_bytes());
        m.extend_from_slice(&CLASS_ANY.to_be_bytes());
        m.extend_from_slice(&0u32.to_be_bytes());
        let mut rdata = Vec::with_capacity(64 + mac.len());
        push_name(&mut rdata, self.algorithm_name())?;
        rdata.extend_from_slice(&time48(time_signed));
        rdata.extend_from_slice(&FUDGE.to_be_bytes());
        rdata.extend_from_slice(&u16::try_from(mac.len()).ok()?.to_be_bytes());
        rdata.extend_from_slice(mac);
        rdata.extend_from_slice(&id.to_be_bytes());
        rdata.extend_from_slice(&0u16.to_be_bytes());
        rdata.extend_from_slice(&0u16.to_be_bytes());
        m.extend_from_slice(&u16::try_from(rdata.len()).ok()?.to_be_bytes());
        m.extend_from_slice(&rdata);
        Some(())
    }

    /// Accept the reply only if it answers our message, says NOERROR and
    /// carries a valid TSIG from the same key.
    fn check_reply(&self, reply: &[u8], id: u16, request_mac: &[u8]) -> Result<(), Problem> {
        // The same words as "can't reach": the server address comes from the
        // settings API (no login yet, #10), so the status must not tell an
        // open port from a closed one.
        let garbled = || {
            tracing::warn!(host = %self.host, port = self.port, "unreadable DNS reply");
            unreachable_problem(&self.host, self.port)
        };
        let parsed = parse_reply(reply).ok_or_else(garbled)?;
        if parsed.id != id || !parsed.is_update_response {
            return Err(garbled());
        }
        let tsig_error = parsed.tsig.as_ref().map_or(0, |t| t.error);
        if parsed.rcode != 0 || tsig_error != 0 {
            return Err(rcode_problem(
                &self.host,
                &self.zone,
                parsed.rcode,
                tsig_error,
            ));
        }
        let tsig = parsed.tsig.ok_or_else(|| {
            Problem::new(
                "The DNS server's reply isn't signed, so FerroSpot can't trust it.",
                "Check that the server is configured with this TSIG key.",
            )
        })?;
        let mut unsigned = reply[..parsed.tsig_start].to_vec();
        let adcount = u16::from_be_bytes([unsigned[10], unsigned[11]]).saturating_sub(1);
        unsigned[10..12].copy_from_slice(&adcount.to_be_bytes());
        let data = self
            .tsig_data(request_mac, &unsigned, tsig.time_signed, tsig.error)
            .ok_or_else(garbled)?;
        if hmac::verify(&self.key(), &data, &tsig.mac).is_err() {
            return Err(Problem::new(
                "The DNS server's reply has a wrong signature.",
                "Check that the TSIG secret and algorithm match the server's key.",
            ));
        }
        Ok(())
    }
}

fn bad_name(what: &str) -> Problem {
    Problem::new(
        format!("The {what} isn't a valid DNS name."),
        "Check the DNS settings for the dns-01 challenge.",
    )
}

fn unreachable_problem(host: &str, port: u16) -> Problem {
    Problem::new(
        format!("FerroSpot gets no usable answer from the DNS server {host} on port {port}."),
        "Check that the server and port in the DNS settings are the zone's primary DNS \
         server and that the hotspot can reach it over TCP. The log has the details.",
    )
}

fn rcode_problem(host: &str, zone: &str, rcode: u16, tsig_error: u16) -> Problem {
    match (rcode, tsig_error) {
        (_, 16..=18) | (9, _) => Problem::new(
            format!(
                "The DNS server {host} refused the TSIG key ({}).",
                match tsig_error {
                    16 => "bad signature",
                    17 => "unknown key",
                    18 => "clock difference",
                    _ => "not authorised",
                }
            ),
            "Check the TSIG key name, algorithm and secret. With \"clock difference\", \
             check the time on the hotspot and the DNS server.",
        ),
        (5, _) => Problem::new(
            format!("The DNS server {host} refused the update for {zone}."),
            "Allow updates to _acme-challenge records in this zone for the TSIG key in the \
             DNS server's configuration.",
        ),
        (10, _) => Problem::new(
            format!("The DNS server {host} isn't authoritative for {zone}."),
            "Check the zone name, and send updates to the zone's primary server.",
        ),
        _ => Problem::new(
            format!("The DNS server {host} rejected the update (response code {rcode})."),
            "Check the DNS server's log for the reason.",
        ),
    }
}

/// The fields of a reply this client needs.
#[derive(Debug, Default, PartialEq, Eq)]
struct Reply {
    id: u16,
    is_update_response: bool,
    rcode: u16,
    /// Byte offset where the TSIG record starts (the end if there is none).
    tsig_start: usize,
    tsig: Option<Tsig>,
}

#[derive(Debug, PartialEq, Eq)]
struct Tsig {
    time_signed: i64,
    mac: Vec<u8>,
    error: u16,
}

fn parse_reply(b: &[u8]) -> Option<Reply> {
    let u16_at = |i: usize| Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]));
    let flags = u16_at(2)?;
    let mut reply = Reply {
        id: u16_at(0)?,
        is_update_response: flags & 0x8000 != 0 && (flags >> 11) & 0xF == OPCODE_UPDATE,
        rcode: flags & 0xF,
        tsig_start: b.len(),
        tsig: None,
    };
    let counts = [u16_at(4)?, u16_at(6)?, u16_at(8)?, u16_at(10)?];
    let mut pos = 12;
    for _ in 0..counts[0] {
        pos = skip_name(b, pos)? + 4;
    }
    let records = usize::from(counts[1]) + usize::from(counts[2]) + usize::from(counts[3]);
    for _ in 0..records {
        let start = pos;
        pos = skip_name(b, pos)?;
        let rtype = u16_at(pos)?;
        let rdlen = usize::from(u16_at(pos + 8)?);
        let rdata = pos + 10;
        pos = rdata + rdlen;
        if pos > b.len() {
            return None;
        }
        if rtype == TYPE_TSIG {
            reply.tsig_start = start;
            let alg_end = skip_name(b, rdata)?;
            let time = b.get(alg_end..alg_end + 6)?;
            let time_signed = time.iter().fold(0i64, |acc, x| (acc << 8) | i64::from(*x));
            let mac_len = usize::from(u16_at(alg_end + 8)?);
            let mac = b.get(alg_end + 10..alg_end + 10 + mac_len)?.to_vec();
            let error = u16_at(alg_end + 10 + mac_len + 2)?;
            reply.tsig = Some(Tsig {
                time_signed,
                mac,
                error,
            });
        }
    }
    Some(reply)
}

/// Position after a (possibly compressed) name.
fn skip_name(b: &[u8], mut pos: usize) -> Option<usize> {
    loop {
        let len = *b.get(pos)?;
        match len {
            0 => return Some(pos + 1),
            l if l & 0xC0 == 0xC0 => return Some(pos + 2),
            l => pos += 1 + usize::from(l),
        }
    }
}

/// Append `name` in wire format (lowercase not forced: names compare
/// case-insensitively). `None` if a label is empty or too long.
fn push_name(m: &mut Vec<u8>, name: &str) -> Option<()> {
    let name = name.strip_suffix('.').unwrap_or(name);
    if name.len() > 253 {
        return None;
    }
    for label in name.split('.') {
        let len = u8::try_from(label.len())
            .ok()
            .filter(|l| (1..=63).contains(l))?;
        m.push(len);
        m.extend_from_slice(label.as_bytes());
    }
    m.push(0);
    Some(())
}

fn time48(t: i64) -> [u8; 6] {
    let b = t.to_be_bytes();
    [b[2], b[3], b[4], b[5], b[6], b[7]]
}

fn random_id() -> u16 {
    let mut b = [0u8; 2];
    let _ = ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut b);
    u16::from_be_bytes(b)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use tokio::net::TcpListener;

    type Respond = Box<dyn Fn(&[u8], &[u8]) -> Vec<u8> + Send>;

    pub(crate) fn server(port: u16, secret: &[u8], algorithm: TsigAlgorithm) -> Server {
        Server {
            host: "127.0.0.1".into(),
            port,
            zone: "example.test".into(),
            key_name: "FerroSpot-Test".into(),
            algorithm,
            secret: secret.to_vec(),
        }
    }

    /// A one-shot DNS "server": checks the request's TSIG with `verifier`
    /// and answers with `respond(request, request MAC)`.
    async fn fake_server(
        respond: impl Fn(&[u8], &[u8]) -> Vec<u8> + Send + 'static,
        verifier: Server,
    ) -> (u16, tokio::task::JoinHandle<Vec<u8>>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let len = s.read_u16().await.unwrap();
            let mut req = vec![0; usize::from(len)];
            s.read_exact(&mut req).await.unwrap();
            let parsed = parse_reply(&req).unwrap();
            let tsig = parsed.tsig.unwrap();
            let mut unsigned = req[..parsed.tsig_start].to_vec();
            unsigned[10..12].copy_from_slice(&0u16.to_be_bytes());
            let mac = verifier.sign(&[], &unsigned, tsig.time_signed, 0).unwrap();
            assert_eq!(mac, tsig.mac, "request signature");
            let out = respond(&req, &tsig.mac);
            s.write_all(&u16::try_from(out.len()).unwrap().to_be_bytes())
                .await
                .unwrap();
            s.write_all(&out).await.unwrap();
            req
        });
        (port, task)
    }

    /// A signed reply with `rcode`, as a real server would send.
    fn signed_reply(key: &Server, req: &[u8], request_mac: &[u8], rcode: u16) -> Vec<u8> {
        let parsed = parse_reply(req).unwrap();
        let mut m = req[..parsed.tsig_start].to_vec();
        let flags = 0x8000 | (OPCODE_UPDATE << 11) | rcode;
        m[2..4].copy_from_slice(&flags.to_be_bytes());
        // Echo only the zone section.
        m[8..12].copy_from_slice(&[0, 0, 0, 0]);
        let zone_end = skip_name(&m, 12).unwrap() + 4;
        m.truncate(zone_end);
        let id = u16::from_be_bytes([m[0], m[1]]);
        let t = super::super::now();
        let mac = key.sign(request_mac, &m, t, 0).unwrap();
        key.push_tsig(&mut m, id, t, &mac).unwrap();
        m[10..12].copy_from_slice(&1u16.to_be_bytes());
        m
    }

    #[tokio::test]
    async fn add_and_remove_are_signed_and_replies_verified() {
        for alg in [TsigAlgorithm::HmacSha256, TsigAlgorithm::HmacSha512] {
            let key = server(0, b"0123456789abcdef0123456789abcdef", alg);
            for change in [Change::Add, Change::Remove] {
                let k = key.clone();
                let (port, task) =
                    fake_server(move |req, mac| signed_reply(&k, req, mac, 0), key.clone()).await;
                let mut s = key.clone();
                s.port = port;
                s.update(
                    change,
                    "_acme-challenge.hotspot.example.test",
                    "token-value",
                )
                .await
                .unwrap();
                let req = task.await.unwrap();
                let class = if change == Change::Add {
                    CLASS_IN
                } else {
                    CLASS_NONE
                };
                let needle = [&TYPE_TXT.to_be_bytes()[..], &class.to_be_bytes()[..]].concat();
                assert!(req.windows(4).any(|w| w == needle.as_slice()));
            }
        }
    }

    #[tokio::test]
    async fn refusals_are_explained() {
        let key = server(0, b"0123456789abcdef", TsigAlgorithm::HmacSha256);
        for (rcode, want) in [
            (5, "refused the update"),
            (9, "refused the TSIG key"),
            (10, "isn't authoritative"),
            (2, "response code 2"),
        ] {
            let k = key.clone();
            let (port, _task) = fake_server(
                move |req, mac| signed_reply(&k, req, mac, rcode),
                key.clone(),
            )
            .await;
            let mut s = key.clone();
            s.port = port;
            let e = s
                .update(Change::Add, "_acme-challenge.example.test", "v")
                .await;
            assert!(e.unwrap_err().message.contains(want), "{rcode}");
        }
    }

    #[tokio::test]
    async fn forged_unsigned_or_mismatched_replies_are_rejected() {
        let key = server(0, b"0123456789abcdef", TsigAlgorithm::HmacSha256);
        let other = server(0, b"another-secret-entirely", TsigAlgorithm::HmacSha256);
        let cases: Vec<(Respond, &str)> = vec![
            (
                Box::new(move |req, mac| signed_reply(&other, req, mac, 0)),
                "wrong signature",
            ),
            (
                Box::new({
                    let k = key.clone();
                    move |req, mac| {
                        let mut r = signed_reply(&k, req, mac, 0);
                        let start = parse_reply(&r).unwrap().tsig_start;
                        r.truncate(start);
                        r[10..12].copy_from_slice(&0u16.to_be_bytes());
                        r
                    }
                }),
                "isn't signed",
            ),
            (
                Box::new({
                    let k = key.clone();
                    move |req, mac| {
                        let mut r = signed_reply(&k, req, mac, 0);
                        r[0] ^= 0xFF;
                        r
                    }
                }),
                "no usable answer",
            ),
            (Box::new(|_, _| vec![1, 2, 3]), "no usable answer"),
        ];
        for (respond, want) in cases {
            let (port, _task) = fake_server(respond, key.clone()).await;
            let mut s = key.clone();
            s.port = port;
            let e = s
                .update(Change::Add, "_acme-challenge.example.test", "v")
                .await;
            assert!(e.unwrap_err().message.contains(want), "{want}");
        }
    }

    #[tokio::test]
    async fn tsig_errors_and_unreachable_servers_are_explained() {
        for (error, want) in [(16, "bad signature"), (17, "unknown key"), (18, "clock")] {
            let p = rcode_problem("ns1", "example.test", 9, error);
            assert!(p.message.contains(want), "{error}");
        }
        assert!(
            rcode_problem("ns1", "z", 0, 0)
                .message
                .contains("response code 0")
        );
        let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = closed.local_addr().unwrap().port();
        drop(closed);
        let s = server(port, b"k", TsigAlgorithm::HmacSha256);
        let e = s
            .update(Change::Add, "x.example.test", "v")
            .await
            .unwrap_err();
        assert!(e.message.contains("no usable answer"), "{e:?}");
        let closed_problem = e;
        // A server that accepts and never answers.
        let silent = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut s = s.clone();
        s.port = silent.local_addr().unwrap().port();
        // The accepted connection stays open in the task's output.
        let keep = tokio::spawn(async move { silent.accept().await.unwrap() });
        let e = s
            .update(Change::Add, "x.example.test", "v")
            .await
            .unwrap_err();
        // Closed, silent and garbled look the same from outside the log.
        assert_eq!(e, unreachable_problem(&s.host, s.port));
        assert_eq!(e.next_step, closed_problem.next_step);
        keep.abort();
    }

    #[test]
    fn names_and_values_are_checked() {
        let s = server(53, b"k", TsigAlgorithm::HmacSha256);
        let msg = |s: &Server, name: &str| s.message(1, Change::Add, name, TYPE_TXT, b"\x01v", 0);
        assert!(msg(&s, &"a".repeat(64)).is_err());
        assert!(msg(&s, "a..b").is_err());
        assert!(msg(&s, "ok.test").is_ok());
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let e = rt
            .block_on(s.update(Change::Add, "ok.test", &"v".repeat(256)))
            .unwrap_err();
        assert!(e.message.contains("record value"));
        let mut bad_zone = s.clone();
        bad_zone.zone = format!("{}.test", "a".repeat(250));
        assert!(msg(&bad_zone, "ok.test").is_err());
        let mut bad_key = s.clone();
        bad_key.key_name = "a..b".into();
        assert!(msg(&bad_key, "ok.test").is_err());
        assert!(!format!("{s:?}").contains("\"k\""));
        assert!(format!("{s:?}").contains("<redacted>"));
    }

    #[test]
    fn replies_are_parsed_defensively() {
        assert_eq!(parse_reply(&[]), None);
        // Header claims a record that isn't there.
        let mut b = vec![0u8; 12];
        b[11] = 1;
        assert_eq!(parse_reply(&b), None);
        // rdlength beyond the end.
        let mut b = vec![0u8; 12];
        b[11] = 1;
        b.extend_from_slice(&[0, 0, 16, 0, 1, 0, 0, 0, 0, 0, 200]);
        assert_eq!(parse_reply(&b), None);
        // Compressed names are skipped.
        assert_eq!(skip_name(&[0xC0, 0x0C], 0), Some(2));
        assert_eq!(time48(0x0102_0304_0506), [1, 2, 3, 4, 5, 6]);
    }
}
