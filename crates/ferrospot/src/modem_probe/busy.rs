//! The busy rule (decision 93): which ports the station uses, so the probe
//! never writes to one.
//!
//! - **The modem's port**, while MMDVM-Host may hold it: the `[Modem]
//!   UARTPort` of the rendered `MMDVM-Host.ini`, in every run state but
//!   `stopped`, `off` and `waiting_for_config`. `unknown` counts as held
//!   under a supervisor (its state couldn't be read), and as free without
//!   one (a development run, where FerroSpot starts no services).
//! - **A port the config gives to something else**, always: a Nextion
//!   screen's own `[display] port`, and the `[gps] device` while `[gps]` is
//!   enabled. (The modem's own `port` is the rendered one above; the SX1255
//!   radio uses SPI, not a serial port.) They are read even from a config
//!   with mistakes, since the last good render may still be using them; a
//!   config file that can't be read or isn't TOML refuses every port (fails
//!   closed). No config file yet (first run) assigns none.
//!
//! Ports are compared after symlinks, so `serial0` and `ttyAMA0` are the
//! same port. The rule is checked under the serial lock, which applies take
//! while they render and restart, so it can't change halfway through a
//! probe.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use super::Refusal;
use crate::app::State;
use crate::supervise::RunState;

/// What the busy rule reads: the s6 scan directory, the rendered files and
/// the config file.
#[derive(Debug, Clone)]
pub struct Station {
    scan_dir: Option<PathBuf>,
    rendered_dir: PathBuf,
    config: PathBuf,
}

/// The ports in use now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Taken {
    /// The modem's port, while MMDVM-Host may hold it.
    held: Option<PathBuf>,
    /// Ports the config gives to the screen or the GPS; `None` when the
    /// config can't be read, which refuses every port.
    assigned: Option<Vec<PathBuf>>,
}

impl Taken {
    /// Why `target` (after symlinks) can't be probed now.
    pub fn check(&self, target: &Path) -> Result<(), Refusal> {
        if self.held.as_deref() == Some(target) {
            return Err(Refusal::InUse);
        }
        if self
            .assigned
            .as_ref()
            .is_none_or(|ports| ports.iter().any(|p| p == target))
        {
            return Err(Refusal::Assigned);
        }
        Ok(())
    }
}

/// `path` after symlinks, or as it is when it can't be resolved.
fn real(path: &str) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.into())
}

impl Station {
    pub fn of(state: &State) -> Self {
        Self {
            scan_dir: state.services.scan_dir().map(Path::to_path_buf),
            rendered_dir: state.paths.rendered_dir.clone(),
            config: state.paths.config.clone(),
        }
    }

    /// The modem port the applied settings use, after symlinks.
    pub fn modem_port(&self) -> Option<PathBuf> {
        let text = std::fs::read_to_string(self.rendered_dir.join("MMDVM-Host.ini")).ok()?;
        Some(real(ini_value(&text, "Modem", "UARTPort")?))
    }

    /// The ports in use now.
    pub fn taken(&self) -> Taken {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let services =
            crate::supervise::read_all(self.scan_dir.as_deref(), &self.rendered_dir, now);
        let supervised = self.scan_dir.is_some();
        let host_up = services
            .iter()
            .any(|s| s.name == "mmdvm-host" && holds(s.state, supervised));
        Taken {
            held: host_up.then(|| self.modem_port()).flatten(),
            assigned: self.assigned(),
        }
    }

    /// The ports the config gives to the screen or the GPS, read leniently;
    /// `None` when the config file can't be read or isn't TOML.
    fn assigned(&self) -> Option<Vec<PathBuf>> {
        let text = match std::fs::read_to_string(&self.config) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(Vec::new()),
            Err(_) => return None,
        };
        let ports = ferrospot_config::assigned_ports(&text)?;
        Some(ports.iter().map(|p| real(p)).collect())
    }
}

/// Whether MMDVM-Host in `state` may have its port open.
fn holds(state: RunState, supervised: bool) -> bool {
    match state {
        RunState::Stopped | RunState::Off | RunState::WaitingForConfig => false,
        RunState::Unknown => supervised,
        RunState::Running
        | RunState::Starting
        | RunState::WaitingForNetwork
        | RunState::Restarting
        | RunState::Stopping => true,
    }
}

