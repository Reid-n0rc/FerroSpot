//! HTTPS routes: status for the UI and "try again now". Never returns a key
//! or secret.

use axum::Router;
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};

use super::{Https, Status};

pub fn router(https: Https) -> Router {
    Router::new()
        .route("/api/v1/https", get(status))
        .route("/api/v1/https/retry", post(retry))
        .with_state(https)
}

async fn status(State(https): State<Https>) -> axum::Json<Status> {
    axum::Json(https.status())
}

async fn retry(State(https): State<Https>) -> StatusCode {
    https.retry();
    StatusCode::ACCEPTED
}
