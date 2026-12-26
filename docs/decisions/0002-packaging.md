# 0002 · Packaging

**Decision:** One multi-arch image, **single container**, s6-overlay v3 running every service as the same non-root user. Each service's run script stays mode-neutral, so a service (likely MMDVM-IQ, for the real-time exception) can be split into its own container later.

**Why:** Revised from multi-container the same day. The config API restarts services with `s6-svc` inside the container, so it never needs the engine socket. It already renders every INI and so holds every secret, which means separate containers added little isolation. One container also means one `docker run`, one Unraid/Portainer template and one backup target. Cost: every service sees every passed-through device.
