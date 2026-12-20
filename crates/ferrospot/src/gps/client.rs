//! The connection to gpsd: connect, `?WATCH`, read lines, reconnect with
//! backoff. Lines are read with a size cap, so a server that isn't gpsd
//! can't make the hotspot buffer without bound.

use std::time::Duration;

use tokio::io::{AsyncBufRead, AsyncBufReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::net::TcpStream;
use tokio::time::{Instant, timeout};

use super::proto::{self, Message};
use super::{Conn, Problem, Source, Tracker};

/// Longest line read; gpsd's longest (a `SKY` of many satellites) is a few
/// KiB.
pub const MAX_LINE: usize = 32 * 1024;

/// Timeouts and delays (shorter in tests).
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// To connect, and for gpsd's greeting.
    pub connect: Duration,
    /// No line for this long: gpsd is "silent" (it sends a `TPV` a second).
    pub silent: Duration,
    /// Silent this long with a receiver: reconnect.
    pub reconnect: Duration,
    /// First retry after a failure, doubling up to `retry_max`, ±20 %.
    pub retry: Duration,
    pub retry_max: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            connect: Duration::from_secs(5),
            silent: Duration::from_secs(10),
            reconnect: Duration::from_mins(1),
            retry: Duration::from_secs(1),
            retry_max: Duration::from_mins(1),
        }
    }
}

fn random() -> u64 {
    use std::hash::{BuildHasher as _, Hasher as _, RandomState};
    RandomState::new().build_hasher().finish()
}

/// The delay before retry `failures` (0, 1, …): doubling from `retry` up to
/// `retry_max`, then ±20 %, so hotspots on one gpsd don't retry in step.
pub fn backoff(timing: &Timing, failures: u32) -> Duration {
    let base = timing
        .retry
        .saturating_mul(2u32.saturating_pow(failures.min(16)))
        .min(timing.retry_max);
    let span = u64::try_from((base * 2 / 5).as_millis())
        .unwrap_or(0)
        .max(1);
    base.saturating_sub(base / 5) + Duration::from_millis(random() % span)
}

/// What one read gave.
#[derive(Debug, PartialEq, Eq)]
pub enum Read {
    /// A whole line is in [`LineReader::line`].
    Line,
    /// A line longer than [`MAX_LINE`], skipped.
    TooLong,
    /// The other side closed.
    Eof,
}

/// Lines of at most `max` bytes. Its state lives here, not in the future,
/// so a read cut short by a timeout loses nothing.
pub struct LineReader<R> {
    reader: R,
    buf: Vec<u8>,
    max: usize,
    skipping: bool,
    done: bool,
}

impl<R: AsyncBufRead + Unpin> LineReader<R> {
    pub const fn new(reader: R, max: usize) -> Self {
        Self {
            reader,
            buf: Vec::new(),
            max,
            skipping: false,
            done: false,
        }
    }

    /// The line the last [`Read::Line`] read, without its line end.
    pub fn line(&self) -> &[u8] {
        self.buf.trim_ascii_end()
    }

    pub async fn next(&mut self) -> std::io::Result<Read> {
        if self.done {
            self.buf.clear();
            self.done = false;
        }
        loop {
            let avail = self.reader.fill_buf().await?;
            if avail.is_empty() {
                return Ok(Read::Eof);
            }
            let (n, end) = avail
                .iter()
                .position(|b| *b == b'\n')
                .map_or((avail.len(), false), |i| (i + 1, true));
            if !self.skipping {
                if self.buf.len() + n > self.max {
                    self.skipping = true;
                    self.buf.clear();
                } else {
                    self.buf.extend_from_slice(&avail[..n]);
                }
            }
            self.reader.consume(n);
            if end {
                self.done = true;
                if std::mem::take(&mut self.skipping) {
                    return Ok(Read::TooLong);
                }
                return Ok(Read::Line);
            }
        }
    }
}

/// Connect to gpsd and keep connected; never returns (the caller drops it
/// when the config changes).
pub async fn connect_forever(tracker: &Tracker, source: &Source, timing: Timing) {
    let mut failures = 0;
    loop {
        tracker.set_conn(Conn::Connecting);
        let (problem, had_data) = session(tracker, source, timing).await;
        if had_data {
            failures = 0;
        }
        let msg = format!(
            "gpsd at {}:{}: {}; retrying",
            source.host,
            source.port,
            problem.message()
        );
        if failures == 0 {
            tracing::warn!("{msg}");
        } else {
            tracing::debug!("{msg}");
        }
        tracker.set_conn(Conn::Error(problem));
        tokio::time::sleep(backoff(&timing, failures)).await;
        failures = failures.saturating_add(1);
    }
}

