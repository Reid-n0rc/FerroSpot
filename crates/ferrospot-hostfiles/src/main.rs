//! `ferrospot-hostfiles`: build, check and publish the `DVRef` host-file set.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::SystemTime;

use anyhow::Context as _;
use clap::{Args, Parser, Subcommand};
use ferrospot_hostfiles::model::{FORMAT, Snapshot, schema_json};
use ferrospot_hostfiles::rfc3339;
use ferrospot_hostfiles::site::{self, Site};
use ferrospot_hostfiles::snapshot::{self, Gates};

#[derive(Debug, Parser)]
#[command(version, about)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Debug, Args)]
struct SiteArgs {
    /// Public base URL of the published site (used in examples).
    #[arg(long)]
    site_url: Option<String>,
    /// Source repository URL (code and issues).
    #[arg(long, default_value = "https://github.com/gx1400/FerroSpot")]
    source_url: String,
}

impl SiteArgs {
    fn options(&self) -> site::Options {
        site::Options {
            site_url: self.site_url.clone(),
            source_url: self.source_url.clone(),
        }
    }
}

#[derive(Debug, Subcommand)]
enum Cmd {
    /// Build the published file set from raw `DVRef` responses
    /// (`<raw>/{ysf,p25,nxdn,m17,urf,dmr_networks}.json`). Exits 1 when a gate fails.
    Build {
        #[arg(long)]
        raw: PathBuf,
        /// Output directory (receives the whole site; existing files are replaced).
        #[arg(long)]
        out: PathBuf,
        /// Previous `reflectors.json`, for the count-drop gate and change detection.
        #[arg(long)]
        previous: Option<PathBuf>,
        /// Where to write the build report (Markdown). Default: `<out>/../report.md`.
        #[arg(long)]
        report: Option<PathBuf>,
        /// Override every list's minimum entry count (fixtures).
        #[arg(long)]
        min_entries: Option<usize>,
        /// Largest allowed count drop versus `--previous` (fraction).
        #[arg(long, default_value_t = 0.25)]
        max_drop: f64,
        /// Largest allowed share of rejected records per list (fraction).
        #[arg(long, default_value_t = 0.05)]
        max_rejected: f64,
        #[command(flatten)]
        site: SiteArgs,
    },
    /// Re-render the file set from an existing `reflectors.json`.
    Render {
        #[arg(long)]
        snapshot: PathBuf,
        #[arg(long)]
        out: PathBuf,
        #[command(flatten)]
        site: SiteArgs,
    },
    /// Print the JSON Schema of `reflectors.json`.
    Schema,
}

fn write(path: &Path, text: &str) -> anyhow::Result<()> {
    // Write beside, then rename: readers never see a half-written file.
    let tmp = path.with_file_name(format!(
        ".{}.tmp",
        path.file_name().unwrap_or_default().to_string_lossy()
    ));
    std::fs::write(&tmp, text).with_context(|| format!("writing {}", tmp.display()))?;
    std::fs::rename(&tmp, path).with_context(|| format!("renaming to {}", path.display()))
}

fn write_site(site: &Site, out: &Path) -> anyhow::Result<()> {
    std::fs::create_dir_all(out)?;
    for (name, body) in &site.files {
        write(&out.join(name), body)?;
    }
    Ok(())
}

fn summary(site: &Site) -> String {
    let mut s = String::from("\n| File | Entries | Left out |\n|---|---:|---|\n");
    for r in &site.rendered {
        let left: Vec<String> = r
            .skipped
            .iter()
            .take(5)
            .map(|(d, why)| format!("`{d}` {why}"))
            .collect();
        let more = r.skipped.len().saturating_sub(5);
        let _ = writeln!(
            s,
            "| {} | {} | {}{} |",
            r.name,
            r.kept,
            if left.is_empty() {
                "—".into()
            } else {
                left.join(", ")
            },
            if more > 0 {
                format!(" and {more} more")
            } else {
                String::new()
            }
        );
    }
    let _ = writeln!(s, "\nSite hash `{}`.", &site.site_hash[..16]);
    s
}

fn read_snapshot(path: &Path) -> anyhow::Result<Snapshot> {
    let s: Snapshot = serde_json::from_slice(
        &std::fs::read(path).with_context(|| format!("reading {}", path.display()))?,
    )
    .with_context(|| format!("parsing {}", path.display()))?;
    anyhow::ensure!(
        s.format == FORMAT,
        "snapshot format {} is not supported (expected {FORMAT})",
        s.format
    );
    Ok(s)
}

fn run() -> anyhow::Result<ExitCode> {
    match Cli::parse().cmd {
        Cmd::Build {
            raw,
            out,
            previous,
            report,
            min_entries,
            max_drop,
            max_rejected,
            site,
        } => {
            let prev = previous.as_deref().map(read_snapshot).transpose()?;
            let gates = Gates {
                min_entries,
                max_drop,
                max_rejected,
            };
            let outcome = snapshot::build(&raw, prev.as_ref(), &gates, &rfc3339(SystemTime::now()));
            let mut text = outcome.report;
            if let Some(s) = &outcome.snapshot {
                let built = site::build(s, &site.options());
                write_site(&built, &out)?;
                text.push_str(&summary(&built));
            }
            let report = report.unwrap_or_else(|| {
                out.parent()
                    .unwrap_or_else(|| Path::new("."))
                    .join("report.md")
            });
            write(&report, &text)?;
            print!("{text}");
            Ok(if outcome.failures.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Cmd::Render {
            snapshot,
            out,
            site,
        } => {
            let s = read_snapshot(&snapshot)?;
            let built = site::build(&s, &site.options());
            write_site(&built, &out)?;
            print!("{}", summary(&built));
            Ok(ExitCode::SUCCESS)
        }
        Cmd::Schema => {
            print!("{}", schema_json());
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