/// `key`'s value in `[section]` of an INI text.
fn ini_value<'a>(text: &'a str, section: &str, key: &str) -> Option<&'a str> {
    let mut inside = false;
    for line in text.lines().map(str::trim) {
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            inside = name == section;
        } else if inside
            && let Some((k, v)) = line.split_once('=')
            && k.trim() == key
        {
            return Some(v.trim()).filter(|v| !v.is_empty());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apply::tests::TempLayout;

    #[test]
    fn reads_one_key_of_one_section() {
        let ini = "[General]\nUARTPort=/dev/wrong\n[Modem]\nx\n UARTPort = /dev/ttyAMA0 \n[Other]\nUARTPort=/dev/x\n";
        assert_eq!(ini_value(ini, "Modem", "UARTPort"), Some("/dev/ttyAMA0"));
        assert_eq!(ini_value(ini, "Modem", "Missing"), None);
        assert_eq!(ini_value("[Modem]\nUARTPort=\n", "Modem", "UARTPort"), None);
    }

    #[test]
    fn which_states_hold_the_port() {
        use RunState::*;
        for state in [Running, Starting, WaitingForNetwork, Restarting, Stopping] {
            assert!(holds(state, false), "{state:?}");
        }
        for state in [Stopped, Off, WaitingForConfig] {
            assert!(!holds(state, true), "{state:?}");
        }
        assert!(holds(Unknown, true));
        assert!(!holds(Unknown, false));
    }

    /// The modem by both its names while MMDVM-Host is up, and the screen's
    /// and the GPS's ports always.
    #[test]
    fn the_station_holds_its_ports() {
        let t = TempLayout::new("busy");
        let dev = t.root.join("dev");
        std::fs::create_dir_all(&dev).unwrap();
        std::fs::create_dir_all(&t.paths.rendered_dir).unwrap();
        std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
        std::fs::write(dev.join("ttyAMA0"), "").unwrap();
        std::os::unix::fs::symlink("ttyAMA0", dev.join("serial0")).unwrap();
        let port = |name: &str| real(&dev.join(name).display().to_string());
        let mut station = Station {
            scan_dir: None,
            rendered_dir: t.paths.rendered_dir.clone(),
            config: t.paths.config.clone(),
        };
        // Nothing rendered or configured yet.
        assert_eq!(
            (station.modem_port(), station.taken()),
            (
                None,
                Taken {
                    held: None,
                    assigned: Some(Vec::new())
                }
            )
        );

        let ini = format!("[Modem]\nUARTPort={}\n", dev.join("serial0").display());
        std::fs::write(t.paths.rendered_dir.join("MMDVM-Host.ini"), ini).unwrap();
        let example = include_str!("../../../../examples/ferrospot.toml");
        // The config takes only clean paths under /dev, which needn't exist.
        let config = format!(
            "{example}\n[display]\ntype = \"nextion\"\nport = \"/dev/fsp-screen\"\n\n[gps]\nenabled = true\nhost = \"127.0.0.1\"\ndevice = \"/dev/fsp-gps\"\n",
        );
        std::fs::write(&t.paths.config, config).unwrap();
        // Without a supervisor, MMDVM-Host's state is unknown: free.
        assert_eq!(station.modem_port(), Some(port("ttyAMA0")));
        let taken = station.taken();
        assert_eq!(taken.check(&port("ttyAMA0")), Ok(()));
        for assigned in ["/dev/fsp-screen", "/dev/fsp-gps"] {
            assert_eq!(taken.check(Path::new(assigned)), Err(Refusal::Assigned));
        }
        // Supervised, with no state to read: held.
        station.scan_dir = Some(t.root.join("scan"));
        assert_eq!(station.taken().check(&port("serial0")), Err(Refusal::InUse));

        // A screen on the modem's header, and GPS off, take no port.
        std::fs::write(
            &t.paths.config,
            format!("{example}\n[display]\ntype = \"nextion\"\n"),
        )
        .unwrap();
        assert_eq!(station.taken().assigned, Some(Vec::new()));

        // A mistake elsewhere (#472 review): the last good render may still
        // run gpsd on its port, so it stays taken.
        std::fs::write(
            &t.paths.config,
            "[station]\ncallsign = 5\n\n[gps]\nenabled = true\ndevice = \"/dev/fsp-gps\"\n",
        )
        .unwrap();
        assert!(
            ferrospot_config::load_stored_toml(&std::fs::read_to_string(&t.paths.config).unwrap())
                .is_err()
        );
        assert_eq!(
            station.taken().check(Path::new("/dev/fsp-gps")),
            Err(Refusal::Assigned)
        );
        assert_eq!(station.taken().check(&port("ttyUSB9")), Ok(()));

        // Not TOML, or unreadable: every port is refused.
        std::fs::write(&t.paths.config, "not toml").unwrap();
        assert_eq!(station.taken().assigned, None);
        assert_eq!(
            station.taken().check(&port("ttyUSB9")),
            Err(Refusal::Assigned)
        );
        std::fs::remove_file(&t.paths.config).unwrap();
        std::fs::create_dir(&t.paths.config).unwrap();
        assert_eq!(station.taken().assigned, None);
    }
}
