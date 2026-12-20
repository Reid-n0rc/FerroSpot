//! The server's own CPU time, memory and open files, from `/proc/self`.
//! Each read is one small file (and one directory listing for the open
//! files); nothing is spawned.

use std::path::Path;

/// `/proc` reports CPU time in `USER_HZ` ticks, which Linux fixes at 100
/// on every architecture FerroSpot is built for.
const TICKS_PER_SECOND: f64 = 100.0;

/// What `/proc/self` says about this process; `None` where it can't be read.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct Process {
    pub cpu_seconds: Option<f64>,
    pub rss_bytes: Option<f64>,
    pub open_fds: Option<f64>,
}

/// Read this process's figures from `proc` (normally `/proc/self`).
#[must_use]
pub fn read(proc: &Path) -> Process {
    Process {
        cpu_seconds: std::fs::read_to_string(proc.join("stat"))
            .ok()
            .and_then(|s| cpu_seconds(&s)),
        rss_bytes: std::fs::read_to_string(proc.join("status"))
            .ok()
            .and_then(|s| rss_bytes(&s)),
        open_fds: std::fs::read_dir(proc.join("fd"))
            .ok()
            .map(|d| super::n(d.count() as u64)),
    }
}

/// User plus system time from `/proc/<pid>/stat` (fields 14 and 15). The
/// command name in field 2 may hold spaces and parentheses, so the fields
/// are counted from the last `)`.
fn cpu_seconds(stat: &str) -> Option<f64> {
    let rest = &stat[stat.rfind(')')? + 1..];
    let mut fields = rest.split_whitespace().skip(11);
    let utime: u64 = fields.next()?.parse().ok()?;
    let stime: u64 = fields.next()?.parse().ok()?;
    #[allow(clippy::cast_precision_loss)]
    Some((utime + stime) as f64 / TICKS_PER_SECOND)
}

/// `VmRSS` from `/proc/<pid>/status`, given in kB (KiB). Not `statm`, whose
/// pages differ in size between boards (16 KiB on a Pi 5).
fn rss_bytes(status: &str) -> Option<f64> {
    let line = status.lines().find(|l| l.starts_with("VmRSS:"))?;
    let kib: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
    #[allow(clippy::cast_precision_loss)]
    Some((kib * 1024) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stat_and_status_are_read() {
        // A command name with a space and a parenthesis, as Linux allows.
        let stat = "4242 (ferro spot)) S 1 4242 4242 0 -1 4194560 2510 0 0 0 \
                    150 75 0 0 20 0 9 0 3141 12345678 1234 18446744073709551615";
        assert_eq!(cpu_seconds(stat), Some(2.25));
        assert_eq!(cpu_seconds("no parenthesis"), None);
        assert_eq!(cpu_seconds("1 (x) S 1"), None);
        let status = "Name:\tferrospot\nVmPeak:\t  20000 kB\nVmRSS:\t   9876 kB\n";
        assert_eq!(rss_bytes(status), Some(9876.0 * 1024.0));
        assert_eq!(rss_bytes("Name:\tx\n"), None);
    }

    #[test]
    fn this_process_can_be_read() {
        let p = read(Path::new("/proc/self"));
        assert!(p.cpu_seconds.is_some());
        assert!(p.rss_bytes.is_some_and(|b| b > 0.0));
        assert!(p.open_fds.is_some_and(|n| n >= 1.0));
        assert_eq!(read(Path::new("/nonexistent")), Process::default());
    }
}
