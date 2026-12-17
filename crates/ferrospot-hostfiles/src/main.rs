//! `ferrospot-hostfiles`: build, check and render the `DVRef` host-file snapshot.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::SystemTime;

use anyhow::Context as _;
use clap::{Parser, Subcommand};
use ferrospot_hostfiles::model::Snapshot;
use ferrospot_hostfiles::snapshot::{self, Gates};
use ferrospot_hostfiles::{render, rfc3339};

#[derive(Debug, Parser)]
#[command(version, about)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Debug, Subcommand)]
enum Cmd {
    /// Build `reflectors.json` + rendered files from raw `DVRef` responses
    /// (`<raw>/{ysf,p25,nxdn,m17,urf,dmr_networks}.json`). Exits 1 when a gate fails.
    Build {
        #[arg(long)]
        raw: PathBuf,
        #[arg(long)]
        out: PathBuf,
        /// Previous `reflectors.json`, for the count-drop gate and change detection.
        #[arg(long)]
        previous: Option<PathBuf>,
        /// Override every list's minimum entry count (fixtures).
        #[arg(long)]
        min_entries: Option<usize>,
        /// Largest allowed count drop versus `--previous` (fraction).
        #[arg(long, default_value_t = 0.25)]
        max_drop: f64,
        /// Largest allowed share of rejected records per list (fraction).
        #[arg(long, default_value_t = 0.05)]
        max_rejected: f64,
    },
    /// Render the per-gateway files from an existing `reflectors.json`.
    Render {
        #[arg(long)]
        snapshot: PathBuf,
        #[arg(long)]
        out: PathBuf,
    },
    /// Print the JSON Schema of `reflectors.json`.
    Schema,
}

fn write(path: &Path, text: &str) -> anyhow::Result<()> {
    // Write beside, then rename: readers never see a half-written file.
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).with_context(|| format!("writing {}", tmp.display()))?;
    std::fs::rename(&tmp, path).with_context(|| format!("renaming to {}", path.display()))
}

fn render_all(s: &Snapshot, out: &Path) -> anyhow::Result<Vec<(String, &'static str)>> {
    std::fs::create_dir_all(out)?;
    let (ysf, skipped) = render::ysf_hosts_json(s);
    write(&out.join("YSFHosts.json"), &ysf)?;
    write(&out.join("ATTRIBUTION.txt"), &render::attribution(s))?;
    write(&out.join("GENERATED_AT"), &format!("{}\n", s.generated_at))?;
    Ok(skipped)
}

fn schema() -> String {
    let mut s =
        serde_json::to_string_pretty(&schemars::schema_for!(Snapshot)).expect("schema serialises");
    s.push('\n');
    s
}

fn run() -> anyhow::Result<ExitCode> {
    match Cli::parse().cmd {
        Cmd::Build {
            raw,
            out,
            previous,
            min_entries,
            max_drop,
            max_rejected,
        } => {
            let prev: Option<Snapshot> = match &previous {
                Some(p) => Some(
                    serde_json::from_slice(
                        &std::fs::read(p).with_context(|| format!("reading {}", p.display()))?,
                    )
                    .with_context(|| format!("parsing {}", p.display()))?,
                ),
                None => None,
            };
            let gates = Gates {
                min_entries,
                max_drop,
                max_rejected,
            };
            let outcome = snapshot::build(&raw, prev.as_ref(), &gates, &rfc3339(SystemTime::now()));
            let mut report = outcome.report;
            std::fs::create_dir_all(&out)?;
            if let Some(s) = &outcome.snapshot {
                let mut json = serde_json::to_string_pretty(s)?;
                json.push('\n');
                write(&out.join("reflectors.json"), &json)?;
                write(&out.join("reflectors.schema.json"), &schema())?;
                let skipped = render_all(s, &out)?;
                let ysf_total = s.lists.ysf.as_ref().map_or(0, |l| l.count);
                let _ = write!(
                    report,
                    "\nYSFHosts.json: {} reflectors ({} left out for YSFGateway",
                    ysf_total - skipped.len(),
                    skipped.len()
                );
                if skipped.is_empty() {
                    report.push_str(").\n");
                } else {
                    let list: Vec<String> = skipped
                        .iter()
                        .take(10)
                        .map(|(d, r)| format!("`{d}` {r}"))
                        .collect();
                    let _ = writeln!(report, ": {}).", list.join(", "));
                }
            }
            write(&out.join("report.md"), &report)?;
            print!("{report}");
            Ok(if outcome.failures.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Cmd::Render { snapshot, out } => {
            let s: Snapshot = serde_json::from_slice(&std::fs::read(&snapshot)?)
                .with_context(|| format!("parsing {}", snapshot.display()))?;
            anyhow::ensure!(
                s.format == ferrospot_hostfiles::model::FORMAT,
                "snapshot format {} is not supported (expected {})",
                s.format,
                ferrospot_hostfiles::model::FORMAT
            );
            let skipped = render_all(&s, &out)?;
            eprintln!(
                "rendered into {} ({} YSF reflectors left out)",
                out.display(),
                skipped.len()
            );
            Ok(ExitCode::SUCCESS)
        }
        Cmd::Schema => {
            print!("{}", schema());
            Ok(ExitCode::SUCCESS)
        }
    }
}

fn main() -> ExitCode {
    run().unwrap_or_else(|e| {
        eprintln!("error: {e:#}");
        ExitCode::from(2)
    })
}
