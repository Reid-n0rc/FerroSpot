//! The HTTP-01 challenge listener (#100). The ACME server checks a domain
//! by fetching `http://<domain>/.well-known/acme-challenge/<token>` on port
//! 80, so the operator forwards port 80 on their router to this listener.
//! It is therefore reachable from the internet, and serves nothing else:
//! not the dashboard, not the API, only the answers for tokens of an order
//! in progress (404 for everything else). It has its own port
//! (`acme.http01_port`, default 8081) and runs only in ACME mode with the
//! `http-01` challenge.

use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use super::acme::Challenges;

pub const PREFIX: &str = "/.well-known/acme-challenge/";

/// How long open connections get to finish when the listener stops.
const STOP_GRACE: Duration = Duration::from_secs(2);

/// Every request goes to one handler, so no other route can exist here.
pub fn router(challenges: Arc<Challenges>) -> Router {
    Router::new().fallback(answer).with_state(challenges)
}

async fn answer(State(challenges): State<Arc<Challenges>>, req: Request) -> Response {
    let token = (req.method() == Method::GET)
        .then(|| req.uri().path().strip_prefix(PREFIX))
        .flatten()
        .filter(|t| is_token(t));
    match token.and_then(|t| challenges.get(t)) {
        Some(key_authorization) => (
            [(header::CONTENT_TYPE, "application/octet-stream")],
            key_authorization,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// ACME tokens are base64url (RFC 8555, section 8.3).
fn is_token(t: &str) -> bool {
    !t.is_empty()
        && t.len() <= 256
        && t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The running listener.
#[derive(Debug)]
pub struct Listener {
    pub addr: SocketAddr,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

impl Listener {
    /// Listen on every address (IPv6 and IPv4 where the host has IPv6, else
    /// IPv4 only): the router's port forward decides who reaches it.
    pub async fn start(port: u16, router: Router) -> std::io::Result<Self> {
        let listener = match TcpListener::bind((Ipv6Addr::UNSPECIFIED, port)).await {
            Ok(l) => l,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::AddrInUse | std::io::ErrorKind::PermissionDenied
                ) =>
            {
                return Err(e);
            }
            Err(_) => TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await?,
        };
        let addr = listener.local_addr()?;
        let (stop, stopped) = oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            let shutdown = async {
                let _ = stopped.await;
            };
            if let Err(e) = axum::serve(listener, router)
                .with_graceful_shutdown(shutdown)
                .await
            {
                tracing::warn!(error = %e, "ACME challenge listener error");
            }
        });
        Ok(Self { addr, stop, task })
    }

    pub async fn stop(mut self) {
        let _ = self.stop.send(());
        if tokio::time::timeout(STOP_GRACE, &mut self.task)
            .await
            .is_err()
        {
            self.task.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
    use tower::ServiceExt as _;

    async fn get(router: &Router, method: Method, path: &str) -> (StatusCode, String) {
        let res = router
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header(header::HOST, "hotspot.example.org")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = res.status();
        let body = http_body_util::BodyExt::collect(res.into_body())
            .await
            .unwrap()
            .to_bytes();
        (status, String::from_utf8_lossy(&body).into_owned())
    }

    #[tokio::test]
    async fn answers_pending_tokens_only() {
        let challenges = Arc::new(Challenges::default());
        challenges.set("tok-EN_1", "tok-EN_1.thumbprint");
        let r = router(Arc::clone(&challenges));
        assert_eq!(
            get(&r, Method::GET, "/.well-known/acme-challenge/tok-EN_1").await,
            (StatusCode::OK, "tok-EN_1.thumbprint".into())
        );
        for (method, path) in [
            (Method::GET, "/.well-known/acme-challenge/unknown"),
            (Method::GET, "/.well-known/acme-challenge/"),
            (Method::GET, "/.well-known/acme-challenge/tok-EN_1/x"),
            (Method::GET, "/.well-known/acme-challenge/tok%2EEN"),
            (Method::POST, "/.well-known/acme-challenge/tok-EN_1"),
            (Method::GET, "/"),
            (Method::GET, "/index.html"),
            (Method::GET, "/api/v1/health"),
            (Method::GET, "/api/v1/config"),
            (Method::PUT, "/api/v1/config"),
            (Method::GET, "/api/v1/https"),
            (Method::GET, "/api/v1/status/stream"),
        ] {
            assert_eq!(
                get(&r, method.clone(), path).await,
                (StatusCode::NOT_FOUND, String::new()),
                "{method} {path}"
            );
        }
        let long = format!("{PREFIX}{}", "a".repeat(257));
        assert_eq!(get(&r, Method::GET, &long).await.0, StatusCode::NOT_FOUND);
        // Answers disappear with the order.
        challenges.clear();
        assert_eq!(
            get(&r, Method::GET, "/.well-known/acme-challenge/tok-EN_1")
                .await
                .0,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn listens_on_every_address_and_stops() {
        let challenges = Arc::new(Challenges::default());
        challenges.set("t", "t.k");
        let l = Listener::start(0, router(challenges)).await.unwrap();
        assert!(l.addr.ip().is_unspecified());
        let port = l.addr.port();
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        s.write_all(
            b"GET /.well-known/acme-challenge/t HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
        )
        .await
        .unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 200"), "{out}");
        assert!(out.ends_with("t.k"), "{out}");
        // A second listener on the same port is refused, not silently moved.
        let e = Listener::start(port, Router::new()).await.unwrap_err();
        assert_eq!(e.kind(), std::io::ErrorKind::AddrInUse);
        l.stop().await;
        assert!(
            tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_err()
        );
    }
}
