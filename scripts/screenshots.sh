#!/bin/sh
# Capture the web UI into img/screenshots/ for review and feedback.
# Starts the given image in simulator mode (examples/simulator.toml, FSP_SIMULATOR=1,
# 4x speed) and waits for simulated calls, then captures every page
# in PAGES at desktop and phone size with headless Chromium (Playwright).
# Usage: scripts/screenshots.sh <image> [port]
# Env: ENGINE=docker|podman (default: docker if present, else podman)
# Refresh the screenshots in every PR that changes the UI (see docs/methodology.md).
set -eu

image=$1
port=${2:-18080}
engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
playwright=mcr.microsoft.com/playwright:v1.66.0-noble@sha256:53d5d5e3cd8179ce4918b00797931f5bc2c4ea4963349bef423e6d43628308e9
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/img/screenshots"
name="fsp-shots-$$"
cfg=$(mktemp -d)

cleanup() {
	"$engine" rm -f "$name" >/dev/null 2>&1 || true
	rm -rf "$cfg"
}
trap cleanup EXIT

# Page name and path. Add a line per new page.
PAGES="dashboard /"

cp "$root/examples/simulator.toml" "$cfg/ferrospot.toml"
chmod 755 "$cfg"
chmod 644 "$cfg/ferrospot.toml"

"$engine" run -d --name "$name" --network host \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${MQTT_PORT:-18830}" \
	-e FSP_SIMULATOR=1 -e FSP_SIM_SPEED=4 -e FSP_SIM_SEED="${FSP_SIM_SEED:-7}" \
	-v "$cfg:/config:ro" "$image" >/dev/null

i=0
until curl -fsS "http://127.0.0.1:${port}/api/v1/health" >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 30 ] || {
		echo "FAIL: API did not answer on port ${port}" >&2
		exit 1
	}
	sleep 1
done

# Let the simulator fill the last-heard list (at least 8 calls).
i=0
until [ "$(curl -fsS "http://127.0.0.1:${port}/api/v1/status" 2>/dev/null | grep -o '"state":' | wc -l)" -ge 8 ]; do
	i=$((i + 1))
	[ "$i" -lt 90 ] || {
		echo "FAIL: simulator produced fewer than 8 calls in 90 s" >&2
		exit 1
	}
	sleep 1
done

mkdir -p "$out"
echo "$PAGES" | while read -r page path; do
	[ -n "$page" ] || continue
	"$engine" run --rm --network host --ipc host -v "$out:/out" "$playwright" sh -c "
		cd /tmp &&
		npx -y playwright@1.66.0 screenshot --viewport-size=1280,800 --wait-for-timeout=1500 \
			'http://127.0.0.1:${port}${path}' /out/${page}-desktop.png >/dev/null &&
		npx -y playwright@1.66.0 screenshot --device='Pixel 7' --wait-for-timeout=1500 \
			'http://127.0.0.1:${port}${path}' /out/${page}-mobile.png >/dev/null"
	echo "ok: ${page} (${path})"
done

rev=$(git -C "$root" rev-parse --short HEAD 2>/dev/null || echo unknown)
printf '%s\n' "Captured $(date -u +%Y-%m-%dT%H:%MZ) from image \`$image\` at commit \`$rev\`." >"$out/CAPTURED.md"
echo "screenshots in $out"
