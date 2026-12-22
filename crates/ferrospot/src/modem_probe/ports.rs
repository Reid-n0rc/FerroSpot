//! The serial ports the probe may open: a fixed allowlist of device names
//! in one directory (`/dev` on a hotspot, a temporary one in tests).
//!
//! Allowed: `serial0` and `serial1` (the Pi's names for its GPIO UARTs),
//! `ttyAMA<n>`, `ttyS<n>` (UARTs), `ttyACM<n>` and `ttyUSB<n>` (USB), where
//! `<n>` is 0 to 999 without leading zeros. A request names a port by its
//! full path, which must be exactly the directory, a slash and an allowed
//! name: no other path is looked at. After symlinks (`serial0` →
//! `ttyAMA0`), the port must be a character device under `/dev`.

use std::os::unix::fs::FileTypeExt as _;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Where every port must be, after symlinks.
const DEV: &str = "/dev";

/// How the port is attached.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// A UART: on the GPIO header on a Pi, or the board's own.
    Uart,
    /// A USB serial device.
    Usb,
}

/// Allowed name families in the order they are listed: the GPIO header's
/// UART first, USB last.
const FAMILIES: [(&str, Kind); 5] = [
    ("serial", Kind::Uart),
    ("ttyAMA", Kind::Uart),
    ("ttyS", Kind::Uart),
    ("ttyACM", Kind::Usb),
    ("ttyUSB", Kind::Usb),
];

/// Where `name` sorts and how it is attached, when it is an allowed name.
fn allowed(name: &str) -> Option<((usize, u16), Kind)> {
    FAMILIES
        .iter()
        .enumerate()
        .find_map(|(rank, &(prefix, kind))| {
            let digits = name.strip_prefix(prefix)?;
            let plain = (1..=3).contains(&digits.len())
                && digits.bytes().all(|b| b.is_ascii_digit())
                && (digits.len() == 1 || !digits.starts_with('0'));
            let number: u16 = digits.parse().ok().filter(|_| plain)?;
            // `serial0` and `serial1` only.
            (rank != 0 || number <= 1).then_some(((rank, number), kind))
        })
}

/// One port that exists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    /// As listed and requested: the directory and the name.
    pub path: PathBuf,
    pub kind: Kind,
    /// The device itself, after symlinks: what is opened and compared.
    pub target: PathBuf,
    /// The device `path` is another name for (`serial0` → `ttyAMA0`).
    pub alias_of: Option<PathBuf>,
    order: (usize, u16),
}

/// The directory the ports are in.
#[derive(Debug, Clone)]
pub struct Devices {
    dir: PathBuf,
}

impl Devices {
    #[must_use]
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    /// Every allowed port that exists, in [`FAMILIES`] order, then by
    /// number.
    #[must_use]
    pub fn list(&self) -> Vec<Device> {
        let (Ok(real_dir), Ok(entries)) = (
            std::fs::canonicalize(&self.dir),
            std::fs::read_dir(&self.dir),
        ) else {
            return Vec::new();
        };
        let mut out: Vec<Device> = entries
            .filter_map(Result::ok)
            .filter_map(|e| self.device(&real_dir, e.file_name().to_str()?))
            .collect();
        out.sort_by_key(|d| d.order);
        out
    }

    /// The port at `path`, when it is one [`list`](Self::list) gives.
    #[must_use]
    pub fn get(&self, path: &str) -> Option<Device> {
        let name = path.strip_prefix(self.dir.to_str()?)?.strip_prefix('/')?;
        allowed(name)?;
        self.device(&std::fs::canonicalize(&self.dir).ok()?, name)
    }

