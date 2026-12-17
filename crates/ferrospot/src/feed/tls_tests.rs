//! Real handshakes against a local TLS listener that speaks just enough MQTT.
//! The CAs and keys are generated for each test.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use rcgen::{BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio_rustls::TlsAcceptor;
use tokio_rustls::rustls::ServerConfig;
use tokio_rustls::rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};

use super::{
    BrokerTarget, ErrorLog, Feed, MAX_PACKET_SIZE, Tls, Tunnel, WARN_INTERVAL, open, run, tls,
};

const PASSWORD: &str = "hunter2-secret";
const TOPIC: &[u8] = b"P/mmdvm-host/json";
const MESSAGE: &[u8] = br#"{"MMDVM":{"timestamp":"t","mode":"DMR"}}"#;

/// Written out here because the `pem` crate's build output contains example
/// private keys, which `gitleaks dir .` then reports.
fn to_pem(der: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut pem = String::from("-----BEGIN CERTIFICATE-----");
    for (i, chunk) in der.chunks(3).enumerate() {
        if i % 16 == 0 {
            pem.push('\n');
        }
        let bits =
            chunk.iter().fold(0, |n, b| (n << 8) | usize::from(*b)) << (8 * (3 - chunk.len()));
        for digit in 0..4 {
            pem.push(if digit <= chunk.len() {
                char::from(ALPHABET[(bits >> (18 - 6 * digit)) & 63])
            } else {
                '='
            });
        }
    }
    pem + "\n-----END CERTIFICATE-----\n"
}

struct Ca {
    issuer: Issuer<'static, KeyPair>,
    pem: String,
}

impl Ca {
    fn new() -> Self {
        let key = KeyPair::generate().unwrap();
        let mut params = CertificateParams::default();
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let pem = to_pem(params.self_signed(&key).unwrap().der());
        let issuer = Issuer::new(params, key);
        Self { issuer, pem }
    }

    /// A broker whose certificate is valid for `name` only. Returns its port.
    async fn broker(&self, name: &str) -> u16 {
        let key = KeyPair::generate().unwrap();
        let cert = CertificateParams::new(vec![name.to_owned()])
            .unwrap()
            .signed_by(&key, &self.issuer)
            .unwrap();
        let config = ServerConfig::builder_with_provider(Arc::new(tls::crypto()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![cert.der().clone()],
                PrivateKeyDer::from(PrivatePkcs8KeyDer::from(key.serialize_der())),
            )
            .unwrap();
        let acceptor = TlsAcceptor::from(Arc::new(config));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((tcp, _)) = listener.accept().await {
                if let Ok(stream) = acceptor.accept(tcp).await {
                    tokio::spawn(mqtt_session(stream));
                }
            }
        });
        port
    }
}

/// Accept the login, acknowledge the subscription and publish one message.
async fn mqtt_session(mut stream: tokio_rustls::server::TlsStream<tokio::net::TcpStream>) {
    let mut buf = [0; 1024];
    let n = stream.read(&mut buf).await.unwrap_or(0);
    assert!(buf[..n].ends_with(PASSWORD.as_bytes()), "login expected");
    stream.write_all(&[0x20, 2, 0, 0]).await.unwrap();
    let n = stream.read(&mut buf).await.unwrap_or(0);
    assert!(n > 4 && buf[0] == 0x82, "subscription expected");
    let mut reply = vec![0x90, 3, buf[2], buf[3], 0];
    let len = u8::try_from(2 + TOPIC.len() + MESSAGE.len()).unwrap();
    reply.extend([0x30, len, 0, u8::try_from(TOPIC.len()).unwrap()]);
    reply.extend(TOPIC);
    reply.extend(MESSAGE);
    stream.write_all(&reply).await.unwrap();
    while stream.read(&mut buf).await.is_ok_and(|n| n > 0) {}
}

/// A CA file that is removed after the test.
struct CaFile(PathBuf);

impl CaFile {
    fn new(content: &str) -> Self {
        use std::hash::{BuildHasher as _, Hasher as _, RandomState};
        let id = RandomState::new().build_hasher().finish();
        let path = std::env::temp_dir().join(format!("fsp-test-ca-{id:016x}.pem"));
        std::fs::write(&path, content).unwrap();
        Self(path)
    }
}

impl Drop for CaFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn target(host: &str, port: u16, ca_file: PathBuf) -> BrokerTarget {
    BrokerTarget {
        host: host.into(),
        port,
        credentials: Some(("hotspot".into(), PASSWORD.into())),
        prefix: "P/".into(),
        remote_commands: false,
        tls: Some(Tls {
            ca_file: Some(ca_file),
        }),
    }
}

/// The error shown for one connection attempt that must fail.
async fn failure(target: &BrokerTarget) -> String {
    let (tunnel, _client, mut events) = open(target).unwrap();
    let error = events.poll().await.expect_err("must not connect");
    let error = super::connection_error(&error, tunnel.as_ref());
    assert!(!error.contains(PASSWORD));
    error
}

