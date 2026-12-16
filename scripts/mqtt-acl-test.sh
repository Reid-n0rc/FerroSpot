#!/bin/sh
# Check the embedded broker's default ACL on a running container (host
# networking): anonymous clients can subscribe but not publish, and the
# internal service account can publish.
# Usage: scripts/mqtt-acl-test.sh <container-name> <mqtt-port>
# Env: ENGINE=docker|podman
set -eu

name=$1
port=$2
engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
clients=docker.io/library/eclipse-mosquitto:2.0.21

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

# Anonymous publish (QoS 1, MQTT v5 so the broker reports the refusal).
out=$("$engine" run --rm --network host "$clients" mosquitto_pub -V 5 -q 1 \
	-h 127.0.0.1 -p "$port" -t mmdvm-host/command -m probe 2>&1 || true)
echo "$out" | grep -qi 'not authori' || fail "anonymous publish to mmdvm-host/command was not refused: $out"
echo "ok: anonymous publish to control topic refused"

secret=$("$engine" exec "$name" cat /data/secrets/mqtt-internal.pass)
"$engine" run --rm --network host "$clients" mosquitto_pub -V 5 -q 1 -r \
	-h 127.0.0.1 -p "$port" -t smoke/retained -m hello -u fsp-internal -P "$secret" ||
	fail "internal account could not publish"
echo "ok: internal account can publish"

got=$("$engine" run --rm --network host "$clients" mosquitto_sub -V 5 \
	-h 127.0.0.1 -p "$port" -t smoke/retained -C 1 -W 10) || fail "anonymous subscribe failed"
[ "$got" = hello ] || fail "anonymous subscriber got '$got', expected 'hello'"
echo "ok: anonymous clients can read"