/// One connection, until it fails: why, and whether gpsd sent a fix report.
async fn session(tracker: &Tracker, source: &Source, timing: Timing) -> (Problem, bool) {
    let Ok(Ok(stream)) = timeout(
        timing.connect,
        TcpStream::connect((source.host.as_str(), source.port)),
    )
    .await
    else {
        return (Problem::Unreachable, false);
    };
    let (rd, mut wr) = stream.into_split();
    let mut lines = LineReader::new(BufReader::new(rd), MAX_LINE);
    // gpsd greets with VERSION as soon as a client connects.
    match timeout(timing.connect, lines.next()).await {
        Ok(Ok(Read::Line)) => match proto::parse(lines.line()) {
            m @ Message::Version { .. } => tracker.message(m),
            _ => return (Problem::NotGpsd, false),
        },
        Ok(Ok(Read::Eof) | Err(_)) => return (Problem::Closed, false),
        Ok(Ok(Read::TooLong)) | Err(_) => return (Problem::NotGpsd, false),
    }
    if wr
        .write_all(proto::watch_command(&source.device).as_bytes())
        .await
        .is_err()
    {
        return (Problem::Closed, false); // coverage: ignore a send fails only after a reset that a test can't time
    }
    tracker.set_conn(Conn::Connected);
    let mut had_data = false;
    let mut silent_since: Option<Instant> = None;
    loop {
        match timeout(timing.silent, lines.next()).await {
            // Without a receiver gpsd has nothing to say: waiting is right,
            // it reports one when it is plugged in.
            Err(_) if !tracker.has_devices() => {}
            Err(_) => {
                tracker.set_conn(Conn::Silent);
                let since = *silent_since.get_or_insert_with(Instant::now);
                if since.elapsed() >= timing.reconnect {
                    return (Problem::Silent, had_data);
                }
            }
            Ok(Ok(Read::Eof) | Err(_)) => return (Problem::Closed, had_data),
            Ok(Ok(Read::TooLong)) => {}
            Ok(Ok(Read::Line)) => {
                if silent_since.take().is_some() {
                    tracker.set_conn(Conn::Connected);
                }
                match proto::parse(lines.line()) {
                    Message::Error(_) => return (Problem::Refused, had_data),
                    m => {
                        had_data |= matches!(m, Message::Tpv(_));
                        tracker.message(m);
                    }
                }
            }
        }
    }
}

/// What a connection test found.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct Probe {
    pub ok: bool,
    /// [`Problem::code`] when not ok.
    pub error: Option<&'static str>,
    pub message: Option<&'static str>,
    pub release: Option<String>,
    pub devices: Vec<String>,
    /// The fix of the first `TPV`: `none`, `2d` or `3d`.
    pub fix: Option<&'static str>,
}

impl Probe {
    fn failed(problem: Problem) -> Self {
        Self {
            ok: false,
            error: Some(problem.code()),
            message: Some(problem.message()),
            ..Self::default()
        }
    }
}

/// Settings → GPS's connection test: connect, read the greeting, watch,
/// and wait up to `wait` for the device list and a first fix report.
pub async fn probe(host: &str, port: u16, device: &str, wait: Duration) -> Probe {
    let Ok(Ok(stream)) = timeout(wait, TcpStream::connect((host, port))).await else {
        return Probe::failed(Problem::Unreachable);
    };
    let (rd, mut wr) = stream.into_split();
    let mut lines = LineReader::new(BufReader::new(rd), MAX_LINE);
    let mut probe = Probe::default();
    match timeout(wait, lines.next()).await {
        Ok(Ok(Read::Line)) => match proto::parse(lines.line()) {
            Message::Version { release } => probe.release = Some(release),
            _ => return Probe::failed(Problem::NotGpsd),
        },
        Ok(Ok(Read::Eof) | Err(_)) => return Probe::failed(Problem::Closed),
        Ok(Ok(Read::TooLong)) | Err(_) => return Probe::failed(Problem::NotGpsd),
    }
    if wr
        .write_all(proto::watch_command(device).as_bytes())
        .await
        .is_err()
    {
        return Probe::failed(Problem::Closed); // coverage: ignore a send fails only after a reset that a test can't time
    }
    let deadline = Instant::now() + wait;
    probe.ok = true;
    while probe.fix.is_none() {
        let Ok(Ok(read)) = tokio::time::timeout_at(deadline, lines.next()).await else {
            break;
        };
        match read {
            Read::Eof => break,
            Read::TooLong => {}
            Read::Line => match proto::parse(lines.line()) {
                Message::Devices(d) => probe.devices = d,
                Message::Tpv(t) => probe.fix = Some(super::mode_name(t.mode)),
                Message::Error(_) => {
                    let release = probe.release.take();
                    probe = Probe::failed(Problem::Refused);
                    probe.release = release;
                    break;
                }
                _ => {}
            },
        }
    }
    probe
}
