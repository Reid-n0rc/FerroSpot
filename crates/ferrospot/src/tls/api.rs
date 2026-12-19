//! `GET /api/v1/https`: where HTTPS is at, for the status line and scripts.
//! Never returns a key or secret (decision 33: `status:read`).

use axum::Router;
use axum::extract::State;
use axum::routing::get;

use crate::auth::policy::RouterExt as _;

use super::{Https, Status};

pub fn router(https: Https) -> Router {
    Router::new()
        .api_route("/api/v1/https", get(status))
        .with_state(https)
}

async fn status(State(https): State<Https>) -> axum::Json<Status> {
    axum::Json(https.status())
}
