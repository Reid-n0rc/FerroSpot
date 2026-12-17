#!/bin/sh
# Smoke-test a built image: starts it, checks the API answers, services run
# under s6 as non-root, and stops it cleanly.
# Usage: scripts/smoke-test.sh <image> [port]
# Env: ENGINE=docker|podman (default: docker if present, else podman)
set -eu

image=$1
port=${2:-18080}
engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
name="fsp-smoke-$$"

# s6-overlay needs /run owned by the container user; the engines spell that
# differently and each refuses the other's option.
case $engine in
*podman*) run_owner=U ;;
*) run_owner=uid=1000,gid=1000 ;;
esac

cleanup() { "$engine" rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() {
	echo "FAIL: $*" >&2
	"$engine" logs "$name" 2>&1 | tail -40 >&2 || true
	# Who runs what, who owns the broker's files, and any AppArmor confinement.
	# shellcheck disable=SC2016 # variables expand inside the container's sh
	"$engine" exec "$name" sh -c '
		id
		ls -lan /run/ferrospot /run/ferrospot/mosquitto
		for p in /proc/[0-9]*; do
			printf "%s uid=%s apparmor=%s %s\n" "${p#/proc/}" \
				"$(awk "/^Uid:/ { print \$2 }" "$p/status")" \
				"$(cat "$p/attr/current" 2>/dev/null)" "$(tr "\0" " " <"$p/cmdline")"
		done' >&2 2>&1 || true
	exit 1
}

# Host networking, as in production, on non-default ports so a broker or API
# already running on the test machine can't collide with the container's.
# Hardened like compose.example.yaml: read-only root, no capabilities.
"$engine" run -d --name "$name" --network host \
	--cap-drop=ALL \
	--security-opt=no-new-privileges:true \
	--read-only \
	-e S6_READ_ONLY_ROOT=1 \
	--tmpfs "/run:rw,exec,nosuid,nodev,size=64m,${run_owner}" \
	--tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${MQTT_PORT:-18830}" \
	"$image" >/dev/null

i=0
until curl -fsS "http://127.0.0.1:${port}/api/v1/health" >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 30 ] || fail "API did not answer on port ${port}"
	sleep 1
done
echo "ok: API health"

code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: rebind.example:80' "http://127.0.0.1:${port}/api/v1/config")
[ "$code" = 403 ] || fail "foreign Host header not rejected (HTTP ${code})"
echo "ok: foreign Host header rejected"

curl -fsS "http://127.0.0.1:${port}/" | grep -q '<div id="root">' || fail "web UI not served"
echo "ok: web UI"

uid=$("$engine" exec "$name" id -u)
[ "$uid" != "0" ] || fail "container runs as root"
echo "ok: non-root (uid ${uid})"

# s6-overlay-suexec must keep its setuid bit; nothing else may have one.
suid=$("$engine" exec "$name" sh -c 'find / -xdev -perm /6000 2>/dev/null || true')
extra=$(printf '%s\n' "$suid" | grep -v '/s6-overlay-suexec$' || true)
[ -z "$extra" ] || fail "unexpected SUID/SGID entries in runtime image: ${extra}"
[ -n "$suid" ] || fail "s6-overlay-suexec lost its setuid bit"
echo "ok: no SUID/SGID entries besides s6-overlay-suexec"

sleep 3 # let a crash-looping service show itself
for svc in mosquitto ferrospot mmdvm-host dmrgateway ysfgateway; do
	st=$("$engine" exec "$name" /command/s6-svstat -o up,updownfor "/run/service/${svc}") ||
		fail "no status for ${svc}"
	# shellcheck disable=SC2086 # split "up updownfor" into $1 $2
	set -- $st
	[ "$1" = true ] && [ "$2" -ge 2 ] || fail "service ${svc} not stable (up=$1, ${2}s)"
done
echo "ok: s6 services up and stable"

for bin in MMDVM-Host DMRGateway YSFGateway ferrospot ferrospot-sim mosquitto_passwd \
	/usr/local/lib/ferrospot/mosquitto; do
	"$engine" exec "$name" sh -c "command -v ${bin}" >/dev/null || fail "missing ${bin}"
done
echo "ok: binaries present"

ENGINE=$engine sh "$(dirname "$0")/mqtt-acl-test.sh" "$name" "${MQTT_PORT:-18830}" ||
	fail "MQTT ACL checks"

"$engine" stop -t 20 "$name" >/dev/null || fail "container did not stop cleanly"
echo "ok: clean stop"

