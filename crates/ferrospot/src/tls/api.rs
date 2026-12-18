//! HTTPS routes: status for the UI, "try again now", the DNS-01 secret
//! (write-only) and HTTP-01 challenge answers. Never returns a key or secret.

use axum::Router;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use serde::Deserialize;
use serde_json::json;

use super::{Https, Status, acme, cert};

pub fn router(https: Https) -> Router {
    Router::new()
        .route("/api/v1/https", get(status))
        .route("/api/v1/https/retry", post(retry))
        .route(
            "/api/v1/https/dns-secret",
            put(dns_secret_put).delete(dns_secret_delete),
        )
        .route("/.well-known/acme-challenge/{token}", get(challenge))
        .with_state(https)
}

async fn status(State(https): State<Https>) -> axum::Json<Status> {
    axum::Json(https.status())
}

async fn retry(State(https): State<Https>) -> StatusCode {
    https.retry();
    StatusCode::ACCEPTED
}

async fn challenge(State(https): State<Https>, Path(token): Path<String>) -> Response {
    match https.challenge(&token) {
        Some(key_auth) => ([(header::CONTENT_TYPE, "text/plain")], key_auth).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// `{"secret": "<base64>"}`. The value is never echoed or logged.
#[derive(Deserialize)]
struct Secret {
    secret: String,
}

async fn dns_secret_put(State(https): State<Https>, body: axum::body::Bytes) -> Response {
    let Ok(Secret { secret }) = serde_json::from_slice::<Secret>(&body) else {
        return error(StatusCode::BAD_REQUEST, "send {\"secret\": \"<base64>\"}");
    };
    if let Err(why) = acme::parse_dns_secret(&secret) {
        return error(StatusCode::UNPROCESSABLE_ENTITY, why);
    }
    let path = https.dir().join(acme::DNS_SECRET_FILE);
    let text = format!("{}\n", secret.trim());
    match tokio::task::spawn_blocking(move || cert::write_private(&path, text.as_bytes())).await {
        Ok(Ok(())) => {
            tracing::info!("DNS-01 TSIG secret saved");
            https.retry();
            (StatusCode::OK, axum::Json(json!({ "saved": true }))).into_response()
        }
        Ok(Err(e)) => {
            tracing::error!(error = %e.kind(), "saving the TSIG secret");
            error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "the secret can't be saved: check that /data is writable",
            )
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn dns_secret_delete(State(https): State<Https>) -> Response {
    match std::fs::remove_file(https.dir().join(acme::DNS_SECRET_FILE)) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            StatusCode::NO_CONTENT.into_response()
        }
        Err(_) => error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "the secret can't be removed",
        ),
    }
}

fn error(code: StatusCode, message: &str) -> Response {
    (code, axum::Json(json!({ "error": message }))).into_response()
}
