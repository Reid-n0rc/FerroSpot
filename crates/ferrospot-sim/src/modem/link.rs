//! How the host reaches the modem: a pseudo-terminal in place of the UART,
//! or UDP.

use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, ErrorKind, Read as _, Write as _};
use std::net::UdpSocket;
use std::os::fd::OwnedFd;
use std::os::unix::ffi::OsStrExt as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rustix::fs::{Mode, OFlags};
use rustix::pty::{OpenptFlags, grantpt, openpt, ptsname, unlockpt};
use rustix::termios::{OptionalActions, tcgetattr, tcsetattr};

use super::device::Device;
use super::frame::{Decoder, Frame};

/// The host writes whole frames, so a frame still incomplete after this long
/// will never be finished (the host was restarted halfway).
const PARTIAL_FRAME_TIMEOUT: Duration = Duration::from_millis(500);

/// A pseudo-terminal with the modem on the controlling side.
#[derive(Debug)]
pub struct Pty {
    controller: File,
    /// Path the host opens, such as `/dev/pts/3`.
    path: PathBuf,
    /// Kept open so that reads keep working while no host is connected.
    _user: OwnedFd,
}

impl Pty {
    pub fn open() -> io::Result<Self> {
        let controller = openpt(OpenptFlags::RDWR | OpenptFlags::NOCTTY)?;
        grantpt(&controller)?;
        unlockpt(&controller)?;
        let name = ptsname(&controller, Vec::new())?;
        let path = PathBuf::from(OsStr::from_bytes(name.as_bytes()));
        let user = rustix::fs::open(&path, OFlags::RDWR | OFlags::NOCTTY, Mode::empty())?;
        // Raw before the host opens it: a terminal echoes by default, which
        // would send the modem's replies back to it.
        let mut attrs = tcgetattr(&user)?;
        attrs.make_raw();
        tcsetattr(&user, OptionalActions::Now, &attrs)?;
        Ok(Self {
            controller: controller.into(),
            path,
            _user: user,
        })
    }

    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Point a symlink at the terminal, as its number changes on every run.
    /// Replaces an old symlink but never another kind of file.
    pub fn link_at(&self, link: &Path) -> io::Result<()> {
        if link.is_symlink() {
            std::fs::remove_file(link)?;
        }
        std::os::unix::fs::symlink(&self.path, link)
    }

    /// Answer the host until reading fails.
    pub fn serve(mut self, device: Device) -> io::Result<()> {
        let mut session = Session::new(device);
        let mut buf = [0; 1024];
        loop {
            let n = match self.controller.read(&mut buf) {
                Ok(0) => return Err(ErrorKind::UnexpectedEof.into()),
                Ok(n) => n,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            };
            for reply in session.receive(&buf[..n]) {
                self.controller.write_all(&reply)?;
            }
        }
    }
}

/// Answer frames arriving on a UDP socket until reading fails. Each reply
/// goes to the address its request came from.
pub fn serve_udp(socket: &UdpSocket, device: Device) -> io::Result<()> {
    let mut session = Session::new(device);
    let mut buf = [0; 2048];
    loop {
        let (n, peer) = match socket.recv_from(&mut buf) {
            Ok(received) => received,
            // A reply sent to a host that has gone away can surface here.
            Err(e)
                if matches!(
                    e.kind(),
                    ErrorKind::Interrupted
                        | ErrorKind::ConnectionRefused
                        | ErrorKind::ConnectionReset
                ) =>
            {
                continue;
            }
            Err(e) => return Err(e),
        };
        for reply in session.receive(&buf[..n]) {
            if let Err(error) = socket.send_to(&reply, peer) {
                tracing::warn!(%peer, %error, "reply not sent");
            }
        }
    }
}

/// Bytes in, bytes out: the decoder, the modem and the clock.
#[derive(Debug)]
struct Session {
    device: Device,
    decoder: Decoder,
    started: Instant,
    last_read: Instant,
}

