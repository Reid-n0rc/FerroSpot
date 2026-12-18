//! Error paths of the in-memory rendered directory (decision 16).

use std::os::unix::fs::PermissionsExt as _;
use std::path::Path;

use super::tests::{EXAMPLE, Recorder, TempLayout};
use super::{
    ApplyError, Paths, apply, check_in_memory, is_managed_name, reconcile, remove_legacy_rendered,
    resolve,
};

/// Root ignores directory modes, so a permission test proves nothing there.
fn is_root(dir: &Path) -> bool {
    let probe = dir.join(".probe");
    let writable = std::fs::write(&probe, "").is_ok();
    let _ = std::fs::remove_file(&probe);
    writable
}

#[test]
fn writes_nothing_if_the_rendered_dir_cannot_be_created() {
    let t = TempLayout::new("dir-blocked");
    let parent = t.root.join("locked");
    std::fs::create_dir(&parent).unwrap();
    std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o500)).unwrap();
    if is_root(&parent) {
        return;
    }
    let paths = Paths {
        rendered_dir: parent.join("rendered"),
        ..t.paths.clone()
    };
    let svc = Recorder::default();
    let err = apply(EXAMPLE, &paths, &svc).unwrap_err();
    assert!(
        matches!(&err, ApplyError::Io(m) if m.starts_with("creating ")),
        "{err}"
    );
    assert!(!paths.config.exists());

    std::fs::create_dir_all(paths.config.parent().unwrap()).unwrap();
    std::fs::write(&paths.config, EXAMPLE).unwrap();
    let err = reconcile(&paths, &svc).unwrap_err();
    assert!(
        matches!(&err, ApplyError::Io(m) if m.starts_with("creating ")),
        "{err}"
    );
    assert!(svc.restarted.lock().unwrap().is_empty());
    std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o700)).unwrap();
}

#[test]
fn recognises_only_its_own_files_and_temp_files() {
    for name in [
        "mqtt-mode",
        "MMDVM-Host.ini",
        ".MMDVM-Host.ini.tmp-1",
        ".mqtt-mode.tmp-",
    ] {
        assert!(is_managed_name(name), "{name}");
    }
    for name in [
        ".MMDVM-Host.ini",
        "MMDVM-Host.ini.tmp-1",
        ".MMDVM-Host.ini.bak",
        "mmdvm-host.ini",
        "MMDVM-Host.ini~",
        "",
    ] {
        assert!(!is_managed_name(name), "{name}");
    }
}

#[test]
fn leaves_a_legacy_path_alone_if_it_is_a_file() {
    let t = TempLayout::new("legacy-file");
    let legacy = t.root.join("old");
    std::fs::write(&legacy, "Password=x").unwrap();
    remove_legacy_rendered(&legacy, &t.paths.rendered_dir);
    assert!(legacy.is_file());
}

#[test]
fn keeps_going_if_old_files_cannot_be_removed_or_listed() {
    let t = TempLayout::new("legacy-ro");
    let legacy = t.root.join("old");
    std::fs::create_dir(&legacy).unwrap();
    std::fs::write(legacy.join("MMDVM-Host.ini"), "Password=x").unwrap();
    std::fs::set_permissions(&legacy, std::fs::Permissions::from_mode(0o500)).unwrap();
    if is_root(&legacy) {
        // Root ignores the modes: the file and the empty directory go.
        remove_legacy_rendered(&legacy, &t.paths.rendered_dir);
        assert!(!legacy.exists());
        return;
    }
    for mode in [0o500, 0o000] {
        std::fs::set_permissions(&legacy, std::fs::Permissions::from_mode(mode)).unwrap();
        remove_legacy_rendered(&legacy, &t.paths.rendered_dir);
        std::fs::set_permissions(&legacy, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(legacy.join("MMDVM-Host.ini").exists(), "{mode:o}");
    }
}

#[test]
fn ramfs_counts_as_memory_and_an_unknown_mount_does_not() {
    let dir = Path::new("/run/ferrospot/rendered");
    assert!(check_in_memory("ramfs /run/ferrospot ramfs rw 0 0\n", dir).is_ok());
    let err = check_in_memory("tmpfs /tmp tmpfs rw 0 0\n", dir)
        .unwrap_err()
        .to_string();
    assert!(err.contains("an unknown filesystem"), "{err}");
}

#[test]
fn resolve_keeps_a_path_with_no_existing_part() {
    let path = Path::new("fsp-no-such-dir/rendered");
    assert_eq!(resolve(path), path);
}
