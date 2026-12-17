//! `--render-only`, run as the image runs it: as a process of its own.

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
