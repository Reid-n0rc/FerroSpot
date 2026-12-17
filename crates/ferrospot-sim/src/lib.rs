//! FerroSpot simulator.
//!
//! Layer 1, MQTT traffic: generates realistic MMDVM-Host / YSFGateway JSON events (or replays a
//! capture of real ones) onto a broker, so the dashboard and integration
//! tests run without radio hardware. Captures use one JSON Lines format
//! (`capture`) shared by generated scenarios, real-hardware recordings and
//! test fixtures.
//!
//! Layer 2, a fake modem (`modem`): speaks the MMDVM serial protocol, so the
//! real MMDVM-Host runs without radio hardware. Audio is a later layer.

pub mod capture;
pub mod modem;
pub mod publish;
pub mod scenario;
pub mod schema;
