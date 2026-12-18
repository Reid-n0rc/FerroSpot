//! `--render-only`, run as the image runs it: as a process of its own.

#![allow(clippy::unwrap_used)] // test helper outside #[test]

use std::process::Command;

/// The log must not repeat a config line, which may hold a password.
#[test]
fn a_config_error_does_not_log_the_password() {
    let dir = std::env::temp_dir().join(format!("ferrospot-render-only-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let config = dir.join("ferrospot.toml");
    let base = include_str!("../../../examples/ferrospot.toml");
    for value in ["\"73737373", "\"73737373\" junk", "73737373"] {
        let text = format!(
            "{base}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\npassword = {value}\n"
        );
        std::fs::write(&config, text).unwrap();
        let out = Command::new(env!("CARGO_BIN_EXE_ferrospot"))
            .arg("--render-only")
            .env("FSP_CONFIG", &config)
            .env("FSP_RENDERED_DIR", dir.join("rendered"))
            .output()
            .unwrap();
        let log = [out.stdout, out.stderr].concat();
        let log = String::from_utf8_lossy(&log);
        assert!(!out.status.success(), "{value}: {log}");
        assert!(log.contains("config is not valid TOML: "), "{value}: {log}");
        assert!(!log.contains("73737373"), "{value}: {log}");
    }
    assert!(!dir.join("rendered").exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A scratch directory for one test, removed on drop. `in_memory` puts it on
/// a tmpfs where Linux has one, so the in-memory check passes there.
struct Scratch(std::path::PathBuf);

impl Scratch {
    fn new(tag: &str, in_memory: bool) -> Self {
        let shm = std::path::Path::new("/dev/shm");
        let base = if in_memory && cfg!(target_os = "linux") && shm.is_dir() {
            shm.to_owned()
        } else {
            std::path::PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        };
        let dir = base.join(format!(
            "ferrospot-render-only-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn render(&self, config: Option<&str>) -> (bool, String) {
        let path = self.0.join("ferrospot.toml");
        if let Some(text) = config {
            std::fs::write(&path, text).unwrap();
        }
        std::fs::write(self.0.join("mqtt-internal.pass"), "internal-pw\n").unwrap();
        let out = Command::new(env!("CARGO_BIN_EXE_ferrospot"))
            .arg("--render-only")
            .env("FSP_CONFIG", &path)
            .env("FSP_RENDERED_DIR", self.0.join("rendered"))
            .env("FSP_MQTT_INTERNAL_PASS", self.0.join("mqtt-internal.pass"))
            .output()
            .unwrap();
        let log = [out.stdout, out.stderr].concat();
        (
            out.status.success(),
            String::from_utf8_lossy(&log).into_owned(),
        )
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const EXAMPLE: &str = include_str!("../../../examples/ferrospot.toml");

#[test]
fn renders_private_files_and_exits() {
    use std::os::unix::fs::PermissionsExt as _;
    let s = Scratch::new("ok", true);
    let (ok, log) = s.render(Some(EXAMPLE));
    assert!(ok, "{log}");
    let mode = |p: &str| std::fs::metadata(s.0.join(p)).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode("rendered"), 0o700);
    for file in [
        "MMDVM-Host.ini",
        "DMRGateway.ini",
        "YSFGateway.ini",
        "mqtt-mode",
    ] {
        assert_eq!(mode(&format!("rendered/{file}")), 0o600, "{file}");
    }
    assert!(!log.contains("internal-pw"), "{log}");
}

/// The render-config oneshot runs with the container's environment, so a
/// refused `FSP_LISTEN` (#81) must not stop the rendering: the radio services
/// keep running while the server stays down.
#[test]
fn renders_even_with_a_refused_listen_address() {
    let s = Scratch::new("listen", true);
    std::fs::write(s.0.join("ferrospot.toml"), EXAMPLE).unwrap();
    std::fs::write(s.0.join("mqtt-internal.pass"), "internal-pw\n").unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_ferrospot"))
        .arg("--render-only")
        .env("FSP_LISTEN", "0.0.0.0:8080")
        .env_remove("FSP_ALLOW_UNAUTHENTICATED_NETWORK")
        .env("FSP_CONFIG", s.0.join("ferrospot.toml"))
        .env("FSP_RENDERED_DIR", s.0.join("rendered"))
        .env("FSP_MQTT_INTERNAL_PASS", s.0.join("mqtt-internal.pass"))
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&[out.stdout, out.stderr].concat()).into_owned();
    assert!(out.status.success(), "{log}");
    assert!(!log.contains("refusing to listen"), "{log}");
    assert!(s.0.join("rendered/MMDVM-Host.ini").is_file(), "{log}");
}

#[test]
fn no_config_yet_is_not_an_error() {
    let s = Scratch::new("none", true);
    let (ok, log) = s.render(None);
    assert!(ok, "{log}");
    assert!(log.contains("nothing to render"), "{log}");
    assert!(!s.0.join("rendered").exists());
}

/// A config that parses but fails validation names the field, not the value.
#[test]
fn an_invalid_config_names_the_field_without_its_password() {
    let s = Scratch::new("invalid", true);
    let text = format!(
        "{}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\npassword = \"73737373\"\n",
        EXAMPLE.replace("N0CALL", "nocall")
    );
    let (ok, log) = s.render(Some(&text));
    assert!(!ok, "{log}");
    assert!(log.contains("station.callsign"), "{log}");
    assert!(log.contains("the config on disk is invalid"), "{log}");
    assert!(!log.contains("73737373"), "{log}");
    assert!(!s.0.join("rendered").exists());
}

/// Decision 16: on Linux, a rendered directory on disk is refused before
/// anything is written. Other systems have no `/proc/self/mounts`.
#[cfg(target_os = "linux")]
#[test]
fn refuses_to_write_passwords_to_disk() {
    let s = Scratch::new("disk", false);
    let mounts = std::fs::read_to_string("/proc/self/mounts").unwrap();
    let dir = s.0.canonicalize().unwrap();
    let kind = mounts
        .lines()
        .filter_map(|l| {
            let mut f = l.split(' ');
            let (_, point, kind) = (f.next()?, f.next()?, f.next()?);
            dir.starts_with(point).then_some((point.len(), kind))
        })
        .max_by_key(|(len, _)| *len)
        .map(|(_, kind)| kind);
    if matches!(kind, Some("tmpfs" | "ramfs")) {
        eprintln!("skipped: {} is in memory", dir.display());
        return;
    }
    let (ok, log) = s.render(Some(EXAMPLE));
    assert!(!ok, "{log}");
    assert!(log.contains("not writing passwords to disk"), "{log}");
    assert!(!s.0.join("rendered").exists());
}

/// Server mode renders at startup too. Its failures are errors in the log,
/// and the server still comes up, because the web UI is where they get fixed.
#[test]
fn startup_failures_are_logged_as_errors_and_the_server_still_starts() {
    use std::io::BufRead as _;
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    let s = Scratch::new("serve", true);
    std::fs::write(s.0.join("mqtt-internal.pass"), "internal-pw\n").unwrap();
    for (config, expected) in [
        (
            EXAMPLE.replace("N0CALL", "nocall"),
            "config on disk not applied",
        ),
        // No s6 scan directory here, so every restart fails.
        (EXAMPLE.to_owned(), "service not restarted"),
    ] {
        let path = s.0.join("ferrospot.toml");
        std::fs::write(&path, config).unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_ferrospot"))
            .env("FSP_LISTEN", "127.0.0.1:0")
            .env("FSP_CONFIG", &path)
            .env("FSP_RENDERED_DIR", s.0.join("rendered"))
            .env("FSP_MQTT_INTERNAL_PASS", s.0.join("mqtt-internal.pass"))
            .env("FSP_SERVICE_DIR", s.0.join("no-such-scan-dir"))
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let out = child.stdout.take().unwrap();
        std::thread::spawn(move || {
            for line in std::io::BufReader::new(out).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let deadline = Instant::now() + Duration::from_secs(30);
        let mut log = Vec::new();
        while !log
            .iter()
            .any(|l: &String| l.contains("ferrospot starting"))
        {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(line) => log.push(line),
                Err(_) => break,
            }
        }
        // SIGTERM rather than SIGKILL: a clean exit writes the coverage
        // profile of the startup lines this test is about.
        let _ = rustix::process::kill_process(
            rustix::process::Pid::from_child(&child),
            rustix::process::Signal::TERM,
        );
        let stop = Instant::now() + Duration::from_secs(10);
        while child.try_wait().unwrap().is_none() && Instant::now() < stop {
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
        let log = log.join("\n");
        assert!(log.contains("ferrospot starting"), "{expected}: {log}");
        let line = log.lines().find(|l| l.contains(expected));
        assert!(
            line.is_some_and(|l| l.contains("ERROR")),
            "{expected}: {log}"
        );
        let _ = std::fs::remove_dir_all(s.0.join("rendered"));
    }
}
