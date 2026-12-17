//! `ferrospot-sim`: generate, replay and check simulated hotspot traffic.

use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context as _, bail};
use clap::{Args, Parser, Subcommand};
use ferrospot_sim::capture::{self, Event};
use ferrospot_sim::modem;
use ferrospot_sim::publish::{self, Target};
use ferrospot_sim::scenario::{self, Scenario};
use ferrospot_sim::schema::Schema;
use tracing_subscriber::EnvFilter;

#[derive(Debug, Parser)]
#[command(version, about)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Debug, Subcommand)]
enum Cmd {
    /// Publish generated traffic continuously (the dev/test simulator).
    Run {
        #[command(flatten)]
        broker: Broker,
        /// Random seed (same seed = same traffic).
        #[arg(long, default_value_t = 1)]
        seed: u64,
        /// Seconds to wait before the first message, so subscribers that
        /// start alongside (the dashboard feed) see the startup messages,
        /// which the real services publish only once.
        #[arg(long, default_value_t = 3.0)]
        start_delay: f64,
    },
    /// Publish a capture file in real time.
    Replay {
        #[command(flatten)]
        broker: Broker,
        capture: PathBuf,
        /// Start over at the end, forever.
        #[arg(long = "loop")]
        repeat: bool,
    },
    /// Write a generated scenario to a capture file (or stdout with `-`).
    Generate {
        #[arg(long, default_value_t = 1)]
        seed: u64,
        /// Length in seconds.
        #[arg(long, default_value_t = 600.0)]
        seconds: f64,
        #[arg(default_value = "-")]
        out: PathBuf,
    },
    /// Check every MQTT record of a capture against upstream schema files.
    Check {
        capture: PathBuf,
        /// `<service>=<schema.json>`, e.g. `mmdvm-host=upstream/MMDVMHost/schema.json`.
        #[arg(long = "schema", required = true)]
        schemas: Vec<String>,
    },
    /// Act as an MMDVM modem, for running MMDVM-Host without hardware.
    Modem(modem::Options),
}

#[derive(Debug, Args)]
struct Broker {
    #[arg(long, env = "FSP_SIM_HOST", default_value = "127.0.0.1")]
    host: String,
    #[arg(long, env = "FSP_MQTT_PORT", default_value_t = 1883)]
    port: u16,
    #[arg(long, env = "FSP_SIM_USER", default_value = "fsp-internal")]
    user: String,
    /// File holding the password (waited for up to 60 s at startup).
    #[arg(long, env = "FSP_SIM_PASSWORD_FILE")]
    password_file: Option<PathBuf>,
    /// Topic prefix (no trailing `/`).
    #[arg(long, env = "FSP_SIM_PREFIX", default_value = "")]
    prefix: String,
    /// Playback speed multiplier.
    #[arg(long, default_value_t = 1.0)]
    speed: f64,
}

impl Broker {
    async fn target(&self) -> anyhow::Result<Target> {
        let credentials = match &self.password_file {
            Some(path) => Some((self.user.clone(), wait_for_password(path).await?)),
            None => None,
        };
        Ok(Target {
            host: self.host.clone(),
            port: self.port,
            credentials,
            prefix: self.prefix.trim_end_matches('/').to_owned(),
            speed: self.speed,
            modem_info: None,
        })
    }
}

/// The broker's service starts concurrently and writes the password file.
async fn wait_for_password(path: &Path) -> anyhow::Result<String> {
    for _ in 0..60 {
        if let Ok(text) = std::fs::read_to_string(path) {
            let pass = text.trim().to_owned();
            if !pass.is_empty() {
                return Ok(pass);
            }
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    bail!("password file {} not readable after 60 s", path.display())
}

fn read_capture(path: &Path) -> anyhow::Result<Vec<capture::Record>> {
    let file = File::open(path).with_context(|| format!("opening {}", path.display()))?;
    capture::read(BufReader::new(file)).with_context(|| format!("reading {}", path.display()))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    match Cli::parse().cmd {
        Cmd::Modem(options) => tokio::task::spawn_blocking(|| modem::run(options)).await?,
        Cmd::Run {
            broker,
            seed,
            start_delay,
        } => {
            let mut target = broker.target().await?;
            // Answer the dashboard's `modem` command like MMDVM-Host does.
            target.modem_info = Some(scenario::modem_info());
            tokio::time::sleep(Duration::from_secs_f64(start_delay.max(0.0))).await;
            tracing::info!(?target, seed, "simulating hotspot traffic");
            publish::run(&target, Scenario::new(seed)).await
        }
        Cmd::Replay {
            broker,
            capture,
            repeat,
        } => {
            let records = read_capture(&capture)?;
            anyhow::ensure!(!records.is_empty(), "capture is empty");
            let target = broker.target().await?;
            tracing::info!(?target, records = records.len(), repeat, "replaying");
            loop {
                publish::run(&target, records.iter().cloned()).await?;
                if !repeat {
                    return Ok(());
                }
            }
        }
        Cmd::Generate { seed, seconds, out } => {
            let records = scenario::generate(seed, seconds);
            if out.as_os_str() == "-" {
                capture::write(std::io::stdout().lock(), &records)?;
            } else {
                capture::write(File::create(&out)?, &records)?;
                eprintln!("{} records written to {}", records.len(), out.display());
            }
            Ok(())
        }
        Cmd::Check { capture, schemas } => {
            let mut by_service = std::collections::BTreeMap::new();
            for spec in &schemas {
                let (service, path) = spec
                    .split_once('=')
                    .with_context(|| format!("--schema {spec}: expected <service>=<path>"))?;
                let text =
                    std::fs::read_to_string(path).with_context(|| format!("reading {path}"))?;
                by_service.insert(service.to_owned(), Schema::parse(&text)?);
            }
            let mut problems = 0_usize;
            let records = read_capture(&capture)?;
            for (i, rec) in records.iter().enumerate() {
                let Event::Mqtt { topic, payload } = &rec.event;
                let service = topic.strip_suffix("/json").unwrap_or(topic);
                let Some(schema) = by_service.get(service) else {
                    continue;
                };
                for e in schema.check(payload) {
                    problems += 1;
                    println!("record {} (t={}, {topic}): {e}", i + 1, rec.t);
                }
            }
            println!("{} records, {problems} problems", records.len());
            if problems > 0 {
                bail!("capture does not conform");
            }
            Ok(())
        }
    }
}
