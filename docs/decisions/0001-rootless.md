# 0001 · Rootless

**Decision:** Rootless podman/Docker on the host **and** a non-root user in the image

**Why:** Contains both container escapes and app bugs. Devices pass via `--group-add keep-groups` (dialout/gpio/audio); `--network host` works rootless. Real-time scheduling for the SX1255/IQ path is a documented opt-in exception for that profile only (Phase 3).
