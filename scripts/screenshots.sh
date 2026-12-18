#!/bin/sh
# Capture the web UI into img/screenshots/ for review and feedback.
# Starts the given image in simulator mode (examples/simulator.toml, FSP_SIMULATOR=1,
# 4x speed) and waits for simulated calls, then captures every page
# in PAGES at desktop and phone size with headless Chromium (Playwright).
# Usage: scripts/screenshots.sh <image> [port]
# Env: ENGINE=docker|podman (default: docker if present, else podman)
# Refresh the screenshots in every PR that changes the UI (see docs/methodology.md).
set -eu

if [ "$#" -lt 1 ]; then
	echo "Usage: $0 <image> [port]" >&2
	exit 2
fi

image=$1
port=${2:-18080}
case "$port" in
	'' | 0* | *[!0-9]*)
		echo "FAIL: port must be an integer in 1..65535 (got: $port)" >&2
		exit 2
		;;
esac
if [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; then
	echo "FAIL: port must be in 1..65535 (got: $port)" >&2
	exit 2
fi

mqtt_port=${MQTT_PORT:-18830}
case "$mqtt_port" in
	'' | 0* | *[!0-9]*)
		echo "FAIL: MQTT_PORT must be an integer in 1..65535 (got: $mqtt_port)" >&2
		exit 2
		;;
esac
if [ "$mqtt_port" -lt 1 ] || [ "$mqtt_port" -gt 65535 ]; then
	echo "FAIL: MQTT_PORT must be in 1..65535 (got: $mqtt_port)" >&2
	exit 2
fi

engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
playwright=mcr.microsoft.com/playwright:v1.66.0-noble@sha256:53d5d5e3cd8179ce4918b00797931f5bc2c4ea4963349bef423e6d43628308e9
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/img/screenshots"
name="fsp-shots-$$"
cfg=$(mktemp -d)

# Write the screenshots as the calling user. Rootless Podman maps that user to
# root inside the container unless told to keep the id.
uid=$(id -u)
userns=
case $engine in
*podman*) [ "$uid" -eq 0 ] || userns=--userns=keep-id ;;
esac

cleanup() {
	"$engine" rm -f "$name" >/dev/null 2>&1 || true
	rm -rf "$cfg"
}
trap cleanup EXIT

# Page name and path. Add a line per new page.
PAGES="dashboard /
activity /activity"

cp "$root/examples/simulator.toml" "$cfg/ferrospot.toml"
chmod 755 "$cfg"
chmod 644 "$cfg/ferrospot.toml"

# FerroSpot gets a network namespace of its own and publishes nothing on the
# host; Playwright joins that namespace (--network container:), so the API is
# on 127.0.0.1 for it alike on Linux Docker, rootless Podman and Docker Desktop
# for Mac, where host networking is the VM's, not the Mac's. The ports are
# inside that namespace, so they cannot clash with anything on the host.
"$engine" run -d --name "$name" \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${mqtt_port}" \
	-e FSP_SIMULATOR=1 -e FSP_SIM_SPEED=4 -e FSP_SIM_SEED="${FSP_SIM_SEED:-7}" \
	-v "$cfg:/config:ro" "$image" >/dev/null

mkdir -p "$out"
# Runs in the Playwright container, which shares FerroSpot's network: wait for
# the API, let the simulator fill the last-heard list (at least 8 calls), then
# capture each page. The image holds the browsers but not the Playwright command
# line (its build deletes it), so fetch that package, which has no dependencies,
# and check its SHA-512. Update version and hash together with the image. Port,
# page names and paths are passed as arguments, never pasted into the script.
# shellcheck disable=SC2016 # variables expand inside the container's sh
capture='
	port=$1
	shift
	base="http://127.0.0.1:$port"
	i=0
	until curl -fsS "$base/api/v1/health" >/dev/null 2>&1; do
		i=$((i + 1))
		[ "$i" -lt 30 ] || {
			echo "FAIL: API did not answer on port $port" >&2
			exit 1
		}
		sleep 1
	done
	i=0
	until [ "$(curl -fsS "$base/api/v1/status" 2>/dev/null | grep -o "\"state\":" | wc -l)" -ge 8 ]; do
		i=$((i + 1))
		[ "$i" -lt 90 ] || {
			echo "FAIL: simulator produced fewer than 8 calls in 90 s" >&2
			exit 1
		}
		sleep 1
	done
	cd /tmp
	curl -fsSLo pw.tgz https://registry.npmjs.org/playwright-core/-/playwright-core-1.66.0.tgz
	echo "56302d9afa08d04e6835879ab3b978b153726ebd90d1f5baed82d019d5d0818bc6e185760e2bed48345a2a756e26e45886a13a941b3f31babb0741442eea528c  pw.tgz" | sha512sum -c - >/dev/null
	tar -xzf pw.tgz
	shot() { node package/cli.js screenshot --wait-for-timeout=1500 "$@" >/dev/null; }
	while [ "$#" -ge 2 ]; do
		shot --viewport-size=1280,800 "$base$2" "/out/$1-desktop.png"
		shot --device="Pixel 7" "$base$2" "/out/$1-mobile.png"
		echo "ok: $1 ($2)"
		shift 2
	done
'
set -f
# shellcheck disable=SC2086 # $userns is one option or nothing; $PAGES splits into name/path pairs
"$engine" run --rm --network "container:${name}" --shm-size=1g --init \
	$userns --user "${uid}:$(id -g)" \
	--cap-drop=ALL --security-opt=no-new-privileges:true \
	-e HOME=/tmp \
	-v "$out:/out" "$playwright" sh -euc "$capture" _ "$port" $PAGES

rev=$(git -C "$root" rev-parse --short HEAD 2>/dev/null || echo unknown)
printf '%s\n' "Captured $(date -u +%Y-%m-%dT%H:%MZ) from image \`$image\` at commit \`$rev\`." >"$out/CAPTURED.md"
echo "screenshots in $out"
