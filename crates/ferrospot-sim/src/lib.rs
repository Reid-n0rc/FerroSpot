//! FerroSpot simulator, layer 1: MQTT traffic.
//!
//! Generates realistic MMDVM-Host / YSFGateway JSON events (or replays a
//! capture of real ones) onto a broker, so the dashboard and integration
//! tests run without radio hardware. Captures use one JSON Lines format
//! (`capture`) shared by generated scenarios, real-hardware recordings and
//! test fixtures. Later layers add a fake modem (MMDVM serial protocol) and
//! audio.

pub mod capture;
pub mod publish;
pub mod scenario;
pub mod schema;
