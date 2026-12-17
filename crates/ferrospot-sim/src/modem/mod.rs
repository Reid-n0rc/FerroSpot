//! Simulator, layer 2: a fake MMDVM modem.
//!
//! Speaks the MMDVM serial protocol on a pseudo-terminal or over UDP, so
//! MMDVM-Host runs its real modem path (opening, configuration, status
//! polling, transmitting) without radio hardware. It can also misbehave, to
//! reproduce the modem problems MMDVM-Host reports. It receives nothing from
//! the air: there are no RF calls yet.
//!
//! Written from the protocol as the pinned `upstream/MMDVMHost` uses it.

pub mod device;
pub mod frame;
pub mod link;

use std::net::{SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::time::Duration;

use anyhow::Context as _;

use device::{Device, Fault, Outage, Protocol, Settings};
use link::Pty;

/// Longest description that fits a short version reply of either protocol.
const MAX_DESCRIPTION: usize = 200;

/// Options of `ferrospot-sim modem`.
#[derive(Debug, clap::Args)]
pub struct Options {
    /// Serve UDP on this address instead of a pseudo-terminal. MMDVM-Host:
    /// `[Modem] Protocol=udp`, with this as `ModemAddress` and `ModemPort`.
    #[arg(long, value_name = "ADDR:PORT", conflicts_with = "link")]
    udp: Option<SocketAddr>,
    /// Create a symlink to the pseudo-terminal here, for a fixed `UARTPort`.
    #[arg(long, value_name = "PATH")]
    link: Option<PathBuf>,
    /// Serial protocol version.
    #[arg(long, value_enum, default_value_t)]
    protocol: Protocol,
    /// Firmware description the modem reports.
    #[arg(long, default_value = "FerroSpot simulated modem", value_parser = description)]
    description: String,
    /// Reproduce a modem problem.
    #[arg(long, value_enum)]
    fault: Option<Fault>,
    /// Stop answering this many seconds after the start.
    #[arg(long, value_name = "SECONDS", value_parser = seconds)]
    silent_after: Option<Duration>,
    /// Answer again after this many seconds of silence (default: never).
    #[arg(long, value_name = "SECONDS", value_parser = seconds, requires = "silent_after")]
    silent_for: Option<Duration>,
}

fn seconds(arg: &str) -> Result<Duration, String> {
    let value: f64 = arg.parse().map_err(|_| "not a number".to_owned())?;
    Duration::try_from_secs_f64(value).map_err(|e| e.to_string())
}

fn description(arg: &str) -> Result<String, String> {
    if arg.len() > MAX_DESCRIPTION {
        return Err(format!("longer than {MAX_DESCRIPTION} bytes"));
    }
    if arg.chars().any(char::is_control) {
        return Err("contains control characters".to_owned());
    }
    Ok(arg.to_owned())
}

/// Run the modem. Only returns if the link fails.
pub fn run(options: Options) -> anyhow::Result<()> {
    let device = Device::new(Settings {
        protocol: options.protocol,
        description: options.description,
        fault: options.fault,
        outage: options.silent_after.map(|from| Outage {
            from,
            length: options.silent_for,
        }),
    });
    if let Some(addr) = options.udp {
        let socket = UdpSocket::bind(addr).with_context(|| format!("binding UDP {addr}"))?;
        tracing::info!(addr = %socket.local_addr()?, "modem listening on UDP");
        return link::serve_udp(&socket, device).context("modem UDP link");
    }
    let pty = Pty::open().context("opening a pseudo-terminal")?;
    if let Some(path) = &options.link {
        pty.link_at(path)
            .with_context(|| format!("linking {}", path.display()))?;
    }
    tracing::info!(port = %pty.path().display(), "modem listening on a pseudo-terminal");
    pty.serve(device).context("modem pseudo-terminal")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seconds_rejects_what_a_duration_cannot_hold() {
        assert_eq!(seconds("1.5"), Ok(Duration::from_millis(1500)));
        for bad in ["-1", "NaN", "inf", "1e300", "soon", ""] {
            assert!(seconds(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn description_is_bounded_printable_text() {
        assert!(description("MMDVM_HS_Hat-v1.6.1").is_ok());
        assert!(description(&"x".repeat(MAX_DESCRIPTION)).is_ok());
        assert!(description(&"x".repeat(MAX_DESCRIPTION + 1)).is_err());
        // MMDVM-Host ends the description at a NUL and reads a chip ID.
        assert!(description("a\0b").is_err());
    }
}
