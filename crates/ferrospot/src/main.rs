//! `ferrospot`: config API and web UI server.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context as _;
use clap::Parser;
use tokio::signal::unix::{Signal, SignalKind, signal};
use tracing_subscriber::EnvFilter;

mod app;
mod apply;
mod feed;
mod host;
mod supervise;

/// FerroSpot config API and dashboard server.
#[derive(Debug, Parser)]
#[command(version, about)]
struct Args {
    /// Address to listen on. Defaults to loopback: there is no
    /// authentication yet, so don't expose it to the LAN.
    #[arg(long, env = "FSP_LISTEN", default_value = "127.0.0.1:8080")]
    listen: SocketAddr,

    /// Path to the source-of-truth config file.
    #[arg(long, env = "FSP_CONFIG", default_value = "/config/ferrospot.toml")]
    config: PathBuf,

    /// Directory the services read their rendered INI files from. They hold
    /// passwords, so it must be on a tmpfs (decision 16).
    #[arg(
        long,
        env = "FSP_RENDERED_DIR",
        default_value = "/run/ferrospot/rendered"
    )]
    rendered_dir: PathBuf,

    /// Password file of the embedded broker's internal account.
    #[arg(
        long,
        env = "FSP_MQTT_INTERNAL_PASS",
        default_value = "/data/secrets/mqtt-internal.pass"
    )]
    mqtt_internal_pass: PathBuf,

    /// Embedded broker port (shared with the mosquitto service).
    #[arg(long, env = "FSP_MQTT_PORT", default_value_t = 1883)]
    mqtt_port: u16,

    /// s6 scan directory holding the supervised services.
    #[arg(long, env = "FSP_SERVICE_DIR", default_value = "/run/service")]
    service_dir: PathBuf,

    /// Extra `Host` header values to accept, comma-separated (e.g. a
    /// reverse-proxy hostname; no port = any port). Loopback names on the
    /// listen port are always accepted. `*` disables the check.
    #[arg(long, env = "FSP_ALLOWED_HOSTS", default_value = "")]
    allowed_hosts: String,

    /// Render the files from the config on disk, then exit. The image runs
    /// this before it starts the services, so each finds its file in place.
    #[arg(long)]
    render_only: bool,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let args = Args::parse();
    let paths = apply::Paths {
        config: args.config.clone(),
        rendered_dir: args.rendered_dir,
        mqtt_internal_pass: args.mqtt_internal_pass,
        embedded_mqtt_port: args.mqtt_port,
        require_memory: true,
    };
    if args.render_only {
        return render_only(&paths);
    }
    let s6 = apply::S6::new(args.service_dir);
    let startup_services = s6.clone().with_timeout(apply::S6_SVC_STARTUP_TIMEOUT);
    let services: Arc<dyn apply::Services> = Arc::new(s6);

    // Render from the config on disk, so a hand-edited file (or a fresh
    // container on existing /config) takes effect without an API call.
    // Run to completion before constructing State or accepting HTTP requests
    // so startup cannot race with PUT /api/v1/config or read a stale
    // broker_target.
    {
        let paths = paths.clone();
        match tokio::task::spawn_blocking(move || apply::reconcile(&paths, &startup_services)).await
        {
            Ok(Ok(None)) => tracing::info!("no config file yet; services wait for one"),
            Ok(Ok(Some(r))) => {
                tracing::info!(changed = ?r.changed, restarted = ?r.restarted, "reconciled rendered files");
                for e in &r.restart_errors {
                    tracing::error!(error = %e, "service not restarted");
                }
            }
            Ok(Err(e)) => tracing::error!(error = %e, "config on disk not applied"),
            // Only if the blocking reconcile task panics; apply has no panicking path.
            Err(e) => tracing::error!(error = %e, "startup reconcile task failed"), // coverage: ignore needs a panicking reconcile
        }
    }

    let listener = tokio::net::TcpListener::bind(args.listen)
        .await
        .with_context(|| format!("binding {}", args.listen))?;
    // The bound address: differs from `args.listen` with port 0 (tests).
    let listen = listener
        .local_addr()
        .context("reading the listen address")?;
    // Install the SIGINT/SIGTERM listeners now, before the "ferrospot
    // starting" line and before serving (#153). `with_graceful_shutdown`
    // first polls its future once `axum::serve` runs, so listeners created
    // inside it come too late: a signal in that gap takes the default action
    // and kills the process instead of shutting it down cleanly.
    let signals = ShutdownSignals::install().context("installing the SIGINT/SIGTERM handlers")?;
    tracing::info!(listen = %listen, config = %args.config.display(), "ferrospot starting");

    if !args.listen.ip().is_loopback() {
        tracing::warn!(
            listen = %args.listen,
            "listening on a non-loopback address without API authentication; do not expose to untrusted networks"
        );
    }

    let allow = Arc::new(host::Allowlist::new(listen, &args.allowed_hosts));
    if allow.allows_any() {
        tracing::warn!("FSP_ALLOWED_HOSTS=*: Host header check disabled");
    } else if args.listen.ip().is_unspecified() && args.allowed_hosts.trim().is_empty() {
        tracing::warn!(
            "listening on all interfaces but FSP_ALLOWED_HOSTS is empty: only loopback Host names are accepted"
        );
    }

    let (shutdown_tx, shutdown_rx) = tokio::sync::watch::channel(false);
    let state = app::State::with_shutdown(paths, services, shutdown_rx);
    tokio::spawn(feed::run(Arc::clone(&state.feed), state.broker.subscribe()));
    let router = app::router(state).layer(axum::middleware::from_fn_with_state(allow, host::check));
    axum::serve(listener, router)
        .with_graceful_shutdown(signals.wait(shutdown_tx))
        .await
        .context("server error")
}

/// `--render-only`: clean up after older versions, then render. Nothing has
/// started yet, so there is nothing to restart.
fn render_only(paths: &apply::Paths) -> anyhow::Result<()> {
    apply::remove_legacy_rendered(
        std::path::Path::new(apply::LEGACY_RENDERED_DIR),
        &paths.rendered_dir,
    );
    match apply::reconcile(paths, &apply::NoServices) {
        Ok(None) => tracing::info!("no config file yet; nothing to render"),
        Ok(Some(r)) => tracing::info!(files = ?r.changed, "rendered"),
        Err(apply::ApplyError::Invalid(errors)) => {
            for e in &errors {
                // Only the first line: a multi-line error may quote the
                // source, which may hold a password.
                let message = e.message.lines().next().unwrap_or_default();
                tracing::error!(path = %e.path, message, "invalid config");
            }
            anyhow::bail!("the config on disk is invalid");
        }
        Err(e) => return Err(e.into()),
    }
    Ok(())
}

/// The SIGINT (Ctrl-C) and SIGTERM (`docker stop`, s6) listeners. Tokio
/// keeps a signal that arrives after [`ShutdownSignals::install`] for the
/// next `recv`, so none is lost between installing and waiting.
struct ShutdownSignals {
    interrupt: Signal,
    terminate: Signal,
}

impl ShutdownSignals {
    fn install() -> std::io::Result<Self> {
        Ok(Self {
            interrupt: signal(SignalKind::interrupt())?,
            terminate: signal(SignalKind::terminate())?,
        })
    }

    /// Resolve on the first SIGINT or SIGTERM, and tell the SSE streams to
    /// end.
    async fn wait(mut self, shutdown_tx: tokio::sync::watch::Sender<bool>) {
        tokio::select! {
            _ = self.interrupt.recv() => {},
            _ = self.terminate.recv() => {},
        }
        tracing::info!("shutting down");
        let _ = shutdown_tx.send(true);
    }
}