async fn until(what: &str, limit: Duration, done: impl Fn() -> bool) {
    let deadline = tokio::time::Instant::now() + limit;
    while !done() {
        assert!(tokio::time::Instant::now() < deadline, "timed out: {what}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn receives_messages_over_tls() {
    let ca = Ca::new();
    let file = CaFile::new(&ca.pem);
    for host in ["localhost", "127.0.0.1"] {
        let port = ca.broker(host).await;
        let feed = Arc::new(Feed::default());
        let (_tx, rx) = watch::channel(Some(target(host, port, file.0.clone())));
        let task = tokio::spawn(run(Arc::clone(&feed), rx));
        until("a message over TLS", Duration::from_secs(10), || {
            let s = feed.snapshot();
            s.connected && s.mode.as_deref() == Some("DMR")
        })
        .await;
        task.abort();
    }
}

#[tokio::test]
async fn rejects_an_untrusted_ca() {
    let port = Ca::new().broker("localhost").await;
    let other = CaFile::new(&Ca::new().pem);
    let error = failure(&target("localhost", port, other.0.clone())).await;
    assert!(error.starts_with("TLS handshake: "), "{error}");
    assert!(error.contains("invalid peer certificate"), "{error}");
}

#[tokio::test]
async fn rejects_a_certificate_for_another_host() {
    let ca = Ca::new();
    let port = ca.broker("other.example").await;
    let file = CaFile::new(&ca.pem);
    let error = failure(&target("localhost", port, file.0.clone())).await;
    assert!(error.contains("not valid for name"), "{error}");
}

#[tokio::test]
async fn reports_a_broker_without_tls() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut tcp, _)) = listener.accept().await {
            let _ = tcp.write_all(&[0x20, 2, 0, 0]).await;
        }
    });
    let file = CaFile::new(&Ca::new().pem);
    let error = failure(&target("127.0.0.1", port, file.0.clone())).await;
    assert!(error.starts_with("TLS handshake: "), "{error}");
}

#[tokio::test]
async fn unusable_ca_files_are_reported() {
    let garbage_cert = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";
    let bad_base64 = "-----BEGIN CERTIFICATE-----\n!!!\n-----END CERTIFICATE-----\n";
    for (content, expected) in [
        ("", "no usable CA certificate"),
        ("not a certificate", "no usable CA certificate"),
        (garbage_cert, "no usable CA certificate"),
        (bad_base64, "not valid PEM"),
    ] {
        let file = CaFile::new(content);
        let error = failure(&target("localhost", 1, file.0.clone())).await;
        assert!(error.contains(expected), "{content:?}: {error}");
        assert!(error.contains(file.0.to_str().unwrap()), "{error}");
    }
    let missing = failure(&target("localhost", 1, "/nonexistent/ca.pem".into())).await;
    assert!(missing.contains("/nonexistent/ca.pem"), "{missing}");
    let directory = failure(&target("localhost", 1, std::env::temp_dir())).await;
    assert!(directory.contains("not a regular file"), "{directory}");
}

#[tokio::test]
async fn a_corrected_ca_file_is_picked_up_without_a_restart() {
    let ca = Ca::new();
    let port = ca.broker("localhost").await;
    let file = CaFile::new("");
    let feed = Arc::new(Feed::default());
    let (_tx, rx) = watch::channel(Some(target("localhost", port, file.0.clone())));
    let task = tokio::spawn(run(Arc::clone(&feed), rx));
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!feed.snapshot().connected);
    std::fs::write(&file.0, &ca.pem).unwrap();
    until("a reconnect", Duration::from_secs(10), || {
        feed.snapshot().connected
    })
    .await;
    task.abort();
}

#[tokio::test]
async fn a_config_change_interrupts_the_backoff() {
    let ca = Ca::new();
    let port = ca.broker("localhost").await;
    let file = CaFile::new(&ca.pem);
    let feed = Arc::new(Feed::default());
    let bad = target("localhost", port, "/nonexistent/ca.pem".into());
    let (tx, rx) = watch::channel(Some(bad));
    let task = tokio::spawn(run(Arc::clone(&feed), rx));
    // Attempts at 0, 1 and 3 s; the next one would be at 7 s.
    tokio::time::sleep(Duration::from_millis(3300)).await;
    tx.send_replace(Some(target("localhost", port, file.0.clone())));
    until("the new broker", Duration::from_secs(2), || {
        feed.snapshot().connected
    })
    .await;
    // Closing the channel ends the feed.
    drop(tx);
    tokio::time::timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn the_socket_is_private_and_removed() {
    use std::os::unix::fs::PermissionsExt as _;
    let tunnel = Tunnel::start(tls::Endpoint {
        host: "localhost".into(),
        port: 1,
        ca_file: None,
    })
    .unwrap();
    let dir = tunnel.socket().parent().unwrap().to_owned();
    let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o700);
    drop(tunnel);
    assert!(!dir.exists());
}

#[tokio::test]
async fn the_tunnel_path_keeps_the_packet_limit_and_a_random_client_id() {
    let file = CaFile::new(&Ca::new().pem);
    let target = target("localhost", 1, file.0.clone());
    let (tunnel, _client, events) = open(&target).unwrap();
    let (_, _client2, events2) = open(&target).unwrap();
    let opts = &events.mqtt_options;
    assert!(tunnel.is_some());
    assert_eq!(opts.max_packet_size(), MAX_PACKET_SIZE);
    assert!(opts.client_id().starts_with("ferrospot-feed-"));
    assert_ne!(opts.client_id(), events2.mqtt_options.client_id());
}

#[test]
fn repeated_errors_are_not_logged_again() {
    let mut log = ErrorLog::default();
    assert!(log.is_due("a"));
    assert!(!log.is_due("a"));
    assert!(log.is_due("b"), "a new reason is logged at once");
    let long_ago = tokio::time::Instant::now().checked_sub(WARN_INTERVAL);
    if let (Some(entry), Some(at)) = (&mut log.0, long_ago) {
        entry.0 = at;
        assert!(log.is_due("b"));
    }
}
