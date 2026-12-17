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
4. Install rootless Podman and create a dedicated
   unprivileged host user (for example `ferrospot`) whose **only**
   supplementary group is `dialout` (do not add `sudo`, `adm`, `docker`, or
   `wheel`, and defer `gpio` access to the explicit opt-in firmware flashing
   mode rather than granting it to the always-on runtime user):
   ```sh
   sudo useradd --create-home --groups dialout --shell /bin/bash ferrospot
   ```
5. As that user, prepare the persistent directories with restrictive
   permissions before starting the container (and protect the config file once
   created, since it may contain network credentials or API keys):
   ```sh
   mkdir -m 0700 config data backup
   # After creating config/ferrospot.toml:
   chmod 0600 config/ferrospot.toml
   ```
6. Keep `group_add: [keep-groups]` in `compose.example.yaml`. It passes all of the
   user's groups into the container, so only run it as the dedicated `ferrospot`
   account above, never as an interactive user with administrative groups. Only a
   rootful setup uses the numeric GID of `dialout` instead (`getent group
   dialout`, usually `20` on Debian and Raspberry Pi OS); rootless, that GID isn't
   mapped into the container and `/dev/ttyAMA0` can't be opened.
7. Start the appliance with `compose.example.yaml`.

## Later phases

- SX1255 hat: I2S slave overlay, SPI enable (Phase 3).
- udev rules for stable USB modem names (`/dev/serial/by-id/...`).
