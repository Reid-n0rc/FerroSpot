//! Apply a config: validate, render every INI, write only what changed, and
//! restart only the services whose files changed (FR-7).
//!
//! Nothing is written unless the whole config validates and renders. Files
//! are written atomically (temp file + rename) with mode 0600, because the
//! rendered INI files and the config hold network and broker passwords.

use std::collections::BTreeSet;
use std::io::Write as _;
use std::os::unix::fs::{OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::process::Command;

use ferrospot_config::render::{self, Runtime};
use ferrospot_config::{LoadError, ValidationError};
use serde::Serialize;

/// Files this module manages in the rendered directory, and the s6 service
/// that reads each one. Listed in restart order: the broker first.
const MANAGED: &[(&str, &str)] = &[
    ("mqtt-mode", "mosquitto"),
    ("MMDVM-Host.ini", "mmdvm-host"),
    ("DMRGateway.ini", "dmrgateway"),
    ("YSFGateway.ini", "ysfgateway"),
];

/// Where config and rendered files live, and how to reach the broker.
#[derive(Debug, Clone)]
pub struct Paths {
    pub config: PathBuf,
    pub rendered_dir: PathBuf,
    /// Password file of the internal broker account (written by the
    /// mosquitto service on first start).
    pub mqtt_internal_pass: PathBuf,
    /// Embedded broker port (`FSP_MQTT_PORT`).
    pub embedded_mqtt_port: u16,
}

/// Restarts supervised services.
pub trait Services: Send + Sync + std::fmt::Debug {
    fn restart(&self, service: &str) -> Result<(), String>;
}

/// s6-overlay: `s6-svc -r <scan dir>/<service>`.
#[derive(Debug, Clone)]
pub struct S6 {
    pub scan_dir: PathBuf,
}

impl Services for S6 {
    fn restart(&self, service: &str) -> Result<(), String> {
        let dir = self.scan_dir.join(service);
        let out = Command::new("s6-svc")
            .arg("-r")
            .arg(&dir)
            .output()
            .map_err(|e| format!("s6-svc: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "s6-svc -r {}: {}",
                dir.display(),
                String::from_utf8_lossy(&out.stderr).trim()
            ))
        }
    }
}

/// What an apply did.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct Report {
    /// Whether the config file itself changed.
    pub config_changed: bool,
    /// Rendered files written or removed.
    pub changed: Vec<String>,
    /// Services restarted.
    pub restarted: Vec<String>,
    /// Restart failures (the files are written; the service picks them up
    /// on its next start).
    pub restart_errors: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ApplyError {
    #[error("invalid config")]
    Invalid(Vec<ValidationError>),
    #[error("cannot render config: {0}")]
    Render(String),
    #[error("{0}")]
    Io(String),
}

impl From<LoadError> for ApplyError {
    fn from(e: LoadError) -> Self {
        match e {
            LoadError::Invalid(errors) => Self::Invalid(errors),
            e @ LoadError::Parse(_) => Self::Invalid(vec![ValidationError {
                path: String::new(),
                message: e.to_string(),
            }]),
        }
    }
}

fn io_err(what: &str, path: &Path, e: &std::io::Error) -> ApplyError {
    ApplyError::Io(format!("{what} {}: {e}", path.display()))
}

/// Write `contents` to `path` atomically with mode 0600.
fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), ApplyError> {
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(dir).map_err(|e| io_err("creating", dir, &e))?;
    let name = path
        .file_name()
        .map_or_else(Default::default, |n| n.to_string_lossy());
    let tmp = dir.join(format!(".{name}.tmp-{}", std::process::id()));
    let result = (|| {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(contents)?;
        f.sync_all()?;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
        std::fs::rename(&tmp, path)
    })();
    result.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        io_err("writing", path, &e)
    })
}

fn read_opt(path: &Path) -> Option<Vec<u8>> {
    std::fs::read(path).ok()
}

/// Validate and render `text` without touching anything. Returns the
/// desired contents of every managed file (`None` = file must not exist).
fn plan(text: &str, paths: &Paths) -> Result<Vec<(&'static str, Option<String>)>, ApplyError> {
    let config = ferrospot_config::load_toml(text)?;
    let embedded = render::embedded_broker_enabled(&config);
    let password = if embedded {
        std::fs::read_to_string(&paths.mqtt_internal_pass)
            .map_err(|e| io_err("reading", &paths.mqtt_internal_pass, &e))?
            .trim()
            .to_owned()
    } else {
        String::new()
    };
    let mut rt = Runtime::new(password);
    rt.embedded_mqtt_port = paths.embedded_mqtt_port;
    let files = render::render_all(&config, &rt).map_err(|e| ApplyError::Render(e.to_string()))?;

    Ok(MANAGED
        .iter()
        .map(|(name, _)| {
            let desired = if *name == "mqtt-mode" {
                Some(if embedded { "embedded\n" } else { "external\n" }.to_owned())
            } else {
                files
                    .iter()
                    .find(|f| f.name == *name)
                    .map(|f| f.contents.clone())
            };
            (*name, desired)
        })
        .collect())
}

