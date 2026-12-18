//! The HTTPS client `instant-acme` talks to the ACME server through: one
//! HTTP/1.1 request per connection over the same `tokio-rustls`/`ring` stack
//! as the rest of FerroSpot (no second TLS stack, no platform verifier).

use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use hyper::body::Bytes;
use hyper::header::{HOST, HeaderValue};
use hyper_util::rt::TokioIo;
use instant_acme::{BodyWrapper, BytesResponse, HttpClient};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use tokio_rustls::rustls::pki_types::pem::PemObject as _;
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName};
use tokio_rustls::rustls::{ClientConfig, RootCertStore};

use super::Problem;
use super::cert::read_pem;

/// Limit for one request: connect, handshake, send and read the headers.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone)]
pub struct Client {
    tls: TlsConnector,
}

impl std::fmt::Debug for Client {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Client").finish_non_exhaustive()
    }
}

impl Client {
    /// Trust the CA certificates in `ca_file` (PEM bundle), a file
    /// FerroSpot chose (the system bundle).
    pub fn new(ca_file: &Path) -> Result<Self, Problem> {
        let pem = read_pem(ca_file, "CA")?;
        Self::from_pem(&pem, || {
            Problem::new(
                format!(
                    "The CA file {} contains no usable certificate.",
                    ca_file.display()
                ),
                "Choose a PEM file with the CA certificate(s) that sign the ACME server.",
            )
        })
    }

    /// Trust the CA certificates in `pem`; `none_usable` explains a bundle
    /// without any.
    pub fn from_pem(pem: &[u8], none_usable: impl FnOnce() -> Problem) -> Result<Self, Problem> {
        let mut roots = RootCertStore::empty();
        let certs = CertificateDer::pem_slice_iter(pem).filter_map(Result::ok);
        let (added, _) = roots.add_parsable_certificates(certs);
        if added == 0 {
            return Err(none_usable());
        }
        let config = ClientConfig::builder_with_provider(Arc::new(super::crypto()))
            .with_safe_default_protocol_versions()
            .map_err(|e| Problem::new(format!("TLS can't start: {e}."), "Report this as a bug."))? // coverage: ignore rustls' safe defaults with ring always build
            .with_root_certificates(roots)
            .with_no_client_auth();
        Ok(Self {
            tls: TlsConnector::from(Arc::new(config)),
        })
    }

    async fn send(
        tls: TlsConnector,
        mut req: hyper::Request<BodyWrapper<Bytes>>,
    ) -> Result<BytesResponse, std::io::Error> {
        let uri = req.uri().clone();
        if uri.scheme_str() != Some("https") {
            return Err(std::io::Error::other("the ACME server URL must use https"));
        }
        let host = uri
            .host()
            .ok_or_else(|| std::io::Error::other("URL without a host"))? // coverage: ignore an https URI always has a host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .to_owned();
        let port = uri.port_u16().unwrap_or(443);
        let tcp = TcpStream::connect((host.as_str(), port)).await?;
        let name = ServerName::try_from(host.clone()).map_err(std::io::Error::other)?;
        let stream = tls.connect(name, tcp).await?;
        let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
            .await
            .map_err(std::io::Error::other)?;
        tokio::spawn(async move {
            let _ = conn.await;
        });
        let authority = uri
            .authority()
            .map_or(host.as_str(), hyper::http::uri::Authority::as_str);
        let host_header = HeaderValue::from_str(authority).map_err(std::io::Error::other)?;
        req.headers_mut().insert(HOST, host_header);
        let path = uri
            .path_and_query()
            .map_or("/", hyper::http::uri::PathAndQuery::as_str);
        *req.uri_mut() = path.parse().map_err(std::io::Error::other)?;
        let rsp = sender
            .send_request(req)
            .await
            .map_err(std::io::Error::other)?;
        Ok(BytesResponse::from(rsp))
    }
}

impl HttpClient for Client {
    fn request(
        &self,
        req: hyper::Request<BodyWrapper<Bytes>>,
    ) -> Pin<Box<dyn Future<Output = Result<BytesResponse, instant_acme::Error>> + Send>> {
        let tls = self.tls.clone();
        Box::pin(async move {
            match tokio::time::timeout(REQUEST_TIMEOUT, Self::send(tls, req)).await {
                Ok(Ok(rsp)) => Ok(rsp),
                Ok(Err(e)) => Err(instant_acme::Error::Other(Box::new(e))),
                // coverage: ignore-start takes REQUEST_TIMEOUT of a stalled ACME server
                Err(_) => Err(instant_acme::Error::Other(Box::new(std::io::Error::from(
                    std::io::ErrorKind::TimedOut,
                )))),
                // coverage: ignore-end
            }
        })
    }
}