impl Session {
    fn new(device: Device) -> Self {
        let now = Instant::now();
        Self {
            device,
            decoder: Decoder::default(),
            started: now,
            last_read: now,
        }
    }

    fn receive(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        self.receive_at(bytes, Instant::now())
    }

    fn receive_at(&mut self, bytes: &[u8], now: Instant) -> Vec<Vec<u8>> {
        if now.duration_since(self.last_read) > PARTIAL_FRAME_TIMEOUT {
            self.decoder.reset();
        }
        self.last_read = now;
        self.decoder.push(bytes);
        let mut replies = Vec::new();
        while let Some(frame) = self.decoder.next_frame() {
            tracing::debug!(?frame, "from host");
            let reply = self.device.handle(&frame, now.duration_since(self.started));
            replies.extend(reply.as_ref().and_then(encode));
        }
        replies
    }
}

fn encode(reply: &Frame) -> Option<Vec<u8>> {
    reply
        .encode()
        .inspect_err(|error| tracing::error!(%error, "reply not sent"))
        .ok()
}

#[cfg(test)]
mod tests {
    use super::super::device::Settings;
    use super::*;

    const GET_VERSION: [u8; 3] = [0xE0, 3, 0x00];
    /// Version reply of a protocol 1 modem without a description.
    const VERSION: [u8; 4] = [0xE0, 4, 0x00, 1];

    fn device() -> Device {
        Device::new(Settings::default())
    }

    #[test]
    fn answers_over_udp() {
        let modem = UdpSocket::bind("127.0.0.1:0").unwrap();
        let addr = modem.local_addr().unwrap();
        std::thread::spawn(move || serve_udp(&modem, device()));

        // Two hosts: each gets its own reply.
        for _ in 0..2 {
            let host = UdpSocket::bind("127.0.0.1:0").unwrap();
            host.set_read_timeout(Some(Duration::from_secs(10)))
                .unwrap();
            host.send_to(&GET_VERSION, addr).unwrap();
            let mut buf = [0; 64];
            let (n, from) = host.recv_from(&mut buf).unwrap();
            assert_eq!((&buf[..n], from), (&VERSION[..], addr));
        }
    }

    #[test]
    fn answers_over_a_pty_and_survives_a_host_restart() {
        let pty = Pty::open().unwrap();
        let path = pty.path().to_owned();
        std::thread::spawn(move || pty.serve(device()));

        for _ in 0..2 {
            let mut host = File::options().read(true).write(true).open(&path).unwrap();
            host.write_all(&GET_VERSION).unwrap();
            let mut buf = [0; 4];
            host.read_exact(&mut buf).unwrap();
            assert_eq!(buf, VERSION);
        }
    }

    #[test]
    fn link_replaces_a_symlink_but_not_a_file() {
        let dir = std::env::temp_dir().join(format!("ferrospot-sim-link-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let pty = Pty::open().unwrap();

        let link = dir.join("modem");
        std::os::unix::fs::symlink("/nonexistent", &link).unwrap();
        pty.link_at(&link).unwrap();
        assert_eq!(std::fs::read_link(&link).unwrap(), pty.path());

        let file = dir.join("file");
        std::fs::write(&file, "keep").unwrap();
        assert_eq!(
            pty.link_at(&file).unwrap_err().kind(),
            ErrorKind::AlreadyExists
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "keep");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_stale_partial_frame_does_not_swallow_the_next_one() {
        let mut s = Session::new(device());
        let t = s.started;
        assert_eq!(s.receive_at(&[0xE0, 200, 0x18], t).len(), 0);
        // Still within the timeout: taken as part of that frame.
        let soon = t + Duration::from_millis(100);
        assert_eq!(s.receive_at(&GET_VERSION, soon).len(), 0);
        let later = t + Duration::from_secs(2);
        assert_eq!(s.receive_at(&GET_VERSION, later), [VERSION]);
    }
}
