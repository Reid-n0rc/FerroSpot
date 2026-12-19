# Host preparation

Some things can't be done from inside a container: device-tree overlays,
kernel modules and the host user's group membership. They are done once on the
host.

## Raspberry Pi 3/4 with a GPIO MMDVM hat (Phase 1)

> Status: draft. To be verified on hardware before it is called supported.

1. Give the hat the full PL011 UART (`/dev/ttyAMA0`): add `dtoverlay=disable-bt`
   to `/boot/firmware/config.txt` and disable the `hciuart` service.
2. Disable the serial login console (remove `console=serial0,...` from
   `/boot/firmware/cmdline.txt`, or use `raspi-config` → Interface → Serial:
   login shell *no*, hardware *yes*).
3. Reboot, then check `/dev/ttyAMA0` exists and is owned by group `dialout`.
4. Install rootless Podman (Podman 5 or later for the quadlet in step 7;
   Debian 13 and Raspberry Pi OS trixie ship 5.4) and create a dedicated
   unprivileged host user (for example `ferrospot`) whose **only**
   supplementary group is `dialout` (do not add `sudo`, `adm`, `docker`, or
   `wheel`, and leave out `gpio`: firmware flashing (FR-11) is planned as a
   separate opt-in mode, not for the always-on runtime user). Turn on
   lingering for it, so its systemd user manager, and with it FerroSpot,
   starts at boot without anyone logging in:
   ```sh
   sudo apt install podman
   sudo useradd --create-home --groups dialout --shell /bin/bash ferrospot
   sudo loginctl enable-linger ferrospot
   ```
   Run the `systemctl --user` commands below in a real login of that user
   (`ssh ferrospot@<host>`). After `su` or `sudo -iu` they fail, because no
   user session bus is set up; from an administrator account use
   `sudo systemctl --machine=ferrospot@.host --user <command>` instead.
5. As that user, prepare the persistent directories in `~/ferrospot` with
   restrictive permissions before starting the container (and protect the
   config file once created, since it may contain network credentials or API
   keys). With rootless Podman, also hand them to the container's user:
   ```sh
   mkdir -p ~/ferrospot && cd ~/ferrospot
   mkdir -m 0700 config data backup
   # After creating config/ferrospot.toml:
   chmod 0600 config/ferrospot.toml
   # Rootless Podman only:
   podman unshare chown -R 1000:1000 config data backup
   ```
   Rootless Podman maps the container's user (uid 1000) to a high uid on the
   host (for example 100999), so directories owned by the host user look
   root-owned inside the container. Without the `podman unshare chown`, the
   container stops at start with `/data is missing or not writable by uid
   1000`. On the host, `ls -l` then shows the high uid as the owner; that is
   expected. Edit the files through the web UI or API, or with `podman unshare`
   (for example `podman unshare nano config/ferrospot.toml`). Rootful Docker
   needs `sudo chown -R 1000:1000 config data backup` instead.
6. Keep `GroupAdd=keep-groups` (`group_add: [keep-groups]` in
   `compose.example.yaml`). It passes all of the user's groups into the
   container, so only run it as the dedicated `ferrospot` account above, never
   as an interactive user with administrative groups. Only a rootful setup uses
   the numeric GID of `dialout` instead (`getent group dialout`, usually `20`
   on Debian and Raspberry Pi OS); rootless, that GID isn't mapped into the
   container and `/dev/ttyAMA0` can't be opened.
7. Start the appliance. **Recommended: the Podman quadlet**
   [`deploy/ferrospot.container`](../deploy/ferrospot.container), a systemd
   unit that starts FerroSpot at boot and restarts it if it stops. As the
   `ferrospot` user:
   ```sh
   mkdir -p ~/.config/containers/systemd
   curl -fsSL -o ~/.config/containers/systemd/ferrospot.container \
     https://raw.githubusercontent.com/gx1400/FerroSpot/main/deploy/ferrospot.container
   systemctl --user daemon-reload
   systemctl --user start ferrospot
   systemctl --user status ferrospot
   podman logs ferrospot                 # the container's log
   ```
   The unit is generated from the file, so it needs no `systemctl enable`: its
   `[Install]` section starts it at every boot. Put your own settings (for
   example the LAN listen lines from the file's comments) in a drop-in,
   `~/.config/containers/systemd/ferrospot.container.d/local.conf`, with a
   `[Container]` section, so a newer `ferrospot.container` can replace the old
   one unchanged; a later `Environment=` for the same variable wins. Run
   `systemctl --user daemon-reload` and `systemctl --user restart ferrospot`
   after every change. Podman waits for the host's `network-online.target`
   before it starts the container.

   **Alternative: compose** (`podman compose up -d` with
   `compose.example.yaml`, or Docker). Under rootless Podman,
   `restart: unless-stopped` does **not** bring the container back after a
   reboot: Podman has no daemon, its `podman-restart.service` only restarts
   containers with `restart: always`, and podman-compose creates no systemd
   unit. Use the quadlet unless something else starts compose at boot. Don't
   run both: they use the same container name.
8. Optional: to use the commented-out `mem_limit` in `compose.example.yaml`,
   first add `cgroup_enable=memory` to `/boot/firmware/cmdline.txt` and reboot.
   Raspberry Pi OS turns the memory cgroup off by default, and Podman then
   refuses to start a container that has a memory limit.

## Raspberry Pi 5 with a GPIO MMDVM hat

> Status: **untested** (NFR-10). Written from the facts of the v0.1 test rig
> in #7, a Raspberry Pi 5 with an MMDVM_HS_Dual_Hat (duplex) on
> `/dev/ttyAMA0` at 115200 baud; not yet tried on hardware.

1. Turn on UART0 for the hat (`/dev/ttyAMA0`): add `dtparam=uart0=on` to
   `/boot/firmware/config.txt`. Unlike the Pi 3/4, Bluetooth doesn't use this
   UART, so `disable-bt` and the `hciuart` step are not needed.
2. Then follow steps 2 to 8 of the Pi 3/4 section above.

## Later phases

- SX1255 hat: I2S slave overlay, SPI enable (Phase 3).
- udev rules for stable USB modem names (`/dev/serial/by-id/...`).