/// Bring the rendered directory in line with the plan and restart services
/// whose files changed.
fn sync_rendered(
    desired: Vec<(&'static str, Option<String>)>,
    paths: &Paths,
    services: &dyn Services,
    report: &mut Report,
) -> Result<(), ApplyError> {
    let mut to_restart = BTreeSet::new();
    for (name, want) in desired {
        let path = paths.rendered_dir.join(name);
        let have = read_opt(&path);
        match (have, want) {
            (Some(have), Some(want)) if have == want.as_bytes() => continue,
            (_, Some(want)) => write_atomic(&path, want.as_bytes())?,
            (Some(_), None) => {
                std::fs::remove_file(&path).map_err(|e| io_err("removing", &path, &e))?;
            }
            (None, None) => continue,
        }
        report.changed.push(name.to_owned());
        to_restart.insert(name);
    }
    // Restart in MANAGED order (broker first).
    for (name, service) in MANAGED {
        if to_restart.contains(name) {
            match services.restart(service) {
                Ok(()) => report.restarted.push((*service).to_owned()),
                Err(e) => report.restart_errors.push(e),
            }
        }
    }
    Ok(())
}

/// Apply a new config document: validate, render, write, restart.
pub fn apply(text: &str, paths: &Paths, services: &dyn Services) -> Result<Report, ApplyError> {
    let desired = plan(text, paths)?;
    let mut report = Report::default();
    if read_opt(&paths.config).as_deref() != Some(text.as_bytes()) {
        write_atomic(&paths.config, text.as_bytes())?;
        report.config_changed = true;
    }
    sync_rendered(desired, paths, services, &mut report)?;
    Ok(report)
}

/// Where the dashboard feed should connect, from the config on disk.
/// `None` without a valid config.
pub fn broker_target(paths: &Paths) -> Option<crate::feed::BrokerTarget> {
    let text = std::fs::read_to_string(&paths.config).ok()?;
    let config = ferrospot_config::load_toml(&text).ok()?;
    let password = std::fs::read_to_string(&paths.mqtt_internal_pass)
        .ok()
        .map(|p| p.trim().to_owned());
    Some(crate::feed::BrokerTarget::from_config(
        &config.mqtt,
        paths.embedded_mqtt_port,
        password,
    ))
}

/// Re-render from the config file on disk (at startup, or after a hand
/// edit). `Ok(None)` when there is no config file yet.
pub fn reconcile(paths: &Paths, services: &dyn Services) -> Result<Option<Report>, ApplyError> {
    let text = match std::fs::read_to_string(&paths.config) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_err("reading", &paths.config, &e)),
    };
    let desired = plan(&text, paths)?;
    let mut report = Report::default();
    sync_rendered(desired, paths, services, &mut report)?;
    Ok(Some(report))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::Mutex;

    pub(crate) const EXAMPLE: &str = include_str!("../../../examples/ferrospot.toml");

    /// Records restarts instead of running s6-svc.
    #[derive(Debug, Default)]
    pub(crate) struct Recorder {
        pub restarted: Mutex<Vec<String>>,
        pub fail: Option<&'static str>,
    }

    impl Services for Recorder {
        fn restart(&self, service: &str) -> Result<(), String> {
            if self.fail == Some(service) {
                return Err(format!("{service}: down"));
            }
            self.restarted.lock().unwrap().push(service.to_owned());
            Ok(())
        }
    }

    /// A fresh temporary directory layout, removed on drop.
    pub(crate) struct TempLayout {
        pub root: PathBuf,
        pub paths: Paths,
    }

    impl TempLayout {
        pub(crate) fn new(tag: &str) -> Self {
            static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let root =
                std::env::temp_dir().join(format!("fsp-apply-{tag}-{}-{n}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(root.join("secrets")).unwrap();
            std::fs::write(root.join("secrets/mqtt-internal.pass"), "internal-pw\n").unwrap();
            let paths = Paths {
                config: root.join("config/ferrospot.toml"),
                rendered_dir: root.join("rendered"),
                mqtt_internal_pass: root.join("secrets/mqtt-internal.pass"),
                embedded_mqtt_port: 1883,
            };
            Self { root, paths }
        }
    }

    impl Drop for TempLayout {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    fn mode(path: &Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn first_apply_writes_everything_and_restarts_in_order() {
        let t = TempLayout::new("first");
        let svc = Recorder::default();
        let r = apply(EXAMPLE, &t.paths, &svc).unwrap();
        assert!(r.config_changed);
        assert_eq!(
            r.changed,
            [
                "mqtt-mode",
                "MMDVM-Host.ini",
                "DMRGateway.ini",
                "YSFGateway.ini"
            ]
        );
        assert_eq!(
            *svc.restarted.lock().unwrap(),
            ["mosquitto", "mmdvm-host", "dmrgateway", "ysfgateway"]
        );
        assert_eq!(mode(&t.paths.config), 0o600);
        let ini = t.paths.rendered_dir.join("MMDVM-Host.ini");
        assert_eq!(mode(&ini), 0o600);
        assert!(
            std::fs::read_to_string(ini)
                .unwrap()
                .contains("Password=internal-pw")
        );
    }

    #[test]
    fn unchanged_apply_restarts_nothing() {
        let t = TempLayout::new("same");
        apply(EXAMPLE, &t.paths, &Recorder::default()).unwrap();
        let svc = Recorder::default();
        let r = apply(EXAMPLE, &t.paths, &svc).unwrap();
        assert_eq!(r, Report::default());
        assert!(svc.restarted.lock().unwrap().is_empty());
    }

    #[test]
    fn ysf_only_change_restarts_only_ysfgateway() {
        let t = TempLayout::new("ysf");
        apply(EXAMPLE, &t.paths, &Recorder::default()).unwrap();
        let changed = EXAMPLE.replace(
            "[ysf]\nenabled = true\n",
            "[ysf]\nenabled = true\nstartup = \"FCS00120\"\n",
        );
        assert_ne!(changed, EXAMPLE);
        let svc = Recorder::default();
        let r = apply(&changed, &t.paths, &svc).unwrap();
        assert_eq!(r.changed, ["YSFGateway.ini"]);
        assert_eq!(*svc.restarted.lock().unwrap(), ["ysfgateway"]);
    }

    #[test]
    fn disabling_a_mode_removes_its_ini() {
        let t = TempLayout::new("disable");
        apply(EXAMPLE, &t.paths, &Recorder::default()).unwrap();
        let no_ysf = EXAMPLE.replace("[ysf]\nenabled = true\n", "[ysf]\nenabled = false\n");
        let svc = Recorder::default();
        let r = apply(&no_ysf, &t.paths, &svc).unwrap();
        assert!(r.changed.contains(&"YSFGateway.ini".to_owned()));
        assert!(!t.paths.rendered_dir.join("YSFGateway.ini").exists());
        assert!(
            svc.restarted
                .lock()
                .unwrap()
                .contains(&"ysfgateway".to_owned())
        );
    }

    #[test]
    fn invalid_config_writes_nothing() {
        let t = TempLayout::new("invalid");
        let bad = EXAMPLE.replace("N0CALL", "nocall");
        let svc = Recorder::default();
        match apply(&bad, &t.paths, &svc) {
            Err(ApplyError::Invalid(e)) => assert_eq!(e[0].path, "station.callsign"),
            other => panic!("expected Invalid, got {other:?}"),
        }
        assert!(!t.paths.config.exists());
        assert!(!t.paths.rendered_dir.exists());
        assert!(svc.restarted.lock().unwrap().is_empty());
    }

    #[test]
    fn restart_failure_is_reported_not_fatal() {
        let t = TempLayout::new("fail");
        let svc = Recorder {
            fail: Some("dmrgateway"),
            ..Recorder::default()
        };
        let r = apply(EXAMPLE, &t.paths, &svc).unwrap();
        assert_eq!(r.restart_errors, ["dmrgateway: down"]);
        assert!(t.paths.rendered_dir.join("DMRGateway.ini").exists());
    }

    #[test]
    fn reconcile_renders_from_disk() {
        let t = TempLayout::new("reconcile");
        assert_eq!(reconcile(&t.paths, &Recorder::default()).unwrap(), None);
        std::fs::create_dir_all(t.paths.config.parent().unwrap()).unwrap();
        std::fs::write(&t.paths.config, EXAMPLE).unwrap();
        let r = reconcile(&t.paths, &Recorder::default()).unwrap().unwrap();
        assert!(!r.config_changed);
        assert_eq!(r.changed.len(), 4);
    }

    #[test]
    fn external_broker_needs_no_internal_password() {
        let t = TempLayout::new("external");
        std::fs::remove_file(&t.paths.mqtt_internal_pass).unwrap();
        let ext = format!("{EXAMPLE}\n[mqtt]\nmode = \"external\"\nhost = \"broker.lan\"\n");
        let r = apply(&ext, &t.paths, &Recorder::default()).unwrap();
        assert!(r.changed.contains(&"mqtt-mode".to_owned()));
        assert_eq!(
            std::fs::read_to_string(t.paths.rendered_dir.join("mqtt-mode")).unwrap(),
            "external\n"
        );
    }
}
