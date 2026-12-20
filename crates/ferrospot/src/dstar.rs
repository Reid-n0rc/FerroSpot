//! D-Star (decision 77): the host files `DStarGateway` reads, written from
//! the `DVRef` snapshot by `ferrospot --dstar-hosts <dir>`, which the
//! `dstargateway` service runs before it starts the gateway.

use std::path::Path;

use anyhow::Context as _;
use ferrospot_config::dstar_hosts::{
    DCS_HOSTS_FILE, DEXTRA_HOSTS_FILE, REFLECTORS_FILE, from_reflectors_json,
};

/// Write `DExtra_Hosts.txt` and `DCS_Hosts.txt` into `out_dir` from
/// `reflectors.json` in `hostfiles_dir`. Each file is written next to its
/// destination and renamed into place, so the gateway never reads half a
/// file. Returns the number of entries in each.
pub fn write_hosts(hostfiles_dir: &Path, out_dir: &Path) -> anyhow::Result<(usize, usize)> {
    let src = hostfiles_dir.join(REFLECTORS_FILE);
    let text = std::fs::read_to_string(&src)
        .with_context(|| format!("no reflector snapshot at {}", src.display()))?;
    let hosts =
        from_reflectors_json(&text).map_err(|why| anyhow::anyhow!("{}: {why}", src.display()))?;
    std::fs::create_dir_all(out_dir).with_context(|| format!("creating {}", out_dir.display()))?;
    for (name, body) in [
        (DEXTRA_HOSTS_FILE, &hosts.dextra),
        (DCS_HOSTS_FILE, &hosts.dcs),
    ] {
        let dest = out_dir.join(name);
        let tmp = out_dir.join(format!(".{name}.tmp"));
        std::fs::write(&tmp, body).with_context(|| format!("writing {}", tmp.display()))?;
        std::fs::rename(&tmp, &dest).with_context(|| format!("replacing {}", dest.display()))?;
    }
    Ok((hosts.dextra_count, hosts.dcs_count))
}

/// `--dstar-hosts`: [`write_hosts`], with one line for the service log.
pub fn hosts_cli(hostfiles_dir: &Path, out_dir: &Path) -> anyhow::Result<()> {
    let (dextra, dcs) = write_hosts(hostfiles_dir, out_dir)?;
    let msg = format!("D-Star host files: {dextra} DExtra (XRF), {dcs} DCS reflectors");
    tracing::info!("{msg}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apply::tests::TempLayout;

    const SNAPSHOT: &str = r#"{"lists": {"urf": {"entries": [
        {"designator": "757", "ipv4": "192.0.2.7", "modes": ["D-Star (DExtra)", "D-Star (DCS)"]}
    ]}}}"#;

    #[test]
    fn writes_both_files_from_the_snapshot() {
        let t = TempLayout::new("dstar-hosts");
        let dir = &t.root;
        std::fs::write(dir.join(REFLECTORS_FILE), SNAPSHOT).unwrap();
        let out = dir.join("hosts");
        assert_eq!(write_hosts(dir, &out).unwrap(), (1, 1));
        let dextra = std::fs::read_to_string(out.join(DEXTRA_HOSTS_FILE)).unwrap();
        assert!(dextra.ends_with("XRF757\t192.0.2.7\n"), "{dextra}");
        let dcs = std::fs::read_to_string(out.join(DCS_HOSTS_FILE)).unwrap();
        assert!(dcs.ends_with("DCS757\t192.0.2.7\n"), "{dcs}");
        // Again over the old files.
        hosts_cli(dir, &out).unwrap();
        assert_eq!(
            std::fs::read_dir(&out).unwrap().count(),
            2,
            "no temp file left"
        );
    }

    #[test]
    fn a_missing_or_bad_snapshot_is_an_error() {
        let t = TempLayout::new("dstar-hosts-bad");
        let dir = &t.root;
        let out = dir.join("hosts");
        let e = write_hosts(dir, &out).unwrap_err().to_string();
        assert!(e.starts_with("no reflector snapshot"), "{e}");
        std::fs::write(dir.join(REFLECTORS_FILE), "{}").unwrap();
        let e = write_hosts(dir, &out).unwrap_err().to_string();
        assert!(e.ends_with("no lists.urf.entries"), "{e}");
        // An output path that is a file can't be a directory.
        std::fs::write(dir.join(REFLECTORS_FILE), SNAPSHOT).unwrap();
        let blocker = dir.join("file");
        std::fs::write(&blocker, "").unwrap();
        let e = write_hosts(dir, &blocker).unwrap_err().to_string();
        assert!(e.starts_with("creating"), "{e}");
    }
}