    /// `name` in the directory, when it is allowed and, after symlinks, a
    /// character device under `/dev` (`real_dir`: the directory after
    /// symlinks).
    fn device(&self, real_dir: &Path, name: &str) -> Option<Device> {
        let (order, kind) = allowed(name)?;
        let path = self.dir.join(name);
        let target = std::fs::canonicalize(&path).ok()?;
        let char_device = std::fs::metadata(&target)
            .ok()?
            .file_type()
            .is_char_device();
        if !char_device || !target.starts_with(DEV) {
            return None;
        }
        let alias_of = (target != real_dir.join(name)).then(|| target.clone());
        Some(Device {
            path,
            kind,
            target,
            alias_of,
            order,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::symlink;

    use ferrospot_sim::modem::link::Pty;

    use super::*;

    struct Dir(PathBuf);

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn dir(tag: &str) -> Dir {
        let d = std::env::temp_dir().join(format!("fsp-ports-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).expect("temp dir");
        Dir(d)
    }

    #[test]
    fn only_allowed_names() {
        let good = [
            "serial0", "serial1", "ttyAMA10", "ttyS0", "ttyS999", "ttyACM0", "ttyUSB3",
        ];
        for name in good {
            assert!(allowed(name).is_some(), "{name}");
        }
        let bad = [
            "serial2",
            "serial",
            "ttyS",
            "ttyS1000",
            "ttyS01",
            "ttyS-1",
            "ttyS1a",
            "tty0",
            "ttyUSB0/",
            "../ttyS0",
            "passwd",
            "ttyGS0",
            "ttys0",
            "",
            "ttyS\u{0}0",
        ];
        for name in bad {
            assert!(allowed(name).is_none(), "{name:?}");
        }
        assert_eq!(allowed("ttyACM2").map(|a| a.1), Some(Kind::Usb));
        assert_eq!(allowed("serial1").map(|a| a.1), Some(Kind::Uart));
    }

    /// Ports are character devices under `/dev`: a pseudo-terminal, or
    /// `/dev/null`, reached through symlinks in the temporary directory.
    #[test]
    fn lists_the_character_devices_in_order() {
        let d = dir("list");
        let (uart, usb) = (Pty::open().expect("pty"), Pty::open().expect("pty"));
        symlink(uart.path(), d.0.join("ttyAMA0")).expect("symlink");
        symlink("ttyAMA0", d.0.join("serial0")).expect("symlink");
        symlink(usb.path(), d.0.join("ttyUSB0")).expect("symlink");
        symlink("/dev/null", d.0.join("ttyS2")).expect("symlink");
        // Neither a regular file nor a directory is a port, whatever its
        // name, nor a symlink to one.
        std::fs::write(d.0.join("ttyACM0"), "").expect("write");
        std::fs::create_dir(d.0.join("ttyS3")).expect("dir");
        symlink("ttyACM0", d.0.join("ttyACM1")).expect("symlink");
        symlink(uart.path(), d.0.join("console")).expect("symlink");

        let devices = Devices::new(&d.0);
        let names: Vec<_> = (devices.list().into_iter())
            .map(|p| p.path.file_name().unwrap().to_str().unwrap().to_owned())
            .collect();
        assert_eq!(names, ["serial0", "ttyAMA0", "ttyS2", "ttyUSB0"]);
        let serial0 = devices.get(&format!("{}/serial0", d.0.display()));
        let real = std::fs::canonicalize(uart.path()).unwrap();
        assert_eq!(
            serial0.map(|p| (p.kind, p.alias_of)),
            Some((Kind::Uart, Some(real)))
        );
        let usb0 = devices
            .get(&format!("{}/ttyUSB0", d.0.display()))
            .expect("usb");
        assert_eq!(
            (usb0.kind, usb0.target),
            (Kind::Usb, std::fs::canonicalize(usb.path()).unwrap())
        );
    }

    #[test]
    fn refuses_every_other_path() {
        let d = dir("refuse");
        symlink("/dev/null", d.0.join("ttyACM0")).expect("symlink");
        std::fs::write(d.0.join("ttyUSB0"), "").expect("write");
        symlink("/etc/passwd", d.0.join("ttyUSB1")).expect("symlink");
        symlink("missing", d.0.join("ttyUSB2")).expect("symlink");
        symlink("/dev", d.0.join("ttyUSB3")).expect("symlink");
        let devices = Devices::new(&d.0);
        let base = d.0.display().to_string();
        assert!(devices.get(&format!("{base}/ttyACM0")).is_some());
        let bad = [
            "/etc/passwd".to_owned(),
            "/dev/null".to_owned(),
            format!("{base}/../etc/passwd"),
            format!("{base}/./ttyACM0"),
            format!("{base}//ttyACM0"),
            format!("{base}/ttyACM0/"),
            format!("{base}ttyACM0"),
            // A regular file, symlinks to one, to nothing and to a
            // directory, and an allowed name that isn't there.
            format!("{base}/ttyUSB0"),
            format!("{base}/ttyUSB1"),
            format!("{base}/ttyUSB2"),
            format!("{base}/ttyUSB3"),
            format!("{base}/ttyACM1"),
            "ttyACM0".to_owned(),
            String::new(),
        ];
        for path in bad {
            assert!(devices.get(&path).is_none(), "{path}");
        }
        assert_eq!(Devices::new("/nonexistent/fsp-dev").list(), []);
    }
}
