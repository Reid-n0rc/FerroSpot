# Host preparation

Some things can't be done from inside a container: device-tree overlays,
kernel modules and the host user's group membership. They are done once on the
host.

## Raspberry Pi 3/4 with a GPIO MMDVM hat (Phase 1)

> Status: draft. To be verified on hardware before it is called supported.

1. Give the hat the full PL011 UART (`/dev/ttyAMA0`): add `dtoverlay=disable-bt`
   to `config.txt` and disable the `hciuart` service.
2. Disable the serial login console (remove `console=serial0,...` from
   `cmdline.txt`, or use `raspi-config` → Interface → Serial: login shell *no*,
   hardware *yes*).
3. Reboot, then check `/dev/ttyAMA0` exists and is owned by group `dialout`.
4. Install rootless Podman (or rootless Docker) and run the container as a
   normal user who is in `dialout` (and `gpio` for the future firmware tool).
5. Start it with `compose.example.yaml`.

## Later phases

- SX1255 hat: I2S slave overlay, SPI enable (Phase 3).
- udev rules for stable USB modem names (`/dev/serial/by-id/...`).
