#!/bin/sh
# Run the end-to-end UX suite (web/e2e, issue #95) against a built image.
# Starts four instances of the image on a private network (simulator with busy
# traffic, first start, invalid config, and a writable first start for the
# operator journey), then runs Playwright inside the pinned Playwright image,
# which reaches them only over HTTP, like a phone on the Pi's network.
# Usage: scripts/ux-test.sh <image> [playwright test arguments...]
# Env: ENGINE=docker|podman, UX_SIM_SPEED (default 8), UX_SOAK_SECONDS
#      (default: the PR length in web/e2e/budgets.ts).
# Needs web/node_modules (cd web && npm ci). Report: web/playwright-report/.
set -eu

if [ "$#" -lt 1 ]; then
	echo "Usage: $0 <image> [playwright test arguments...]" >&2
	exit 2
fi
image=$1
shift

engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
# Same tag as scripts/screenshots.sh, pinned by its multi-arch index digest so
# arm64 machines run it natively (emulated timings are meaningless). Must match
# @playwright/test in web/package.json, whose version picks the browser build.
playwright=mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe
root=$(cd "$(dirname "$0")/.." && pwd)
# shellcheck source=/dev/null # lib/fsp-auth.sh, checked on its own
. "$root/scripts/lib/fsp-auth.sh"
speed=${UX_SIM_SPEED:-8}
case "$speed" in
	'' | 0* | *[!0-9]*)
		echo "FAIL: UX_SIM_SPEED must be a positive integer (got: $speed)" >&2
		exit 2
		;;
esac
soak=${UX_SOAK_SECONDS:-}
case "$soak" in
	'') ;;
	0* | *[!0-9]*)
		echo "FAIL: UX_SOAK_SECONDS must be a positive integer (got: $soak)" >&2
		exit 2
		;;
esac
[ -d "$root/web/node_modules/@playwright/test" ] || {
	echo "FAIL: run 'npm ci' in web/ first" >&2
	exit 2
}

id=$$
net="fsp-ux-$id"
tmp=$(mktemp -d)
uid=$(id -u)
userns=
case $engine in
*podman*) [ "$uid" -eq 0 ] || userns=--userns=keep-id ;;
esac

# shellcheck disable=SC2329 # invoked by the EXIT trap below
cleanup() {
	for n in sim fresh invalid journey; do
		"$engine" rm -f "fsp-ux-$n-$id" >/dev/null 2>&1 || true
	done
	"$engine" rm -f "fsp-ux-runner-$id" >/dev/null 2>&1 || true
	"$engine" network rm "$net" >/dev/null 2>&1 || true
	rm -rf "$tmp"
}
trap cleanup EXIT

# Config directories: none, a syntax mistake, and an empty writable one.
mkdir -p "$tmp/fresh" "$tmp/invalid" "$tmp/journey"
printf '[station]\ncallsign = "N0CALL"\ndmr_id = 1234567\nduplex = false\n\n[modem\nkind = "null"\n' \
	>"$tmp/invalid/ferrospot.toml"
chmod 755 "$tmp/fresh" "$tmp/invalid"
chmod 644 "$tmp/invalid/ferrospot.toml"
# The container user (uid 1000) writes the journey's config.
chmod 777 "$tmp/journey"

"$engine" network create "$net" >/dev/null

# start <name> <config dir> <mode> [extra run options...]
# The runner reaches each instance over the private network, so FerroSpot
# listens beyond loopback; before its admin account exists that needs the
# override (#81, decision 40). The suite creates the accounts (#10).
# Nothing is published on the host, and the network is torn down afterwards.
start() {
	n="fsp-ux-$1-$id"
	dir=$2
	mode=$3
	shift 3
	"$engine" run -d --name "$n" --network "$net" \
		-e FSP_LISTEN=0.0.0.0:8080 -e FSP_ALLOW_UNAUTHENTICATED_NETWORK=1 \
		-e FSP_ALLOWED_HOSTS="$n,127.0.0.1" \
		-v "$dir:/config:$mode" "$@" "$image" >/dev/null
}
start sim "$root/examples" ro \
	-e FSP_SIMULATOR=1 -e FSP_SIM_SPEED="$speed" -e FSP_SIM_SEED=7 \
	-e FSP_CONFIG=/config/simulator.toml
start fresh "$tmp/fresh" ro
start invalid "$tmp/invalid" ro
start journey "$tmp/journey" rw

# Headless (NFR-1): the image has no display stack or browser of its own.
# shellcheck disable=SC2016 # expands inside the container
"$engine" exec "fsp-ux-sim-$id" sh -c '
	for b in Xorg X Xwayland weston cage chromium chromium-browser firefox epiphany; do
		if command -v "$b" >/dev/null 2>&1; then echo "FAIL: image contains $b" >&2; exit 1; fi
	done' || exit 1
echo "ok: image has no display stack or browser"

# First-run setup codes (#10): the suite creates each admin account with the
# code from its log, as a person would, and a random password for this run.
codes=
for n in sim fresh invalid journey; do
	i=0
	until code=$(fsp_setup_code "$engine" "fsp-ux-$n-$id") && [ -n "$code" ]; do
		i=$((i + 1))
		[ "$i" -lt 60 ] || {
			echo "FAIL: no setup code in the log of $n" >&2
			exit 1
		}
		sleep 1
	done
	codes="$codes -e FSP_UX_$(printf '%s' "$n" | tr '[:lower:]' '[:upper:]')_CODE=$code"
done

status=0
# shellcheck disable=SC2086 # $userns is one option or nothing; $codes is -e options
"$engine" run --rm --name "fsp-ux-runner-$id" --network "$net" --shm-size=1g --init \
	$userns --user "${uid}:$(id -g)" \
	--cap-drop=ALL --security-opt=no-new-privileges:true \
	-e HOME=/tmp -e CI="${CI:-}" -e UX_SOAK_SECONDS="$soak" \
	-e FSP_UX_PASSWORD="$FSP_TEST_PASSWORD" $codes \
	-e FSP_UX_SIM="http://fsp-ux-sim-$id:8080" \
	-e FSP_UX_FRESH="http://fsp-ux-fresh-$id:8080" \
	-e FSP_UX_INVALID="http://fsp-ux-invalid-$id:8080" \
	-e FSP_UX_JOURNEY="http://fsp-ux-journey-$id:8080" \
	-v "$root/web:/work" -w /work \
	"$playwright" node node_modules/@playwright/test/cli.js test "$@" || status=$?

if [ "$status" -ne 0 ]; then
	for n in sim fresh invalid journey; do
		echo "--- logs: $n" >&2
		"$engine" logs "fsp-ux-$n-$id" 2>&1 | tail -20 >&2 || true
	done
fi
echo "report: web/playwright-report/index.html"
exit "$status"
