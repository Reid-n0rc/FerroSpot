#!/bin/sh
# Check the embedded broker's default ACL on a running container (host
# networking): anonymous clients can read +/json only (not +/log, $SYS/#, or
# publish to control topics), and the internal service account can publish.
# Usage: scripts/mqtt-acl-test.sh <container-name> <mqtt-port>
# Env: ENGINE=docker|podman
set -eu

name=$1
port=$2
engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
clients=docker.io/library/eclipse-mosquitto:2.0.21@sha256:94f5a3d7deafa59fa3440d227ddad558f59d293c612138de841eec61bfa4d353

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

run_client() {
	"$engine" run --rm --network host \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		"$clients" "$@"
}

# Pass the internal password over stdin instead of container argv so it does
# not appear in host process lists or container metadata.
internal_pub() {
	topic=$1
	shift
	# shellcheck disable=SC2016 # variables expand inside the container's sh
	printf '%s\n' "$secret" | "$engine" run -i --rm --network host \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		"$clients" sh -eu -c '
			IFS= read -r pw
			port=$1
			topic=$2
			shift 2
			exec mosquitto_pub -V 5 -q 1 -h 127.0.0.1 -p "$port" -t "$topic" -u fsp-internal -P "$pw" "$@"
		' -- "$port" "$topic" "$@"
}

internal_sub_one() {
	topic=$1
	# shellcheck disable=SC2016 # variables expand inside the container's sh
	printf '%s\n' "$secret" | "$engine" run -i --rm --network host \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		"$clients" sh -eu -c '
			IFS= read -r pw
			port=$1
			topic=$2
			exec mosquitto_sub -V 5 -h 127.0.0.1 -p "$port" -t "$topic" -u fsp-internal -P "$pw" -C 1 -W 10
		' -- "$port" "$topic"
}

secret=""
cleanup() {
	if [ -n "$secret" ]; then
		internal_pub smoke/json -r -n >/dev/null 2>&1 || true
		internal_pub mmdvm-host/log -r -n >/dev/null 2>&1 || true
	fi
}
trap cleanup EXIT

# Anonymous publish (QoS 1, MQTT v5 so the broker reports the refusal).
for topic in mmdvm-host/command mmdvm-host/display-in dmr-gateway/dynamic; do
	out=$(run_client mosquitto_pub -V 5 -q 1 \
		-h 127.0.0.1 -p "$port" -t "$topic" -m probe 2>&1 || true)
	echo "$out" | grep -qi 'not authori' ||
		fail "anonymous publish to ${topic} was not refused: $out"
	echo "ok: anonymous publish to ${topic} refused"
done

secret=$("$engine" exec "$name" cat /data/secrets/mqtt-internal.pass)
internal_pub smoke/json -r -m '{"smoke":true}' ||
	fail "internal account could not publish to smoke/json"
internal_pub mmdvm-host/log -r -m 'probe-log' ||
	fail "internal account could not publish to mmdvm-host/log"
echo "ok: internal account can publish"

got=$(run_client mosquitto_sub -V 5 \
	-h 127.0.0.1 -p "$port" -t smoke/json -C 1 -W 10) ||
	fail "anonymous subscribe to smoke/json failed"
[ "$got" = '{"smoke":true}' ] ||
	fail "anonymous subscriber on smoke/json got '$got', expected '{\"smoke\":true}'"
echo "ok: anonymous clients can read +/json"

got=$(internal_sub_one mmdvm-host/log) ||
	fail "internal account could not read mmdvm-host/log"
[ "$got" = 'probe-log' ] ||
	fail "internal subscriber on mmdvm-host/log got '$got', expected 'probe-log'"

# shellcheck disable=SC2016 # $SYS/# is a literal MQTT topic filter
for topic in mmdvm-host/log '$SYS/#'; do
	got=$(run_client mosquitto_sub -V 5 \
		-h 127.0.0.1 -p "$port" -t "$topic" -C 1 -W 2 2>/dev/null || true)
	[ -z "$got" ] || fail "anonymous read on ${topic} was not refused (got: $got)"
	echo "ok: anonymous read on ${topic} refused"
done
