//! `ferrospot`: config API and web UI server.

use std::net::SocketAddr;
use std::path::PathBuf;

use anyhow::Context as _;
use clap::Parser;
use tracing_subscriber::EnvFilter;

mod app;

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
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let args = Args::parse();
    let listener = tokio::net::TcpListener::bind(args.listen)
        .await
        .with_context(|| format!("binding {}", args.listen))?;
    tracing::info!(listen = %args.listen, config = %args.config.display(), "ferrospot starting");

    axum::serve(
        listener,
        app::router(app::State {
            config_path: args.config,
        }),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .context("server error")
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            s.recv().await;
        }
    };
    tokio::select! {
        () = ctrl_c => {},
        () = term => {},
    }
    tracing::info!("shutting down");
}