# Compose files written before the read-only root existed must still start.
"$engine" rm -f "$name" >/dev/null 2>&1 || true
"$engine" run -d --name "$name" --network host \
	--cap-drop=ALL --security-opt=no-new-privileges:true \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${MQTT_PORT:-18830}" \
	"$image" >/dev/null
i=0
until curl -fsS "http://127.0.0.1:${port}/api/v1/health" >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 30 ] || fail "API did not answer without the read-only options"
	sleep 1
done
echo "ok: starts without the read-only and tmpfs options"
"$engine" stop -t 20 "$name" >/dev/null || fail "container did not stop cleanly"

# Simulator: null-modem config + FSP_SIMULATOR=1. Simulated calls must reach
# the live status API through the embedded broker and the feed. This run has no
# hardening options, so it also checks that a plain `run` of the image starts.
"$engine" rm -f "$name" >/dev/null 2>&1 || true
"$engine" run -d --name "$name" --network host \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${MQTT_PORT:-18830}" \
	-e FSP_SIMULATOR=1 -e FSP_CONFIG=/usr/share/ferrospot/examples/simulator.toml \
	"$image" >/dev/null
i=0
until curl -fsS "http://127.0.0.1:${port}/api/v1/status" 2>/dev/null |
	grep -q '"last_heard":\[{'; do
	i=$((i + 1))
	[ "$i" -lt 45 ] || fail "no simulated calls in /api/v1/status after 45 s"
	sleep 1
done
echo "ok: simulated traffic reaches the live status feed"
"$engine" stop -t 20 "$name" >/dev/null || fail "simulator container did not stop cleanly"

# --- MQTT over TLS (#82) under the read-only root ---
# An external broker with `tls = true` makes the feed start its TLS tunnel,
# whose socket lives in a fresh directory under /tmp (a noexec tmpfs here).
# Nothing listens on the broker's ports, so the tunnel reports refused
# connections; the server must keep running without a panic.
"$engine" rm -f "$name" >/dev/null 2>&1 || true
tls_dir=$(mktemp -d)
trap 'cleanup; rm -rf "$tls_dir"' EXIT
cat "$(dirname "$0")/../examples/simulator.toml" - >"$tls_dir/ferrospot.toml" <<'EOF'

[mqtt]
mode = "external"
host = "127.0.0.1"
port = 18998
tls = true
tls_port = 18999
EOF
chmod 0755 "$tls_dir"
chmod 0644 "$tls_dir/ferrospot.toml"
"$engine" run -d --name "$name" --network host \
	--cap-drop=ALL \
	--security-opt=no-new-privileges:true \
	--read-only \
	-e S6_READ_ONLY_ROOT=1 \
	--tmpfs "/run:rw,exec,nosuid,nodev,size=64m,${run_owner}" \
	--tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 \
	-v "$tls_dir:/smoke-tls:ro" -e FSP_CONFIG=/smoke-tls/ferrospot.toml \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${MQTT_PORT:-18830}" \
	"$image" >/dev/null
i=0
until curl -fsS "http://127.0.0.1:${port}/api/v1/health" >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 30 ] || fail "TLS feed: API did not answer on port ${port}"
	sleep 1
done
i=0
until "$engine" logs "$name" 2>&1 | grep -q 'feed: broker connection error'; do
	i=$((i + 1))
	[ "$i" -lt 30 ] || fail "TLS feed: no broker connection attempt after 30 s"
	sleep 1
done
# shellcheck disable=SC2016 # expands inside the container's sh
"$engine" exec "$name" sh -c 'for d in /tmp/fsp-mqtt-*; do test -d "$d" && test -S "$d/mqtt" && exit 0; done; exit 1' ||
	fail "TLS feed: no tunnel socket under /tmp"
echo "ok: TLS tunnel socket created under the read-only root"
sleep 3 # a few reconnect attempts
! "$engine" logs "$name" 2>&1 | grep -q 'panicked' || fail "TLS feed: panic in the logs"
curl -fsS "http://127.0.0.1:${port}/api/v1/health" >/dev/null || fail "TLS feed: API stopped answering"
st=$("$engine" exec "$name" /command/s6-svstat -o up,updownfor /run/service/ferrospot) ||
	fail "TLS feed: no status for ferrospot"
# shellcheck disable=SC2086 # split "up updownfor" into $1 $2
set -- $st
[ "$1" = true ] && [ "$2" -ge 3 ] || fail "TLS feed: ferrospot not stable (up=$1, ${2}s)"
echo "ok: server keeps running with an unreachable TLS broker"
"$engine" stop -t 20 "$name" >/dev/null || fail "TLS container did not stop cleanly"
# --- end MQTT over TLS ---

echo "SMOKE TEST PASSED"
